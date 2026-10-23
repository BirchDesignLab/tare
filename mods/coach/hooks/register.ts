import type { EngineInterface, Register } from 'claude-code'

import { configOf, hintText, KINDS, Limiter, Observer } from './patterns'
import type { Config, Hit, Kind, Look } from './patterns'

type Engine = EngineInterface

/** One hint given, for the ledger. `again` counts the pattern's calls after it, until the next hint. */
type Given = { at: number; kind: Kind; n: number; detail: string; agent: string; again: number }

type Sheet = {
  session: string
  started: number
  seen: Record<Kind, number>
  suppressed: Record<Kind, number>
  hints: Given[]
}

let cfg: Config
let observer: Observer
let limiter: Limiter
let sheet: Sheet | undefined
let dirty = false
let root = ''
/** Hints waiting for their tool result row, by tool_use_id. */
const pending = new Map<string, { text: string; at: number }>()
const PENDING_TTL_MS = 10 * 60_000
const FLUSH_MS = 30_000

const zero = (): Record<Kind, number> => ({ sleep: 0, slice: 0, edit: 0, status: 0 })

const log = ($: Engine, line: string): void => {
  $.ui.log(`coach: ${line}`, { to: 'debug' })
}

const configDir = async ($: Engine): Promise<string> => {
  const own = await $.env.get('CLAUDE_CONFIG_DIR')
  if (own !== undefined && own !== '') return own.replace(/\\/g, '/')
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'
  return `${home.replace(/\\/g, '/')}/.claude`
}

const monthOf = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

const flush = async ($: Engine): Promise<void> => {
  if (!cfg.ledger || sheet === undefined || !dirty) return
  dirty = false
  try {
    await $.fs.write(`${root}/${monthOf(sheet.started)}/${sheet.session}.json`, JSON.stringify(sheet))
  } catch {
    dirty = true
  }
}

/** Is the radar mod loaded: it registers a /radar command. */
const radarLoaded = async ($: Engine): Promise<boolean> => {
  try {
    return (await $.command.list()).some(c => c.name === 'radar' || c.plugin === 'radar')
  } catch {
    return false
  }
}

const lookOf = (e: { tool: string } & Record<string, unknown>): Look => {
  const look: Look = { tool: e.tool }
  if (typeof e.command === 'string') look.command = e.command
  if (typeof e.file_path === 'string') look.file = e.file_path
  return look
}

/** Counts the call; queues a hint for its result row when a pattern is past its threshold and the limiter agrees. */
const observe = async ($: Engine, e: { tool: string; tool_use_id: string; agentId?: string } & Record<string, unknown>): Promise<void> => {
  const agent = e.agentId ?? 'main'
  const now = await $.clock.now()
  const { hits, seen } = observer.start(agent, lookOf(e), now)
  if (sheet !== undefined) {
    for (const k of seen) sheet.seen[k]++
    for (const k of seen) {
      const last = [...sheet.hints].reverse().find(h => h.kind === k && h.agent === agent)
      if (last !== undefined) last.again++
    }
    if (seen.length > 0) dirty = true
  }
  for (const hit of hits) await offer($, e.tool_use_id, agent, hit, now)
}

const offer = async ($: Engine, toolUseId: string, agent: string, hit: Hit, now: number): Promise<void> => {
  if (pending.has(toolUseId)) return
  if (!limiter.allow(hit.kind, now)) {
    if (sheet !== undefined) {
      sheet.suppressed[hit.kind]++
      dirty = true
    }
    return
  }
  limiter.record(hit.kind, now)
  const text = hintText(hit, await radarLoaded($))
  for (const [id, p] of pending) if (now - p.at > PENDING_TTL_MS) pending.delete(id)
  pending.set(toolUseId, { text, at: now })
  if (sheet !== undefined) {
    sheet.hints.push({ at: now, kind: hit.kind, n: hit.n, detail: hit.detail, agent, again: 0 })
    dirty = true
  }
  log($, `${hit.kind} hint (${hit.n}) for ${agent}`)
}

/** Adds the hint to a tool_result block's content, whatever shape it has. Undefined when there is no text to join. */
const joined = (block: Record<string, unknown>, text: string): Record<string, unknown> | undefined => {
  const content = block.content
  if (typeof content === 'string') return { ...block, content: `${content}\n\n${text}` }
  if (Array.isArray(content)) {
    const at = content.map(b => (b as { type?: string }).type).lastIndexOf('text')
    if (at < 0) return undefined
    const copy = [...content]
    const t = copy[at] as { text?: string }
    copy[at] = { ...t, text: `${t.text ?? ''}\n\n${text}` }
    return { ...block, content: copy }
  }
  return undefined
}

export const register: Register = (on, options) => {
  cfg = configOf(options)
  observer = new Observer(cfg)
  limiter = new Limiter(cfg)
  sheet = undefined
  dirty = false
  pending.clear()

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    try {
      root = `${await configDir($)}/coach`
      const now = await $.clock.now()
      sheet = { session: await $.session.id(), started: now, seen: zero(), suppressed: zero(), hints: [] }
      $.clock.every(FLUSH_MS, () => flush($))
      if ((await $.store.get('welcomed')) !== true) {
        await $.store.set('welcomed', true)
        $.ui.toast('on: a one-line hint on a tool result when a wasteful pattern starts (waits, sed slices, lone edits, repeat git status).', { timeoutMs: 15_000 })
      }
    } catch {
      // the ledger and the welcome are conveniences
    }
    return started
  })

  on('session.end', async ($, e, next) => {
    await flush($)
    return next(e)
  })

  on('turn.start', ($, e, next) => {
    observer.newTurn(e.agentId ?? 'main')
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    try {
      await observe($, e as never)
    } catch {
      // observing must never block a call
    }
    try {
      return await next(e)
    } finally {
      try {
        observer.end(e.agentId ?? 'main', await $.clock.now())
      } catch {
        // the batch clock only sharpens the lone-edit count
      }
    }
  }).catch(($, e, next) => {
    if (next.called) throw new Error('coach: tool hook failed after the call')
    log($, 'tool hook failed; call passed unobserved')
    return next(e)
  })

  on('session.append', { door: 'tool-result' }, async ($, e, next) => {
    if (pending.size === 0) return next(e)
    try {
      let changed = false
      const content = e.message.content.map(b => {
        if (b.type !== 'tool_result' || typeof b.tool_use_id !== 'string') return b
        const p = pending.get(b.tool_use_id)
        if (p === undefined) return b
        pending.delete(b.tool_use_id)
        const rewritten = joined(b, p.text)
        if (rewritten === undefined) return b
        changed = true
        return rewritten as typeof b
      })
      if (changed) return next({ ...e, message: { ...e.message, content } })
    } catch {
      // a hint lost is better than a result lost
    }
    return next(e)
  }).catch(($, e, next) => {
    if (next.called) throw new Error('coach: append hook failed after the row')
    return next(e)
  })
}

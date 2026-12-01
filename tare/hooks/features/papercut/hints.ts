// papercut's hints: one line on the tool result where waste starts (waits, sed slices, lone
// edits, repeat git status). Rate-limited, every hint kept in a ledger under ~/.claude/coach (the folder name is kept so existing ledgers stay readable).

import type { EngineInterface, On, PluginOptions } from 'claude-code'

import type { Ctx } from '../../shared/feature'
import { log } from '../../shared/guard'
import { dataDir } from '../../shared/paths'
import { readTzOffset } from '../../shared/tz'
import { configOf, hintText, Limiter, monthOf, Observer } from './patterns'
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
let who: Ctx
let observer: Observer
let limiter: Limiter
let sheet: Sheet | undefined
let dirty = false
let root = ''
/** The engine's time zone offset in minutes, read at session start; names the ledger's month folder. */
let tzOffset = 0
/** Hints waiting for their tool result row, by tool_use_id. */
const pending = new Map<string, { text: string; at: number }>()
/**
 * Edits papercut itself is sending right now (the rescue's retry), by `ownEditKey`. They are not the model's: the
 * hints pass them by, so a rescued Edit counts as the one Edit the model made.
 */
export const ownEdits = new Set<string>()
export const ownEditKey = (file: string, oldString: string): string => `${file}\0${oldString}`
const PENDING_TTL_MS = 10 * 60_000
const FLUSH_MS = 30_000

const zero = (): Record<Kind, number> => ({ sleep: 0, slice: 0, edit: 0, status: 0 })

const flush = async ($: Engine): Promise<void> => {
  if (!cfg.ledger || sheet === undefined || !dirty) return
  dirty = false
  try {
    await $.fs.write(`${root}/${monthOf(sheet.started, tzOffset)}/${sheet.session}.json`, JSON.stringify(sheet))
  } catch {
    dirty = true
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
  // The hint names /radar only when the radar feature is on.
  const text = hintText(hit, who.isOn('radar'))
  for (const [id, p] of pending) if (now - p.at > PENDING_TTL_MS) pending.delete(id)
  pending.set(toolUseId, { text, at: now })
  if (sheet !== undefined) {
    sheet.hints.push({ at: now, kind: hit.kind, n: hit.n, detail: hit.detail, agent, again: 0 })
    dirty = true
  }
  log($, who, `hints: ${hit.kind} hint (${hit.n}) for ${agent}`)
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

/** Registers the hints' hooks; papercut's register calls it with its own `on`, options and ctx. */
export function registerHints(on: On, options: PluginOptions, ctx: Ctx): void {
  cfg = configOf(options)
  who = ctx
  observer = new Observer(cfg)
  limiter = new Limiter(cfg)
  sheet = undefined
  dirty = false
  tzOffset = 0
  pending.clear()

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    try {
      root = await dataDir($, 'coach')
      const now = await $.clock.now()
      sheet = { session: await $.session.id(), started: now, seen: zero(), suppressed: zero(), hints: [] }
      if (cfg.ledger) {
        try {
          tzOffset = await readTzOffset($, now)
        } catch {
          tzOffset = 0
        }
      }
      $.clock.every(FLUSH_MS, () => flush($))
    } catch {
      // the ledger is a convenience
    }
    return started
  })

  on('session.end', {}, async ($, e, next) => {
    await flush($)
    return next(e)
  })

  on('turn.start', {}, ($, e, next) => {
    observer.newTurn(e.agentId ?? 'main')
    return next(e)
  })

  on('tool.call', {}, async ($, e, next) => {
    if (e.tool === 'Edit' && ownEdits.has(ownEditKey(e.file_path, e.old_string))) return next(e)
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
    if (next.called) throw new Error('papercut: tool hook failed after the call')
    log($, who, 'hints: tool hook failed; call passed unobserved')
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
    if (next.called) throw new Error('papercut: append hook failed after the row')
    return next(e)
  })
}

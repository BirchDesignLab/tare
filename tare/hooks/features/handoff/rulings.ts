// handoff's rulings: decisions the person records with /rule, kept per session, so a compaction, a handoff or a
// /clear does not lose them. They go word for word into the compaction's instructions and both handoff writers'
// prompts as a "## Rulings" section, and the first main tool result after a compaction (or a /clear) restates them in
// one context line. On a seat where session.compact never runs only that after-compaction line is missing.

import type { EngineInterface, On, ToolCallResult } from 'claude-code'

import type { Ctx } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { dataDir } from '../../shared/paths'

type Engine = EngineInterface

export const MAX_RULINGS = 30
export const MAX_CHARS = 300
const NAME = 'rule'
// When another plugin, or the person, already has /rule.
const FALLBACK = 'ruling'

let command = NAME
let list: string[] = []
// The session id `list` belongs to; a /clear changes the id under the same process.
let owner: string | undefined
// The list a /clear leaves behind, adopted by the new conversation.
let carry: string[] | null = null
let restate: 'compaction' | 'clear' | null = null
let who: Ctx | 'handoff' = 'handoff'

/** One ruling: whitespace runs as one space, cut at MAX_CHARS; 'full' when the list holds MAX_RULINGS. */
export const addRuling = (rules: readonly string[], text: string): { list: string[]; cut: number } | 'full' => {
  if (rules.length >= MAX_RULINGS) return 'full'
  const one = text.replace(/\s+/g, ' ').trim()
  return { list: [...rules, one.slice(0, MAX_CHARS)], cut: Math.max(0, one.length - MAX_CHARS) }
}

/** The rulings as a numbered "## Rulings" section, word for word; '' when there are none. */
export const rulingsSection = (rules: readonly string[]): string =>
  rules.length === 0 ? '' : ['## Rulings', '', ...rules.map((r, i) => `${i + 1}. ${r}`)].join('\n')

const STAND = 'The person recorded these rulings with /rule; they still stand.'

export const compactBlock = (rules: readonly string[]): string =>
  `${STAND} Copy the section below into the summary word for word, as its own section.\n\n${rulingsSection(rules)}`

export const handoffBlock = (rules: readonly string[]): string =>
  rules.length === 0 ? '' : `${STAND} Put the section below in the handoff word for word, as its own section before "## Open".\n\n${rulingsSection(rules)}`

/** A handoff body that left a ruling out gets the whole section, before "## Open" (else "## Resume prompt", else last). */
export const withRulings = (body: string, rules: readonly string[]): string => {
  if (rules.every(r => body.includes(r))) return body
  const section = rulingsSection(rules)
  const m = /^## Open\b/m.exec(body) ?? /^## Resume prompt\b/im.exec(body)
  return m === null ? `${body.trimEnd()}\n\n${section}\n` : `${body.slice(0, m.index)}${section}\n\n${body.slice(m.index)}`
}

const restateLine = (rules: readonly string[], why: 'compaction' | 'clear'): string =>
  `handoff: the rulings the person recorded with /rule still stand (${why === 'clear' ? 'carried over from before /clear' : 'restated after the compaction'}): ${rules.map((r, i) => `${i + 1}. ${r}`).join(' · ')}`

const parse = (text: unknown): string[] => {
  try {
    const o = JSON.parse(String(text)) as { rulings?: unknown }
    return Array.isArray(o.rulings) ? o.rulings.filter((r): r is string => typeof r === 'string').slice(0, MAX_RULINGS) : []
  } catch {
    return []
  }
}

async function fileOf($: Engine, id: string): Promise<string> {
  return `${await dataDir($, 'tare/rulings')}/${id}.json`
}

async function save($: Engine): Promise<void> {
  if (owner !== undefined) await $.fs.write(await fileOf($, owner), JSON.stringify({ v: 1, rulings: list }))
}

async function load($: Engine): Promise<string[]> {
  const id = await $.session.id()
  if (id === owner) return list
  owner = id
  list = parse(await $.fs.read(await fileOf($, id)).catch(() => ''))
  if (list.length === 0 && carry !== null && carry.length > 0) {
    list = carry
    await save($)
  }
  carry = null
  return list
}

/** This session's rulings; [] when they cannot be read (fails open). */
export async function readRulings($: Engine): Promise<string[]> {
  return load($).catch(() => [])
}

/** `rule`, or `ruling` when something other than tare already lists that name. */
async function freeName($: Engine): Promise<string> {
  const rows = (await $.command.list().catch(() => [])) as { name: string; source?: string; plugin?: string }[]
  const taken = rows.some(r => r.name === NAME && (r.plugin === undefined ? ['builtin', 'user', 'project'].includes(r.source ?? '') : r.plugin !== 'tare'))
  return taken ? FALLBACK : NAME
}

async function run($: Engine, args: string): Promise<string> {
  const rules = await load($)
  const arg = args.trim()
  const shown = `/${command} list shows them.`
  if (arg === '' || arg.toLowerCase() === 'list') {
    return rules.length === 0
      ? `no rulings yet: /${command} <text> records one.`
      : [`rulings (${rules.length} of ${MAX_RULINGS}):`, ...rules.map((r, i) => `${i + 1}. ${r}`)].join('\n')
  }
  const drop = /^drop\s+(\d+)$/i.exec(arg)
  if (drop !== null) {
    const n = Number(drop[1])
    if (n < 1 || n > rules.length) return `no ruling ${n}: /${command} list shows ${rules.length}.`
    const gone = rules[n - 1]
    list = rules.filter((_, i) => i !== n - 1)
    await save($)
    return `ruling ${n} dropped: "${gone}" ${list.length} left.`
  }
  const added = addRuling(rules, arg)
  if (added === 'full') return `the list is full (${MAX_RULINGS} rulings): /${command} drop <n> makes room.`
  list = added.list
  await save($)
  const cut = added.cut > 0 ? `, cut to ${MAX_CHARS} characters (${added.cut} left out)` : ''
  return `ruling ${list.length} recorded${cut}. ${shown}`
}

/** Registers /rule (or /ruling) and the rulings' compaction, /clear and tool-result hooks. */
export function registerRulings(on: On, ctx: Ctx): void {
  who = ctx
  command = NAME
  list = []
  owner = undefined
  carry = null
  restate = null

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, ctx, 'rulings command', async () => {
      command = await freeName($)
      await $.command.register({ name: command, description: 'Rulings: decisions a compaction or a handoff must keep, word for word', argumentHint: '[<text> | list | drop <n>]' })
    })
    return started
  })

  // Both names are hooked; only the one registered answers, so another's /rule passes by.
  on('command.run', { command: 'rule' }, async ($, e, next) => (command === NAME ? { text: await run($, e.args) } : next(e))).catch(
    () => ({ text: 'the command failed; see the debug log.' }),
  )
  on('command.run', { command: 'ruling' }, async ($, e, next) => (command === FALLBACK ? { text: await run($, e.args) } : next(e))).catch(
    () => ({ text: 'the command failed; see the debug log.' }),
  )

  on('session.compact', {}, async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const rules = await readRulings($)
    if (rules.length === 0) return next(e)
    const compacted = await next({ ...e, instructions: [e.instructions, compactBlock(rules)].filter(Boolean).join('\n\n') })
    if (e.trigger !== 'precompute' && compacted.skip === undefined) restate = 'compaction'
    return compacted
  }).catch(($, e, next) => next(e))

  on('session.end', {}, async ($, e, next) => {
    if (e.reason === 'clear') {
      await guard($, ctx, 'rulings clear', async () => {
        carry = [...(await load($))]
        restate = carry.length > 0 ? 'clear' : null
      })
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', {}, async ($, e, next) => {
    const r: ToolCallResult = await next(e)
    if (restate === null || e.agentId !== undefined || r.deny !== undefined) return r
    try {
      const why = restate
      restate = null
      const rules = await readRulings($)
      return rules.length === 0 ? r : ({ ...r, context: [...(r.context ?? []), restateLine(rules, why)] } as ToolCallResult)
    } catch (err) {
      log($, who, `rulings restate: ${String(err)}`)
      return r
    }
  }).catch(($, e, next) => next(e))
}

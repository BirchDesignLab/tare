// fanout: watches the main thread's subagent spawns. It counts agents out at once and per turn, keeps a ledger of how
// many tokens each report brought back, warns once before a fan-out's reports would pass the context line, and notes
// an oversized report. It never cuts a report; a background agent's oversized report gets the note added after its
// own text, since nothing else carries a line to the main conversation there. Only a cap the user set refuses a spawn.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, ToolCallResult } from 'claude-code'

import type { Ctx, Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { dataDir } from '../../shared/paths'
import { readTzOffset } from '../../shared/tz'
import { weightText } from '../../shared/weight'
import { capRefusal, configOf, lineText, MAX_ROWS, median, monthOf, parseLedger, projected, returnText, toastText, tokensOf } from './policy'
import type { Config, Row } from './policy'
import type { State } from './state'

type Engine = EngineInterface

const reportsAtom = atom({ plugin: 'tare', key: 'fanoutReports' } as const, {} as State['fanoutReports'])

/** Notes an agent's report weight for its row; the row redraws when the state changes. */
async function noteWeight($: Engine, agentId: string | undefined, tokens: number): Promise<void> {
  if (agentId === undefined || tokens <= 0) return
  await update($, reportsAtom, held => ({ ...held, [agentId]: tokens }))
}

let cfg: Config
let who: Ctx
/** Main-thread Agent calls running now, and spawned since the main turn began. */
let out = 0
let thisTurn = 0
/** The line was passed and told; it re-arms once a spawn finds the projection back under it. */
let warned = false
/** The line note waiting for the next main-thread Agent result. */
let pendingLine: string | undefined
let rows: Row[] = []
let started = 0
let pathP: Promise<string | undefined> | undefined
let saving: Promise<void> = Promise.resolve()
/** Background agents launched from the main thread and not yet reported: id to subagent type and launch time. */
const launched = new Map<string, { type: string; at: number }>()
const MAX_LAUNCHED = 200
/**
 * How long a background agent counts against fanoutMaxConcurrent with no report or end seen. The cap's job is to keep
 * a burst of agents from flooding the context; a lost agent (a crashed run, a report the engine never sent) must not
 * block launches for the rest of the session. Thirty minutes is longer than a normal research or review agent runs,
 * so a live one stays counted, and short enough that a dead one frees its slot within the sitting. An expired id is
 * still kept: if its report does come late it is sized as usual; it just no longer holds a slot.
 */
const BACKGROUND_SLOT_MS = 30 * 60_000
const running = (now: number): number => {
  let n = 0
  for (const { at } of launched.values()) if (now - at < BACKGROUND_SLOT_MS) n += 1
  return n
}

/** This session's ledger file, worked out once per session; undefined when the session id cannot be read. */
const ledgerPath = ($: Engine): Promise<string | undefined> =>
  (pathP ??= (async () => {
    try {
      const id = await $.session.id()
      const tz = await readTzOffset($, started)
      return `${await dataDir($, 'tare/fanout')}/${monthOf(started, tz)}/${id}.json`
    } catch {
      return undefined
    }
  })())

/** The engine's clock; the module's own when it cannot answer. */
const nowOf = async ($: Engine): Promise<number> => {
  try {
    return await $.clock.now()
  } catch {
    return Date.now()
  }
}

/** Rows already on disk for this session (a resume), put ahead of any counted since the start. */
const load = async ($: Engine): Promise<void> => {
  const path = await ledgerPath($)
  if (path === undefined || !(await $.fs.exists(path))) return
  rows = [...parseLedger(await $.fs.read(path)), ...rows].slice(-MAX_ROWS)
}

/** Writes the whole file; writes queue behind each other so an older one never lands last. */
const save = ($: Engine): Promise<void> => {
  saving = saving
    .then(async () => {
      const path = await ledgerPath($)
      if (path === undefined) return
      const id = path.slice(path.lastIndexOf('/') + 1, -'.json'.length)
      await $.fs.write(path, JSON.stringify({ v: 1, session: id, started, returns: rows }))
    })
    .catch(err => log($, who, `ledger: ${String(err)}`))
  return saving
}

/** At a spawn: the projection against the line; past it the first time, a toast and a note for the next result. */
const watchLine = async ($: Engine): Promise<void> => {
  try {
    const context = (await $.session.usage()).context.tokens
    if (context === undefined) return
    const med = median(rows)
    if (projected(context, out, med) <= cfg.lineK * 1000) {
      warned = false
      return
    }
    if (warned) return
    warned = true
    pendingLine = lineText(context, out, med, cfg.lineK)
    $.ui.toast(toastText(context, out, med), { timeoutMs: 10_000 })
  } catch (err) {
    log($, who, `line: ${String(err)}`)
  }
}

/** The report's size in tokens; undefined for a deny, an error, or an agent that went to the background or remote. */
const measure = (r: ToolCallResult): number | undefined => {
  if (r.deny !== undefined || r.isError === true) return undefined
  const res = r.result as { status?: string; content?: { text?: unknown }[] } | undefined
  if (res?.status !== undefined && res.status !== 'completed') return undefined
  const text = typeof r.text === 'string' ? r.text : (res?.content ?? []).map(c => (typeof c.text === 'string' ? c.text : '')).join('\n')
  return tokensOf(text)
}

/**
 * The id of an agent the call sent to the background: its result is the launch notice (`status: 'async_launched'`,
 * the agent's id, no report); the report comes later through `agent.report` (seen on CLI 2.1.334). The desktop app
 * runs every agent this way.
 */
const launchedId = (r: ToolCallResult): string | undefined => {
  const res = r.result as { status?: unknown; agentId?: unknown } | undefined
  return res?.status === 'async_launched' && typeof res.agentId === 'string' ? res.agentId : undefined
}

/** After a main-thread Agent call: the ledger row and the notes. Never throws; on any failure the result stands. */
const afterReturn = async ($: Engine, type: string, r: ToolCallResult): Promise<ToolCallResult> => {
  try {
    if (r.deny !== undefined) return r
    const lines: string[] = []
    if (pendingLine !== undefined) {
      lines.push(pendingLine)
      pendingLine = undefined
    }
    const id = launchedId(r)
    if (id !== undefined) {
      launched.set(id, { type, at: await nowOf($) })
      // An agent that never reports (the session ends first) must not be kept for ever.
      if (launched.size > MAX_LAUNCHED) launched.delete(launched.keys().next().value as string)
    }
    const tokens = measure(r)
    if (tokens !== undefined) {
      await noteWeight($, (r.result as { agentId?: unknown } | undefined)?.agentId as string | undefined, tokens)
      rows = [...rows, { at: await nowOf($), type, tokens }].slice(-MAX_ROWS)
      void save($)
      if (cfg.returnWarnTokens > 0 && tokens > cfg.returnWarnTokens) lines.push(returnText(tokens, cfg.returnWarnTokens))
    }
    return lines.length === 0 ? r : ({ ...r, context: [...(r.context ?? []), ...lines] } as ToolCallResult)
  } catch (err) {
    log($, who, `after: ${String(err)}`)
    return r
  }
}

export const register: Feature = (on, options, ctx) => {
  cfg = configOf(options)
  who = ctx
  out = 0
  thisTurn = 0
  warned = false
  pendingLine = undefined
  rows = []
  started = 0
  pathP = undefined
  saving = Promise.resolve()
  launched.clear()

  on('session.start', {}, async ($, e, next) => {
    const r = await next(e)
    started = await nowOf($)
    pathP = undefined
    void guard($, ctx, 'ledger load', () => load($))
    return r
  })

  on('turn.start', {}, ($, e, next) => {
    if (e.agentId === undefined) thisTurn = 0
    return next(e)
  })

  // Inside tiering-guard (order 30), whose routing is untouched; Workflow agents spawn without an Agent call.
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    let refusal: string | undefined
    try {
      // Background agents hold a slot from their launch notice until their report; the desktop app runs every agent so.
      refusal = capRefusal(cfg, out + (cfg.maxConcurrent > 0 ? running(await nowOf($)) : 0), thisTurn)
    } catch {
      refusal = undefined
    }
    if (refusal !== undefined) {
      log($, ctx, `refused "${e.description}": ${out} out, ${launched.size} launched, ${thisTurn} this turn`)
      return { deny: refusal }
    }
    out += 1
    thisTurn += 1
    let r: ToolCallResult
    try {
      await watchLine($)
      r = await next(e)
    } finally {
      out -= 1
    }
    return afterReturn($, e.subagent_type ?? 'general-purpose', r)
  }).catch(($, e, next) => {
    // Fail open: a broken counter must not stop a subagent. After next ran, its answer stands.
    if (next.called) throw new Error('fanout: agent hook failed after the call')
    log($, ctx, 'agent hook failed; spawn passed uncounted')
    return next(e)
  })

  // A background agent's report, on its way to the main conversation: the ledger row, and the size note after the
  // report's own text. Only an agent whose launch the Agent hook above saw, once; any other report passes as it is.
  on('agent.report', {}, async ($, e, next) => {
    const answered = await next(e)
    const type = e.parentAgentId === undefined ? launched.get(e.agentId)?.type : undefined
    if (type === undefined) return answered
    launched.delete(e.agentId)
    if (e.status !== 'completed' || answered.consumed !== undefined) return answered
    const tokens = tokensOf(answered.text)
    await noteWeight($, e.agentId, tokens)
    rows = [...rows, { at: await nowOf($), type, tokens }].slice(-MAX_ROWS)
    void save($)
    if (cfg.returnWarnTokens <= 0 || tokens <= cfg.returnWarnTokens) return answered
    return { ...answered, text: `${answered.text}\n\n${returnText(tokens, cfg.returnWarnTokens)}` }
  }).catch(($, e, next) => next(e))

  // The agent row shows what its report weighs (`report 2.4k`): the size the main thread took in, once it has.
  on('ui.render', { component: 'AgentRow' }, async ($, e, next) => {
    const tokens = (await read($, reportsAtom))[e.props.id]
    if (tokens === undefined) return next(e)

    return next({ ...e, props: { ...e.props, label: `${e.props.label} · report ${weightText(tokens)}` } })
  }).catch(($, e, next) => next(e))
}

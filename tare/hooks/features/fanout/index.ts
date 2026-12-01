// fanout: watches the main thread's subagent spawns. It counts agents out at once and per turn, keeps a ledger of how
// many tokens each report brought back, warns once before a fan-out's reports would pass the context line, and notes
// an oversized report. It never cuts or rewrites a report. Only a cap the user set refuses a spawn.
import type { EngineInterface, ToolCallResult } from 'claude-code'

import type { Ctx, Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { dataDir } from '../../shared/paths'
import { readTzOffset } from '../../shared/tz'
import { capRefusal, configOf, lineText, MAX_ROWS, median, monthOf, parseLedger, projected, returnText, toastText, tokensOf } from './policy'
import type { Config, Row } from './policy'

type Engine = EngineInterface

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

/** After a main-thread Agent call: the ledger row and the notes. Never throws; on any failure the result stands. */
const afterReturn = async ($: Engine, type: string, r: ToolCallResult): Promise<ToolCallResult> => {
  try {
    if (r.deny !== undefined) return r
    const lines: string[] = []
    if (pendingLine !== undefined) {
      lines.push(pendingLine)
      pendingLine = undefined
    }
    const tokens = measure(r)
    if (tokens !== undefined) {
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
      refusal = capRefusal(cfg, out, thisTurn)
    } catch {
      refusal = undefined
    }
    if (refusal !== undefined) {
      log($, ctx, `refused "${e.description}": ${out} out, ${thisTurn} this turn`)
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
}

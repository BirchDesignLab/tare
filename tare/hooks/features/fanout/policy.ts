// fanout's pure side: settings, token sums, the median report, cap refusals and the texts the model reads.

import type { PluginOptions } from 'claude-code'

export type Config = { lineK: number; returnWarnTokens: number; maxConcurrent: number; maxPerTurn: number }

/** One report a subagent returned into the main thread. `tokens` is characters over four. */
export type Row = { at: number; type: string; tokens: number }

/** The ledger file: `<config>/tare/fanout/<YYYY-MM>/<session id>.json`. */
export type Ledger = { v: 1; session: string; started: number; returns: Row[] }

/** Rows kept per session file; the median reads the newest MEDIAN_OF. */
export const MAX_ROWS = 500
export const MEDIAN_OF = 50
/** The report size assumed before this session has one of its own (a guess, roughly a page of findings). */
export const PRIOR_TOKENS = 3000

const DEFAULTS: Config = { lineK: 150, returnWarnTokens: 6000, maxConcurrent: 0, maxPerTurn: 0 }

/** A whole number at or above `min`, else the default. */
const count = (v: unknown, fallback: number, min: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min ? Math.floor(v) : fallback

export const configOf = (o: PluginOptions): Config => ({
  lineK: count(o.lineK, DEFAULTS.lineK, 1),
  returnWarnTokens: count(o.returnWarnTokens, DEFAULTS.returnWarnTokens, 0),
  maxConcurrent: count(o.maxConcurrent, DEFAULTS.maxConcurrent, 0),
  maxPerTurn: count(o.maxPerTurn, DEFAULTS.maxPerTurn, 0),
})

export const tokensOf = (text: string): number => Math.ceil(text.length / 4)

/** The median of the newest MEDIAN_OF reports; PRIOR_TOKENS before there is one. */
export const median = (rows: readonly Row[]): number => {
  const xs = rows
    .slice(-MEDIAN_OF)
    .map(r => r.tokens)
    .sort((a, b) => a - b)
  if (xs.length === 0) return PRIOR_TOKENS
  const mid = xs.length >> 1
  return xs.length % 2 === 1 ? (xs[mid] ?? 0) : Math.round(((xs[mid - 1] ?? 0) + (xs[mid] ?? 0)) / 2)
}

/** `12k`, `8.2k`, `950`: a token count as the texts say it. */
export const k = (n: number): string => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n))

/**
 * Why this spawn may not run, or undefined. `out` is the main thread's agents running now, `thisTurn` those spawned
 * this turn; neither counts the one asking. Only a cap the user set refuses.
 */
export const capRefusal = (c: Config, out: number, thisTurn: number): string | undefined => {
  const tell = 'This cap is the user\'s setting: wait, do the work in this thread, or tell the user. 0 turns the cap off.'
  if (c.maxConcurrent > 0 && out >= c.maxConcurrent) {
    return `fanout: ${out} subagents are still out, the most fanoutMaxConcurrent (${c.maxConcurrent}) allows at once. Wait for one to return before the next. ${tell}`
  }
  if (c.maxPerTurn > 0 && thisTurn >= c.maxPerTurn) {
    return `fanout: ${thisTurn} subagents spawned this turn, the most fanoutMaxPerTurn (${c.maxPerTurn}) allows. ${tell}`
  }
  return undefined
}

/** The context the reports still out would leave: now plus each agent out at the median report. */
export const projected = (context: number, out: number, med: number): number => context + out * med

/** The note to the model when the projection passes the line. */
export const lineText = (context: number, out: number, med: number, lineK: number): string =>
  `fanout: the main context is ~${k(context)} tokens and ${out} subagents are out; at this session's median report (~${k(med)} tokens) their reports bring it to ~${k(projected(context, out, med))}, past the ${lineK}k line (fanoutLineK). Before spawning more, ask agents to write details to a file and return a short summary with its path.`

export const toastText = (context: number, out: number, med: number): string =>
  `fanout: ${out} subagents out at ~${k(med)} each would take the context from ~${k(context)} to ~${k(projected(context, out, med))}`

/** The note on a report over the warning size. */
export const returnText = (tokens: number, limit: number): string =>
  `fanout: this subagent's report put ~${k(tokens)} tokens into the main context (over fanoutReturnWarnTokens, ${limit}). Next time ask it for a short summary plus a file path for the details.`

const isRow = (r: unknown): r is Row => {
  const o = r as Partial<Row> | null
  return typeof o === 'object' && o !== null && typeof o.at === 'number' && typeof o.type === 'string' && typeof o.tokens === 'number'
}

/** The rows of a ledger file; a broken file is empty. */
export const parseLedger = (text: string): Row[] => {
  try {
    const rows = (JSON.parse(text) as { returns?: unknown }).returns
    return Array.isArray(rows) ? rows.filter(isRow).map(r => ({ at: r.at, type: r.type, tokens: r.tokens })) : []
  } catch {
    return []
  }
}

export const monthOf = (ms: number, tzOffset: number): string => {
  const d = new Date(ms - tzOffset * 60_000)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

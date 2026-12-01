// The limit forecast: when each rate-limit window fills at the current pace. Pure: no `$`, tested on its own.
//
// Each session keeps 5-minute readings of the 5h and 7d windows (`trail`) and its spend in 5-minute buckets (`burn`) in
// its own ledger. The percent is the account's, so the live sessions' trails merge into one set of readings (more
// samples, never a sum). A forecast shows only with 3 readings over 10 minutes in the window, a rising slope, and a fill
// time before the window resets; otherwise the limit shows as it always has.

import { clockTime, pct, rateLabel, usd } from './format'
import type { Section } from './format'
import { sessionLabel } from './ledger'
import type { BurnBucket, Ledger, MonthView, RateLimit, TrailSample } from './state'

const MIN = 60_000
const HOUR = 60 * MIN
export const SAMPLE_MS = 5 * MIN
export const SOON_MS = 30 * MIN
const TRAIL_PER_KIND = 24
const BURN_BUCKETS = 12
const MIN_SAMPLES = 3
const MIN_SPAN_MS = 10 * MIN
// The pace is the last hour's: older readings say what the pace was, not what it is.
const PACE_MS = HOUR
const WINDOW_MS: Readonly<Record<string, number>> = { five_hour: 5 * HOUR, seven_day: 7 * 24 * HOUR }

export type Forecast = { eta: number; perHour: number } | { why: string }

/** A reading per 5h and 7d window, when the window's last one is 5 minutes old or more. No limits: the same ledger. */
export const withTrail = (l: Ledger, limits: readonly RateLimit[], now: number): Ledger => {
  let trail = l.trail ?? []
  let isChanged = false
  for (const r of limits) {
    if (WINDOW_MS[r.kind] === undefined) continue
    const own = trail.filter(s => s.kind === r.kind)
    if (now - (own.at(-1)?.at ?? -Infinity) < SAMPLE_MS) continue
    const kept = own.slice(-(TRAIL_PER_KIND - 1))
    trail = [...trail.filter(s => s.kind !== r.kind || kept.includes(s)), { kind: r.kind, at: now, pct: r.percentUsed }]
    isChanged = true
  }

  return isChanged ? { ...l, trail } : l
}

/** A call's list-price cost into its 5-minute bucket; the newest 12 buckets stay. */
export const withBurn = (l: Ledger, at: number, cost: number): Ledger => {
  const start = at - (at % SAMPLE_MS)
  const burn = l.burn ?? []
  const last = burn.at(-1)
  const next: BurnBucket[] =
    last !== undefined && last.at === start ? [...burn.slice(0, -1), { at: start, cost: last.cost + cost }] : [...burn, { at: start, cost }]

  return { ...l, burn: next.slice(-BURN_BUCKETS) }
}

/** Least-squares slope of percent over time, in percent per millisecond. */
const slopeOf = (points: readonly TrailSample[]): number => {
  const n = points.length
  const mt = points.reduce((sum, s) => sum + s.at, 0) / n
  const mp = points.reduce((sum, s) => sum + s.pct, 0) / n
  const num = points.reduce((sum, s) => sum + (s.at - mt) * (s.pct - mp), 0)
  const den = points.reduce((sum, s) => sum + (s.at - mt) ** 2, 0)

  return den === 0 ? 0 : num / den
}

/** When `limit` fills at the pace of the readings in its current window, or why no forecast shows. */
export const fillEta = (trail: readonly TrailSample[], limit: RateLimit, now: number): Forecast => {
  const windowMs = WINDOW_MS[limit.kind]
  if (windowMs === undefined) return { why: 'not a 5h or 7d window' }
  const resets = limit.resetsAt === undefined ? NaN : Date.parse(limit.resetsAt)
  if (Number.isNaN(resets)) return { why: 'no reset time' }
  // Readings from before this window began belong to the last one.
  const from = Math.max(resets - windowMs, now - PACE_MS)
  const points = trail.filter(s => s.kind === limit.kind && s.at > from && s.at <= now).sort((a, b) => a.at - b.at)
  const first = points[0]
  const last = points.at(-1)
  if (points.length < MIN_SAMPLES || first === undefined || last === undefined || last.at - first.at < MIN_SPAN_MS) {
    return { why: 'needs 3 readings over 10 minutes' }
  }
  const slope = slopeOf(points)
  if (!(slope > 0)) return { why: 'not rising' }
  const eta = last.at + (100 - last.pct) / slope
  if (eta <= now) return { why: 'at the limit' }
  if (eta >= resets) return { why: 'resets first' }

  return { eta, perHour: slope * HOUR }
}

/** The limits the status shows (statusText's rule): this session's once measured, else another session's last. */
export const shownLimits = (l: Ledger, month: MonthView | null): readonly RateLimit[] =>
  l.engine.ctxWindow !== undefined || l.engine.rateLimits.length > 0 ? l.engine.rateLimits : (month?.rateLimits ?? [])

/** This session's readings and every live session's: the month view's live rows leave this session out. */
export const mergedTrail = (l: Ledger, month: MonthView | null): TrailSample[] => [
  ...(l.trail ?? []),
  ...(month?.live ?? []).flatMap(row => row.trail ?? []),
]

/** Fill times by window kind, for the shown limits that have one. */
export const etasFor = (l: Ledger, month: MonthView | null, now: number): Record<string, number> => {
  const trail = mergedTrail(l, month)
  const etas: Record<string, number> = {}
  for (const r of shownLimits(l, month)) {
    const f = fillEta(trail, r, now)
    if ('eta' in f) etas[r.kind] = f.eta
  }

  return etas
}

const timeOf = (ms: number, now: number, tzOffset: number): string => clockTime(new Date(ms).toISOString(), now, tzOffset)

/** The status segment's `→15:40` per window kind. */
export const statusEtas = (l: Ledger, month: MonthView | null, now: number, tzOffset: number): Record<string, string> =>
  Object.fromEntries(Object.entries(etasFor(l, month, now)).map(([kind, eta]) => [kind, timeOf(eta, now, tzOffset)]))

const spentSince = (burn: readonly BurnBucket[] | undefined, since: number): number =>
  (burn ?? []).reduce((sum, b) => (b.at + SAMPLE_MS > since ? sum + b.cost : sum), 0)

/** Each live session's share of the last hour's list-price spend, this one marked. */
const sharesRow = (l: Ledger, month: MonthView | null, now: number): string => {
  const since = now - HOUR
  const spent = [
    { label: `${sessionLabel(l)} (this)`, cost: spentSince(l.burn, since) },
    ...(month?.live ?? []).map(row => ({ label: row.label, cost: spentSince(row.burn, since) })),
  ]
    .filter(s => s.cost > 0)
    .sort((a, b) => b.cost - a.cost)
  const total = spent.reduce((sum, s) => sum + s.cost, 0)
  if (total <= 0) return 'last hour: no spend recorded'

  return `last hour ${usd(total)}: ${spent.map(s => `${s.label} ${pct((s.cost / total) * 100)}`).join(' · ')}`
}

const paceText = (perHour: number): string => `+${perHour >= 10 ? Math.round(perHour) : perHour.toFixed(1)}%/h`

/** `/meter`'s forecast section: each 5h and 7d window shown, and the last hour's spend by session. None without limits. */
export const forecastSection = (p: { ledger: Ledger; month: MonthView | null; now: number; tzOffset: number }): Section | undefined => {
  const limits = shownLimits(p.ledger, p.month).filter(r => WINDOW_MS[r.kind] !== undefined)
  if (limits.length === 0) return undefined
  const trail = mergedTrail(p.ledger, p.month)
  const rows = limits.map(r => {
    const f = fillEta(trail, r, p.now)
    const resets = r.resetsAt === undefined ? '' : ` · resets ${clockTime(r.resetsAt, p.now, p.tzOffset)}`
    const said = 'eta' in f ? `full about ${timeOf(f.eta, p.now, p.tzOffset)} at this pace (${paceText(f.perHour)})` : `no forecast: ${f.why}`

    return `${rateLabel(r.kind)} ${pct(r.percentUsed)} · ${said}${resets}`
  })

  return { heading: 'Limits forecast', rows: [...rows, sharesRow(p.ledger, p.month, p.now)] }
}

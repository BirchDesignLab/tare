import type { Acc, AgentKind, Ledger, MonthView } from '../types'
import { BUCKETS, buildMonthView, dayKey, monthCost, pace, sessionLabel } from './ledger'
import type { CacheTtl } from './pricing'

const MINUTE = 60_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const BARS = '▁▂▃▄▅▆▇█'
const SHOWN_KINDS: readonly AgentKind[] = ['main', 'subagent', 'workflow', 'teammate', 'fork', 'other']

export const ttlMs = (ttl: CacheTtl): number => (ttl === '1h' ? 60 : 5) * MINUTE

const thousands = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

export const tok = (n: number): string =>
  n >= 999_500 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n))

export const usd = (n: number): string =>
  n >= 100 ? `$${thousands(n)}` : n >= 10 ? `$${n.toFixed(1)}` : n >= 0.01 || n === 0 ? `$${n.toFixed(2)}` : `$${n.toFixed(3)}`

export const pct = (n: number): string => `${Math.round(n)}%`

export const count = thousands

export const dur = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const rest = minutes % 60

  return rest === 0 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 60)}h ${rest}m`
}

export const monthName = (month: string): string => MONTHS[Number(month.slice(5, 7)) - 1] ?? month

export const dayName = (day: string): string => `${monthName(day.slice(0, 7))} ${Number(day.slice(8, 10))}`

export const rateLabel = (kind: string): string =>
  kind === 'five_hour' ? '5h' : kind === 'seven_day' ? '7d' : kind === 'spend_limit' ? 'spend' : kind.replace(/_/g, ' ')

/** A local `HH:MM`, with the day in front when it is not today. */
export const clockTime = (iso: string, at: number, tzOffset: number): string => {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso
  const local = new Date(ms - tzOffset * MINUTE).toISOString()
  const time = local.slice(11, 16)

  return dayKey(ms, tzOffset) === dayKey(at, tzOffset) ? time : `${dayName(local.slice(0, 10))} ${time}`
}

export const sparkline = (values: readonly number[]): string => {
  const top = Math.max(...values, 0)

  return values.map(v => (top <= 0 ? BARS[0] : BARS[Math.min(7, Math.floor((v / top) * 7.999))])).join('')
}

const average = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length

export const cacheHit = (acc: Acc): number => {
  const input = acc.in + acc.cw + acc.cr

  return input === 0 ? 0 : (acc.cr / input) * 100
}

/** The engine's session cost beside the list-price estimate, and how far apart they are. */
export const versus = (engine: number | undefined, est: number): string => {
  if (engine === undefined) return `est. ${usd(est)} (no engine figure yet)`
  const gap = engine > 0 ? ((est - engine) / engine) * 100 : 0
  const side = Math.round(gap) === 0 ? 'est. matches' : `est. ${pct(Math.abs(gap))} ${gap > 0 ? 'above' : 'below'}`

  return `engine ${usd(engine)} · est. ${usd(est)}${engine > 0 ? ` (${side})` : ''}`
}

export const mainContext = (l: Ledger): number | undefined => l.engine.ctxTokens ?? l.last.mainCtx

export type Glance = {
  ledger: Ledger
  month: MonthView | null
  monthKey: string
  budget: number
  isWorking: boolean
  cacheLeftMs?: number
}

/** The status entry: `182k ctx · $0.07/call · session $4.10 · Oct $312 of $500 · 5h 41% · cache 3m`. */
export const statusText = (g: Glance): string => {
  const l = g.ledger
  const parts: string[] = []
  const ctx = mainContext(l)
  if (ctx !== undefined) parts.push(`${tok(ctx)} ctx`)
  const recent = l.last.mainCosts.slice(-5)
  if (recent.length > 0) parts.push(`${usd(average(recent))}/call`)
  parts.push(`session ${usd(l.engine.costUsd ?? l.totals.cost)}`)
  if (g.month !== null && g.month.month === g.monthKey) {
    const spent = g.month.cost + monthCost(l, g.monthKey)
    parts.push(`${monthName(g.monthKey)} ${usd(spent)}${g.budget > 0 ? ` of ${usd(g.budget)}` : ''}`)
  }
  // Before this session's first measure, the account's limits as another session last saw them.
  const limits = l.engine.rateLimits.length > 0 ? l.engine.rateLimits : (g.month?.rateLimits ?? [])
  for (const r of limits) parts.push(`${rateLabel(r.kind)} ${pct(r.percentUsed)}`)
  if (!g.isWorking && g.cacheLeftMs !== undefined && (ctx ?? 0) >= 20_000) {
    parts.push(g.cacheLeftMs > 0 ? `cache ${dur(g.cacheLeftMs)}` : 'cache cold')
  }

  return parts.join(' · ')
}

/** Two month views summed: other sessions' from disk and this one's, live. */
export const mergeViews = (a: MonthView, b: MonthView): MonthView => {
  const sum = (x: Record<string, number>, y: Record<string, number>): Record<string, number> => {
    const out = { ...x }
    for (const [key, n] of Object.entries(y)) out[key] = (out[key] ?? 0) + n

    return out
  }

  return {
    ...a,
    sessions: a.sessions + b.sessions,
    cost: a.cost + b.cost,
    calls: a.calls + b.calls,
    byDay: sum(a.byDay, b.byDay),
    byModel: sum(a.byModel, b.byModel),
    byRepo: sum(a.byRepo, b.byRepo),
  }
}

const top = (map: Record<string, number>, n: number, label: (key: string) => string = key => key): string =>
  Object.entries(map)
    .filter(([, v]) => v >= 0.005)
    .sort((x, y) => y[1] - x[1])
    .slice(0, n)
    .map(([key, v]) => `${label(key)} ${usd(v)}`)
    .join(' · ')

export type PaneInput = {
  ledger: Ledger | null
  month: MonthView | null
  monthKey: string
  now: number
  tzOffset: number
  budget: number
  ttl: CacheTtl | undefined
  ttlSource: 'config' | 'settings' | 'learned' | 'not learned yet'
  subagentTtl: CacheTtl
  subagentTtlSource: 'settings' | 'default'
}

export type Section = { heading: string; rows: string[] }

const BUCKET_LABELS = BUCKETS.map((topTokens, i) =>
  i === 0 ? `<${tok(topTokens)}` : topTokens === Infinity ? `${tok(BUCKETS[i - 1] ?? 0)}+` : `${tok(BUCKETS[i - 1] ?? 0)}-${tok(topTokens)}`,
)

const cacheState = (lastAt: number | undefined, ttl: CacheTtl | undefined, now: number): string => {
  if (lastAt === undefined) return 'no call yet'
  if (ttl === undefined) return 'cache TTL unknown'
  const left = lastAt + ttlMs(ttl) - now

  return left > 0 ? `cache ${dur(left)} left` : 'cache cold'
}

const sessionSection = (l: Ledger, p: PaneInput): Section => {
  const rows: string[] = []
  const kinds = SHOWN_KINDS.flatMap(kind => {
    const acc = l.byKind[kind]

    return acc !== undefined && acc.calls > 0 ? [{ kind, acc }] : []
  })
  rows.push(`${count(l.totals.calls)} calls${kinds.map(({ kind, acc }) => ` · ${kind} ${count(acc.calls)}`).join('')}`)
  rows.push(`cost: ${versus(l.engine.costUsd, l.totals.cost)}`)
  if (l.totals.cost > 0) {
    rows.push(`split ${kinds.map(({ kind, acc }) => `${kind} ${usd(acc.cost)} (${pct((acc.cost / l.totals.cost) * 100)})`).join(' · ')}`)
  }
  if (l.totals.calls > 0) {
    rows.push(
      `avg ctx ${tok(l.totals.ctxSum / l.totals.calls)} · peak ${tok(l.totals.peakCtx)} · cache hit ${pct(cacheHit(l.totals))}`,
    )
    const perBucket = l.histCalls.flatMap((calls, i) =>
      calls > 0 ? [`${BUCKET_LABELS[i] ?? '?'} ${usd((l.histCost[i] ?? 0) / calls)}×${count(calls)}`] : [],
    )
    rows.push(`$/call by context: ${perBucket.join(' · ')}`)
  }
  if (l.last.mainCosts.length > 1) {
    rows.push(`main $/call ${sparkline(l.last.mainCosts)} last ${usd(l.last.mainCosts.at(-1) ?? 0)}`)
  }
  rows.push(
    `cache TTL main ${p.ttl ?? 'unknown'} (${p.ttlSource}) · agents ${p.subagentTtl} (${p.subagentTtlSource}) · ${cacheState(l.last.mainAt, p.ttl, p.now)}`,
  )
  rows.push(
    l.engine.rateLimits.length === 0
      ? `rate limits: none reported${l.engine.rateLimitKinds.length > 0 ? ` now (seen: ${l.engine.rateLimitKinds.join(', ')})` : ''}`
      : `rate limits: ${l.engine.rateLimits
          .map(r => `${rateLabel(r.kind)} ${pct(r.percentUsed)}${r.resetsAt === undefined ? '' : ` resets ${clockTime(r.resetsAt, p.now, p.tzOffset)}`}`)
          .join(' · ')}`,
  )
  const heavy = [
    l.heavy.fable > 0 ? `fable ×${l.heavy.fable}` : '',
    l.heavy.xhigh > 0 ? `xhigh ×${l.heavy.xhigh}` : '',
    l.heavy.max > 0 ? `max ×${l.heavy.max}` : '',
  ].filter(Boolean)
  if (heavy.length > 0) rows.push(`heavy main calls: ${heavy.join(' · ')}`)

  return { heading: 'This session', rows }
}

const liveSection = (l: Ledger | null, m: MonthView | null, p: PaneInput): Section => {
  const rows: string[] = []
  const line = (label: string, ctx: number, cost: string, lastAt: number | undefined) =>
    lastAt === undefined
      ? `${label} · ${cost} · no call yet`
      : `${label} · ${tok(ctx)} ctx · ${cost} · idle ${dur(p.now - lastAt)} · ${cacheState(lastAt, p.ttl, p.now)}`
  if (l !== null) {
    rows.push(line(`${sessionLabel(l)} (this)`, mainContext(l) ?? 0, versus(l.engine.costUsd, l.totals.cost), l.last.mainAt))
  }
  // A row from a ledger read before v0.2 has only `cost`.
  for (const row of m?.live ?? []) {
    rows.push(line(row.label, row.ctx, row.estCost === undefined ? usd(row.cost) : versus(row.engineCost, row.estCost), row.lastMainAt))
  }
  if (rows.length <= 1) rows.push('no other live sessions in the ledgers')

  return { heading: 'Live sessions', rows }
}

const monthSection = (l: Ledger | null, m: MonthView | null, p: PaneInput): Section => {
  if (m === null || m.month !== p.monthKey) return { heading: `Month ${monthName(p.monthKey)}`, rows: ['reading ledgers...'] }
  const view = l === null ? m : mergeViews(m, buildMonthView(p.monthKey, [l], p.now))
  const rows: string[] = []
  rows.push(`${usd(view.cost)} list-price est. · ${count(view.sessions)} sessions · ${count(view.calls)} calls`)
  if (p.budget > 0) {
    const projected = pace(view.cost, p.monthKey, p.now, p.tzOffset)
    rows.push(`budget ${usd(p.budget)} · used ${pct((view.cost / p.budget) * 100)} · pace ${usd(projected)}${projected > p.budget ? ' (over)' : ''}`)
  }
  rows.push(`by model: ${top(view.byModel, 5)}`)
  rows.push(`by repo: ${top(view.byRepo, 5)}`)
  const days = Object.keys(view.byDay).sort()
  if (days.length > 0) {
    rows.push(`by day: ${sparkline(days.map(day => view.byDay[day] ?? 0))} · top ${top(view.byDay, 3, dayName)}`)
  }
  rows.push(`ledgers read ${dur(p.now - m.refreshedAt)} ago`)

  return { heading: `Month ${monthName(p.monthKey)} ${p.monthKey.slice(0, 4)}`, rows }
}

export const paneSections = (p: PaneInput): Section[] => [
  ...(p.ledger === null ? [] : [sessionSection(p.ledger, p)]),
  liveSection(p.ledger, p.month, p),
  monthSection(p.ledger, p.month, p),
]

/** The rows the pane's tree takes: headings, rows (a long one wraps), the gaps between and the buttons. */
export const paneRows = (sections: readonly Section[], columns = 100): number =>
  sections.reduce((sum, section) => sum + 1 + section.rows.reduce((n, row) => n + Math.max(1, Math.ceil(row.length / columns)), 0), 0) +
  sections.length +
  1

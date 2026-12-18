import type { Acc, AgentKind, Hold, Keeper, Ledger, LiveRow, MissCause, MonthView, Tally, Waste, WasteView } from './state'
import { keeperOf, sumKeepers, sumWaste, wasteOf } from './cache'
import { BUCKETS, buildMonthView, dayKey, monthCost, pace, sessionLabel } from './ledger'
import { LINE } from '../../shared/scale'
import { busiestText, hourRows, weekGrid } from './hours'
import { priceOf, writeMultiplier } from './pricing'
import type { CacheTtl, PriceRow } from './pricing'

const MINUTE = 60_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const BARS = '▁▂▃▄▅▆▇█'
const SHOWN_KINDS: readonly AgentKind[] = ['main', 'subagent', 'workflow', 'teammate', 'fork', 'keeper', 'other']
// A keeper heartbeat older than this: the session has no process, so nothing can ping it.
const ALIVE_MS = 10 * MINUTE

export const ttlMs = (ttl: CacheTtl): number => (ttl === '1h' ? 60 : 5) * MINUTE

const thousands = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

export const tok = (n: number): string =>
  n >= 999_500 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n))

/** `6.1k` under 10k, `12k` above: a figure that is read to a tenth. */
export const tokOne = (n: number): string => (n < 10_000 && n >= 1000 ? `${(Math.round(n / 100) / 10).toFixed(1)}k` : tok(n))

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
  /** The keeper plans a ping before the cache lapses. */
  isKept?: boolean
  /** The forecast's fill time per window kind (`15:40`), shown as `5h 22%→15:40`. */
  etas?: Readonly<Record<string, string>>
  /** The band above the prompt shows the context (the gauge and its words), so the status leaves it out. Off: it leads the rest. */
  hasBand?: boolean
  /** The cache clock beside the prompt is drawn (it says the countdown and the next call's price), so the status leaves out `cache` and `/call`. */
  hasBeside?: boolean
}

/**
 * The status entry in its two segments (shared/status.ts places them apart): `limits` (`5h 41% · 7d 19%`, first in the
 * footer, because one number is shared by every session) and `rest` (`$0.08/call · session $4.10 · Oct $312 of $500 ·
 * cache 3m`). The context (`182k ctx`, past 300k `332k ctx ▲ line`) leads `rest` only without the band, which says it.
 */
export const statusParts = (g: Glance): { limits: string; rest: string } => {
  const l = g.ledger
  const parts: string[] = []
  const ctx = mainContext(l)
  if (ctx !== undefined && g.hasBand !== true) parts.push(`${tok(ctx)} ctx${ctx > LINE ? ' ▲ line' : ''}`)
  const recent = l.last.mainCosts.slice(-5)
  if (recent.length > 0 && g.hasBeside !== true) parts.push(`${usd(average(recent))}/call`)
  parts.push(`session ${usd(l.engine.costUsd ?? l.totals.cost)}`)
  if (g.month !== null && g.month.month === g.monthKey) {
    const spent = g.month.cost + monthCost(l, g.monthKey)
    parts.push(`${monthName(g.monthKey)} ${usd(spent)}${g.budget > 0 ? ` of ${usd(g.budget)}` : ''}`)
  }
  // Before this session's first measure, the account's limits as another session last saw them. After it, this
  // session's own: none off a subscription, where another session's figures would be someone else's or stale.
  const isMeasured = l.engine.ctxWindow !== undefined
  const limits = isMeasured || l.engine.rateLimits.length > 0 ? l.engine.rateLimits : (g.month?.rateLimits ?? [])
  const rates = limits.map(r => `${rateLabel(r.kind)} ${pct(r.percentUsed)}${g.etas?.[r.kind] === undefined ? '' : `→${g.etas[r.kind]}`}`)
  if (!g.isWorking && g.hasBeside !== true && g.cacheLeftMs !== undefined && (ctx ?? 0) >= 20_000) {
    parts.push(g.cacheLeftMs > 0 ? `cache ${dur(g.cacheLeftMs)}${g.isKept === true ? ' kept' : ''}` : 'cache cold')
  }

  return { limits: rates.join(' · '), rest: parts.join(' · ') }
}

/** The status entry whole: `5h 41% · 7d 19% · 182k ctx · $0.07/call · session $4.10 · Oct $312 of $500 · cache 3m`. */
export const statusText = (g: Glance): string => {
  const { limits, rest } = statusParts(g)

  return [limits, rest].filter(part => part !== '').join(' · ')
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
    byHour: sum(a.byHour ?? {}, b.byHour ?? {}),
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
  prices: readonly PriceRow[]
  /** This session's hold, and the other live sessions' by id. */
  hold?: Hold | null
  holds?: Record<string, Hold>
  /** The limit forecast's section (forecast.ts), drawn before the live sessions. */
  forecast?: Section
  /** What other features keep out of every call, in tokens a call: priced in the Meter's kept-cold list. */
  kept?: readonly KeptInput[]
}

/** One feature's standing saving: `tokens` it keeps out of each call. */
export type KeptInput = { who: string; tokens: number }

/** A switchboard row: one session, with Keep warm and Let it cool when its keeper can ping. */
export type SwitchRow = { text: string; sessionId: string; hold: Hold['hold']; canPing: boolean; /** What a ping that keeps this session's cache warm costs. */ ping?: number }

export type Row = string | SwitchRow

export type Section = { heading: string; rows: Row[]; /** `hours` marks the hour-of-week map: the desktop draws it as an Svg in place of the text rows. */ id?: 'hours'; /** The hour-of-week grid behind the `hours` rows (Mon first, 24 hours). */ grid?: number[][] }

export const rowText = (row: Row): string => (typeof row === 'string' ? row : row.text)

/** The next main call's price on `ctx`: read from a warm cache, or written to a cold one. */
export const nextCallCost = (
  prices: readonly PriceRow[],
  model: string,
  ctx: number,
  ttl: CacheTtl | undefined,
): { warm: number; cold: number } => {
  const p = priceOf(prices, model, ctx)

  return { warm: (ctx * p.read) / 1e6, cold: (ctx * p.in * writeMultiplier(ttl)) / 1e6 }
}

/** What a handoff from a warm cache costs, about: one call reading `ctx` and writing a few thousand tokens of handoff. */
export const handoffCost = (prices: readonly PriceRow[], model: string, ctx: number): number => {
  const p = priceOf(prices, model, ctx)

  return (ctx * p.read + 3000 * p.out) / 1e6
}

const BUCKET_LABELS = BUCKETS.map((topTokens, i) =>
  i === 0 ? `<${tok(topTokens)}` : topTokens === Infinity ? `${tok(BUCKETS[i - 1] ?? 0)}+` : `${tok(BUCKETS[i - 1] ?? 0)}-${tok(topTokens)}`,
)

const sumOf = (tallies: readonly (Tally | undefined)[]): Tally =>
  tallies.reduce<Tally>(
    (acc, t) => ({ n: acc.n + (t?.n ?? 0), tokens: acc.tokens + (t?.tokens ?? 0), cost: acc.cost + (t?.cost ?? 0) }),
    { n: 0, tokens: 0, cost: 0 },
  )

const IN_TTL: readonly MissCause[] = ['model switch', 'effort change', 'tools changed', 'system prompt changed', 'resume', 'unknown']

const plural = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? '' : 's'}`

const keeperRow = (k: Keeper): string =>
  `keeper: ${plural(k.pings, 'ping')} ${usd(k.pingCost)} · ${plural(k.saves, 'rebuild')} avoided ${usd(k.saved)} · net ${usd(k.saved - k.pingCost)}`

const rebuildRows = (w: Waste): string[] => {
  const idle = w.misses['idle past TTL']
  const compaction = w.misses.compaction
  const inTtl = IN_TTL.flatMap(cause => {
    const t = w.misses[cause]

    return t === undefined || t.n === 0 ? [] : [`${cause} ${count(t.n)} ${usd(t.cost)}`]
  })
  const inTtlSum = sumOf(IN_TTL.map(cause => w.misses[cause]))

  return [
    `idle rebuilds ${count(idle?.n ?? 0)} · ${usd(idle?.cost ?? 0)} (the cache lapsed past its TTL)`,
    inTtl.length === 0 ? 'in-TTL rebuilds: none' : `in-TTL rebuilds ${count(inTtlSum.n)} · ${usd(inTtlSum.cost)}: ${inTtl.join(' · ')}`,
    ...(compaction === undefined || compaction.n === 0 ? [] : [`after compaction ${count(compaction.n)} · ${usd(compaction.cost)} (expected)`]),
  ]
}

/** The waste rows of one session or a month: rebuilds, the keeper, polls, errors, carry. */
export const wasteRows = (w: Waste, k: Keeper, spent: number): string[] => {
  const carry = Object.entries(w.carry)
    .filter(([, t]) => t.cost > 0)
    .sort((a, b) => b[1].cost - a[1].cost)
  const carrySum = sumOf(carry.map(([, t]) => t))
  const missSum = sumOf(Object.values(w.misses))
  const total = missSum.cost + w.polls.cost + w.errors.cost + carrySum.cost

  return [
    ...rebuildRows(w),
    keeperRow(k),
    `polls ${count(w.polls.n)} · ${usd(w.polls.cost)} (status reads and sleeps: the calls that asked for them)`,
    `tool errors ${count(w.errors.n)} · ${usd(w.errors.cost)} (the calls that reacted to them)`,
    carry.length === 0
      ? 'carry: none yet'
      : `carry ${usd(carrySum.cost)}: ${carry
          .slice(0, 5)
          .map(([key, t]) => `${key} ${usd(t.cost)}`)
          .join(' · ')}`,
    `sum ${usd(total)} of ${usd(spent)} spent${spent > 0 ? ` (${pct((total / spent) * 100)})` : ''}; the lines overlap (a poll's result is carry too)`,
  ]
}

export type WasteInput = { ledger: Ledger | null; view: WasteView | null; monthKey: string; now: number }

export const wasteSections = (p: WasteInput): Section[] => {
  const sections: Section[] = []
  if (p.ledger !== null) {
    const w = wasteOf(p.ledger)
    const rows = wasteRows(w, keeperOf(p.ledger), p.ledger.totals.cost)
    if (w.lastMiss !== undefined) {
      rows.push(`last rebuild ${dur(p.now - w.lastMiss.at)} ago: ${w.lastMiss.cause}, ${tok(w.lastMiss.tokens)} written again, ${usd(w.lastMiss.cost)}`)
    }
    sections.push({ heading: 'This session', rows })
  }
  const heading = `Month ${monthName(p.monthKey)} ${p.monthKey.slice(0, 4)}`
  if (p.view === null || p.view.month !== p.monthKey) return [...sections, { heading, rows: ['reading ledgers...'] }]
  const own = p.ledger === null ? [] : [p.ledger]
  const waste = sumWaste([p.view.waste, ...own.map(wasteOf)])
  const keeper = sumKeepers([p.view.keeper, ...own.map(keeperOf)])
  const spent = p.view.cost + own.reduce((sum, l) => sum + monthCost(l, p.monthKey), 0)
  sections.push({
    heading,
    rows: [
      ...wasteRows(waste, keeper, spent),
      `from ${count(p.view.sessions + own.length)} of ${count(p.view.of + own.length)} sessions (ledgers before 1.2.0 and backfilled ones keep no waste record) · read ${dur(p.now - p.view.refreshedAt)} ago`,
    ],
  })

  return sections
}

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
  const k = keeperOf(l)
  rows.push(
    `cache TTL main ${p.ttl ?? 'unknown'} (${p.ttlSource}) · agents ${p.subagentTtl} (${p.subagentTtlSource}) · ${cacheState(k.cacheAt ?? l.last.mainAt, p.ttl, p.now)}`,
  )
  const last = lastPingText(k, p.now, p.tzOffset)
  if (k.pings > 0) rows.push(`${keeperRow(k)}${k.reason === undefined ? '' : ` · ${keeperPlan(k, p.now)}`}${last}`)
  else if (k.reason !== undefined) rows.push(`keeper: ${keeperPlan(k, p.now)}${last}`)
  else if (last !== '') rows.push(`keeper:${last.slice(2)}`)
  const w = wasteOf(l)
  if (Object.keys(w.misses).length > 0) rows.push(rebuildRows(w).join(' · '))
  rows.push(
    l.engine.rateLimits.length === 0
      ? `rate limits: none reported${
          l.engine.rateLimitKinds.length > 0
            ? ` now (seen: ${l.engine.rateLimitKinds.join(', ')})`
            : ' (only on Pro, Max and Ultra plans, or behind a gateway spend limit)'
        }`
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

/** ` · last ping 12:49 nothing to fork`: how the last ping ended, which a later tick does not erase. */
const lastPingText = (k: Pick<Keeper, 'lastPing'>, now: number, tzOffset: number): string => {
  const l = k.lastPing
  if (l === undefined) return ''
  const what = l.result === 'nothing-to-fork' ? 'nothing to fork' : l.result === 'failed' ? `failed${l.detail === undefined ? '' : `: ${l.detail}`}` : l.result === 'skipped' ? `skipped, ${l.detail ?? 'not sent'}` : l.result
  const time = new Date(l.at - tzOffset * MINUTE).toISOString().slice(11, 16)

  return ` · last ping ${dayKey(l.at, tzOffset) === dayKey(now, tzOffset) ? '' : `${dayName(dayKey(l.at, tzOffset))} `}${time} ${what}`
}

const keeperPlan = (k: Pick<Keeper, 'reason' | 'nextAt'>, now: number): string =>
  k.reason === 'kept warm'
    ? 'kept warm'
    : k.nextAt !== undefined
      ? `ping in ${dur(k.nextAt - now)} (${k.reason ?? 'planned'})`
      : `no ping: ${k.reason ?? 'not planned'}`

type SwitchInput = {
  label: string
  sessionId: string
  ctx: number
  model: string
  spent: number
  lastMainAt: number | undefined
  cacheAt: number | undefined
  ttl: CacheTtl | undefined
  aliveAt: number | undefined
  keeper: Pick<Keeper, 'reason' | 'nextAt'> | undefined
  work: { agents: number; shells: number } | undefined
  hold: Hold['hold']
}

const waitsText = (work: { agents: number; shells: number }): string => {
  const parts = [work.agents > 0 ? plural(work.agents, 'agent') : '', work.shells > 0 ? plural(work.shells, 'shell') : ''].filter(Boolean)

  return parts.length === 0 ? '' : `waits on ${parts.join(', ')}`
}

/** One session on the switchboard: context, cache warm or cold, the next call's price both ways, idle, keeper, waits. */
const switchRow = (s: SwitchInput, p: PaneInput): SwitchRow => {
  if (s.lastMainAt === undefined) {
    return { text: `${s.label} · spent ${usd(s.spent)} · no call yet`, sessionId: s.sessionId, hold: s.hold, canPing: false }
  }
  const left = s.ttl === undefined || s.cacheAt === undefined ? undefined : s.cacheAt + ttlMs(s.ttl) - p.now
  const isWarm = left !== undefined && left > 0
  const price = nextCallCost(p.prices, s.model, s.ctx, s.ttl)
  const isAlive = s.aliveAt !== undefined && p.now - s.aliveAt < ALIVE_MS
  const keeper =
    s.aliveAt === undefined
      ? 'keeper: none (before 1.2.0)'
      : !isAlive
        ? 'keeper off (no process)'
        : s.hold === 'let-go'
          ? 'let cool'
          : isWarm && s.keeper !== undefined
            ? keeperPlan(s.hold === 'warm' ? { reason: 'kept warm' } : s.keeper, p.now)
            : ''
  const parts = [
    s.label,
    `${tok(s.ctx)} ctx`,
    left === undefined ? 'cache TTL unknown' : isWarm ? `cache ${dur(left)}` : 'cache cold',
    isWarm ? `next call ${usd(price.warm)} now, ${usd(price.cold)} cold` : `next call ${usd(price.cold)}`,
    `idle ${dur(p.now - s.lastMainAt)}`,
    keeper,
    s.work === undefined ? '' : waitsText(s.work),
    `spent ${usd(s.spent)}`,
  ].filter(Boolean)

  return { text: parts.join(' · '), sessionId: s.sessionId, hold: s.hold, canPing: isAlive && isWarm, ping: price.warm }
}

const liveInput = (row: LiveRow, hold: Hold['hold']): SwitchInput => ({
  label: row.label,
  sessionId: row.sessionId,
  ctx: row.ctx,
  model: row.model ?? '',
  spent: row.cost,
  lastMainAt: row.lastMainAt,
  cacheAt: row.cacheAt ?? row.lastMainAt,
  ttl: row.ttl,
  aliveAt: row.aliveAt,
  keeper:
    row.keeperReason === undefined
      ? undefined
      : { reason: row.keeperReason, ...(row.keeperNextAt === undefined ? {} : { nextAt: row.keeperNextAt }) },
  work: row.work,
  hold,
})

const liveSection = (l: Ledger | null, m: MonthView | null, p: PaneInput): Section => {
  const rows: Row[] = []
  if (l !== null) {
    const k = keeperOf(l)
    rows.push(
      switchRow(
        {
          label: `${sessionLabel(l)} (this)`,
          sessionId: l.sessionId,
          ctx: mainContext(l) ?? 0,
          model: l.last.mainModel ?? '',
          spent: l.engine.costUsd ?? l.totals.cost,
          lastMainAt: l.last.mainAt,
          cacheAt: k.cacheAt ?? l.last.mainAt,
          ttl: p.ttl,
          aliveAt: p.now,
          keeper: k,
          work: k.work,
          hold: p.hold?.hold ?? null,
        },
        p,
      ),
    )
  }
  // Another session's TTL is its own; a row from before 1.2.0 has none, so this session's stands in.
  for (const row of m?.live ?? []) rows.push(switchRow({ ...liveInput(row, p.holds?.[row.sessionId]?.hold ?? null), ttl: row.ttl ?? p.ttl }, p))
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

/** What a feature keeps out of each call is read from the cache on every later call: tokens x calls x the read price. `calls` is the month's, from every session and subagent, so the sum is a rough upper bound (shown as "about"). */
export const keptCold = (kept: readonly KeptInput[], calls: number, readPerMillion: number): { who: string; tokens: number; usd: number }[] =>
  kept.filter(k => k.tokens > 0).map(k => ({ ...k, usd: (k.tokens * calls * readPerMillion) / 1e6 }))

/** The month as far as it is known: other sessions' ledgers once read, this session's own live (alone before they are). */
const monthOf = (p: PaneInput): MonthView | null => {
  const own = p.ledger === null ? null : buildMonthView(p.monthKey, [p.ledger], p.now)
  if (p.month === null || p.month.month !== p.monthKey) return own

  return own === null ? p.month : mergeViews(p.month, own)
}

const keptSection = (p: PaneInput): Section => {
  const view = monthOf(p)
  const model = p.ledger?.last.mainModel ?? ''
  const read = priceOf(p.prices, model, 100_000).read
  const rows = keptCold(p.kept ?? [], view?.calls ?? 0, read)
  const total = rows.reduce((sum, r) => sum + r.usd, 0)

  return {
    heading: `Kept cold, ${monthName(p.monthKey)}${rows.length === 0 ? '' : ` · about ${usd(total)}`}`,
    rows: rows.length === 0 ? ['nothing kept out of the calls yet (lean-gate off, or nothing turned off)'] : rows.map(r => `${r.who} · ${tokOne(r.tokens)} tok a call · about ${usd(r.usd)}`),
  }
}

const hoursSection = (p: PaneInput): Section => {
  const view = monthOf(p)
  const grid = weekGrid(view?.byHour)

  return { id: 'hours', grid, heading: `When you spend, ${monthName(p.monthKey)} (Mon-Sun, 0-23h)`, rows: [...hourRows(grid), busiestText(grid)] }
}

export const paneSections = (p: PaneInput): Section[] => [
  ...(p.ledger === null ? [] : [sessionSection(p.ledger, p)]),
  ...(p.forecast === undefined ? [] : [p.forecast]),
  liveSection(p.ledger, p.month, p),
  monthSection(p.ledger, p.month, p),
  keptSection(p),
  hoursSection(p),
]

/** The rows the pane's tree takes: headings, rows (a long one wraps), the gaps between and the buttons. */
export const paneRows = (sections: readonly Section[], columns = 100): number =>
  sections.reduce(
    // A switchboard row's buttons sit after its text: about 24 columns.
    (sum, section) =>
      sum + 1 + section.rows.reduce((n, row) => n + Math.max(1, Math.ceil((rowText(row).length + (typeof row === 'string' ? 0 : 24)) / columns)), 0),
    0,
  ) +
  sections.length +
  1

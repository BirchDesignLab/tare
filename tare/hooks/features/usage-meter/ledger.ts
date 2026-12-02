import type { ModelUsage } from 'claude-code'

import type { Acc, AgentEntry, AgentKind, Ledger, LiveRow, MonthView, RateLimit } from './state'
import { contextOf, modelFamily } from './pricing'

// Context-size buckets per call: [0,100k) [100k,200k) [200k,300k) [300k,400k) [400k,∞)
export const BUCKETS = [100_000, 200_000, 300_000, 400_000, Infinity]
const LIVE_MS = 12 * 60 * 60 * 1000

export const bucketOf = (ctx: number): number => BUCKETS.findIndex(top => ctx < top)

export const emptyAcc = (): Acc => ({ calls: 0, in: 0, cw: 0, cr: 0, out: 0, cost: 0, ctxSum: 0, peakCtx: 0 })

export const addCall = (acc: Acc | undefined, u: ModelUsage, cost: number): Acc => {
  const a = acc ?? emptyAcc()
  const ctx = contextOf(u)

  return {
    calls: a.calls + 1,
    in: a.in + u.input_tokens,
    cw: a.cw + u.cache_creation_input_tokens,
    cr: a.cr + u.cache_read_input_tokens,
    out: a.out + u.output_tokens,
    cost: a.cost + cost,
    ctxSum: a.ctxSum + ctx,
    peakCtx: Math.max(a.peakCtx, ctx),
  }
}

// a + b, or a - b when moving an agent's calls out of a kind; a peak cannot be taken back, so it stays.
const combine = (a: Acc | undefined, b: Acc, sign: 1 | -1): Acc => {
  const x = a ?? emptyAcc()

  return {
    calls: x.calls + sign * b.calls,
    in: x.in + sign * b.in,
    cw: x.cw + sign * b.cw,
    cr: x.cr + sign * b.cr,
    out: x.out + sign * b.out,
    cost: x.cost + sign * b.cost,
    ctxSum: x.ctxSum + sign * b.ctxSum,
    peakCtx: sign > 0 ? Math.max(x.peakCtx, b.peakCtx) : x.peakCtx,
  }
}

// Calendar keys from epoch ms and an offset in minutes as Date#getTimezoneOffset gives it,
// so they never depend on the time zone of the module's own environment.
const shifted = (ms: number, tzOffset: number): Date => new Date(ms - tzOffset * 60_000)
export const dayKey = (ms: number, tzOffset: number): string => shifted(ms, tzOffset).toISOString().slice(0, 10)
export const monthKey = (ms: number, tzOffset: number): string => dayKey(ms, tzOffset).slice(0, 7)
/** `YYYY-MM-DDTHH`, the local hour a call fell in. */
export const hourKey = (ms: number, tzOffset: number): string => shifted(ms, tzOffset).toISOString().slice(0, 13)

const monthParts = (month: string): [number, number] => [Number(month.slice(0, 4)), Number(month.slice(5, 7))]
const monthOf = (year: number, month: number): string => `${year}-${String(month).padStart(2, '0')}`

export const prevMonth = (month: string): string => {
  const [year, m] = monthParts(month)

  return m === 1 ? monthOf(year - 1, 12) : monthOf(year, m - 1)
}

export const nextMonth = (month: string): string => {
  const [year, m] = monthParts(month)

  return m === 12 ? monthOf(year + 1, 1) : monthOf(year, m + 1)
}

export const daysInMonth = (month: string): number => {
  const [year, m] = monthParts(month)

  return new Date(Date.UTC(year, m, 0)).getUTCDate()
}

/** Where the month ends up at its current rate; a past month is what it spent. */
export const pace = (spent: number, month: string, at: number, tzOffset: number): number => {
  if (month !== monthKey(at, tzOffset)) return spent
  const now = shifted(at, tzOffset)
  const elapsed = now.getUTCDate() - 1 + (now.getUTCHours() * 60 + now.getUTCMinutes()) / 1440

  return (spent / Math.max(elapsed, 1)) * daysInMonth(month)
}

export const newLedger = (init: { sessionId: string; path: string; startedAt: number; cwd: string }): Ledger => ({
  v: 1,
  ...init,
  updatedAt: init.startedAt,
  totals: emptyAcc(),
  byKind: {},
  byModel: {},
  byDay: {},
  histCalls: BUCKETS.map(() => 0),
  histCost: BUCKETS.map(() => 0),
  agents: {},
  engine: { rateLimits: [], rateLimitKinds: [] },
  last: { mainCosts: [] },
  heavy: { fable: 0, xhigh: 0, max: 0 },
})

export type Step = {
  at: number
  day: string
  /** `hourKey` of the call; left out, the hour map does not count it. */
  hour?: string
  kind: AgentKind
  agentId?: string
  model: string
  effort?: string
  usage: ModelUsage
  cost: number
}

export const applyStep = (l: Ledger, s: Step): Ledger => {
  const ctx = contextOf(s.usage)
  const bucket = bucketOf(ctx)
  const agent = s.agentId === undefined ? undefined : l.agents[s.agentId]
  // A keeper's ping is no call of the main thread's: it leaves the main thread's last call as it was.
  const isMain = s.agentId === undefined && s.kind !== 'keeper'

  return {
    ...l,
    updatedAt: s.at,
    totals: addCall(l.totals, s.usage, s.cost),
    byKind: { ...l.byKind, [s.kind]: addCall(l.byKind[s.kind], s.usage, s.cost) },
    byModel: { ...l.byModel, [s.model]: addCall(l.byModel[s.model], s.usage, s.cost) },
    byDay: { ...l.byDay, [s.day]: addCall(l.byDay[s.day], s.usage, s.cost) },
    histCalls: l.histCalls.map((n, i) => (i === bucket ? n + 1 : n)),
    histCost: l.histCost.map((n, i) => (i === bucket ? n + s.cost : n)),
    agents:
      s.agentId === undefined
        ? l.agents
        : {
            ...l.agents,
            [s.agentId]: {
              ...(agent ?? { kind: s.kind, type: 'unknown' }),
              acc: addCall(agent?.acc, s.usage, s.cost),
            },
          },
    last:
      isMain
        ? {
            mainAt: s.at,
            mainCtx: ctx,
            mainModel: s.model,
            ...(s.effort === undefined ? {} : { mainEffort: s.effort }),
            mainCosts: [...l.last.mainCosts, s.cost].slice(-30),
            mainCtxs: [...(l.last.mainCtxs ?? []), ctx].slice(-10),
          }
        : l.last,
    ...(s.hour === undefined ? {} : { hourly: { ...l.hourly, [s.hour]: (l.hourly?.[s.hour] ?? 0) + s.cost } }),
    heavy:
      isMain
        ? {
            fable: l.heavy.fable + (modelFamily(s.model) === 'fable' ? 1 : 0),
            xhigh: l.heavy.xhigh + (s.effort === 'xhigh' ? 1 : 0),
            max: l.heavy.max + (s.effort === 'max' ? 1 : 0),
          }
        : l.heavy,
  }
}

/** Records what `agent.spawn` said an agent is; calls it made before the spawn answered move to that kind. */
export const withAgent = (
  l: Ledger,
  agentId: string,
  spawned: Omit<AgentEntry, 'acc'>,
): Ledger => {
  const held = l.agents[agentId]
  const entry: AgentEntry = { ...spawned, acc: held?.acc ?? emptyAcc() }
  const agents = { ...l.agents, [agentId]: entry }
  if (held === undefined || held.kind === spawned.kind || held.acc.calls === 0) return { ...l, agents }

  return {
    ...l,
    agents,
    byKind: {
      ...l.byKind,
      [held.kind]: combine(l.byKind[held.kind], held.acc, -1),
      [spawned.kind]: combine(l.byKind[spawned.kind], held.acc, 1),
    },
  }
}

export type Measure = {
  context: { tokens?: number; window: number; percent?: number }
  rateLimits: readonly RateLimit[]
  cost?: { usd: number }
}

export const withEngine = (l: Ledger, m: Measure): Ledger => ({
  ...l,
  engine: {
    ...l.engine,
    ...(m.cost === undefined ? {} : { costUsd: (l.engine.costBase ?? 0) + m.cost.usd }),
    ...(m.context.tokens === undefined ? {} : { ctxTokens: m.context.tokens }),
    ctxWindow: m.context.window,
    ...(m.context.percent === undefined ? {} : { ctxPercent: m.context.percent }),
    rateLimits: m.rateLimits.map(r => ({
      kind: r.kind,
      percentUsed: r.percentUsed,
      ...(r.resetsAt === undefined ? {} : { resetsAt: r.resetsAt }),
    })),
    rateLimitKinds: [...new Set([...l.engine.rateLimitKinds, ...m.rateLimits.map(r => r.kind)])],
  },
})

export const monthDays = (l: Ledger, month: string): [string, Acc][] =>
  Object.entries(l.byDay).filter(([day]) => day.startsWith(month))

export const monthCost = (l: Ledger, month: string): number =>
  monthDays(l, month).reduce((sum, [, acc]) => sum + acc.cost, 0)

/** haiku, sonnet, opus or fable (Mythos counts as Fable, as the prices do), else other. */
export const familyOf = (model: string): string => modelFamily(model) ?? 'other'

/**
 * One ledger per session: a session found in two month folders (one spanning a month end can be in both) keeps the
 * most recently updated file. The month view, the report and `/meter ask` all read through this.
 */
export const latestBySession = (ledgers: readonly Ledger[]): Ledger[] => {
  const bySession = new Map<string, Ledger>()
  for (const l of ledgers) if ((bySession.get(l.sessionId)?.updatedAt ?? -Infinity) < l.updatedAt) bySession.set(l.sessionId, l)

  return [...bySession.values()]
}

const baseName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path

export const repoLabel = (l: Ledger): string => baseName(l.repo?.root ?? l.cwd)

export const sessionLabel = (l: Ledger): string =>
  `${repoLabel(l)}${l.repo?.branch === undefined ? '' : `@${l.repo.branch}`}`

export const liveRow = (l: Ledger): LiveRow => ({
  sessionId: l.sessionId,
  label: sessionLabel(l),
  ctx: l.engine.ctxTokens ?? l.last.mainCtx ?? 0,
  cost: l.engine.costUsd ?? l.totals.cost,
  ...(l.engine.costUsd === undefined ? {} : { engineCost: l.engine.costUsd }),
  estCost: l.totals.cost,
  lastMainAt: l.last.mainAt ?? l.updatedAt,
  updatedAt: l.updatedAt,
  ...(l.last.mainModel === undefined ? {} : { model: l.last.mainModel }),
  ...(l.keeper === undefined
    ? {}
    : {
        work: l.keeper.work,
        ...(l.keeper.cacheAt === undefined ? {} : { cacheAt: l.keeper.cacheAt }),
        ...(l.keeper.ttl === undefined ? {} : { ttl: l.keeper.ttl }),
        ...(l.keeper.aliveAt === undefined ? {} : { aliveAt: l.keeper.aliveAt }),
        ...(l.keeper.reason === undefined ? {} : { keeperReason: l.keeper.reason }),
        ...(l.keeper.nextAt === undefined ? {} : { keeperNextAt: l.keeper.nextAt }),
      }),
  ...(l.trail === undefined ? {} : { trail: l.trail }),
  ...(l.burn === undefined ? {} : { burn: l.burn }),
})

const addTo = (map: Record<string, number>, key: string, n: number): void => {
  map[key] = (map[key] ?? 0) + n
}

/** The month from other sessions' ledgers, read from disk (the caller leaves its own session out). */
export const buildMonthView = (month: string, ledgers: readonly Ledger[], at: number): MonthView => {
  const byHour: Record<string, number> = {}
  const view: MonthView = {
    month,
    refreshedAt: at,
    sessions: 0,
    cost: 0,
    calls: 0,
    byDay: {},
    byModel: {},
    byRepo: {},
    byHour,
    live: [],
  }
  let limitsAt = 0
  for (const l of ledgers) {
    const days = monthDays(l, month)
    if (days.length > 0) {
      const cost = days.reduce((sum, [, acc]) => sum + acc.cost, 0)
      view.sessions += 1
      for (const [day, acc] of days) {
        addTo(view.byDay, day, acc.cost)
        view.cost += acc.cost
        view.calls += acc.calls
      }
      // byModel is kept per session, not per day: a session that crosses months splits by its share.
      const share = l.totals.cost > 0 ? cost / l.totals.cost : 0
      for (const [model, acc] of Object.entries(l.byModel)) addTo(view.byModel, familyOf(model), acc.cost * share)
      addTo(view.byRepo, repoLabel(l), cost)
    }
    for (const [hour, cost] of Object.entries(l.hourly ?? {})) if (hour.startsWith(month)) addTo(byHour, hour, cost)
    if (l.endedAt === undefined && at - l.updatedAt < LIVE_MS) view.live.push(liveRow(l))
    if (l.engine.rateLimits.length > 0 && l.updatedAt > limitsAt) {
      limitsAt = l.updatedAt
      view.rateLimits = l.engine.rateLimits.filter(r => r.resetsAt === undefined || Date.parse(r.resetsAt) > at)
    }
  }
  view.live.sort((a, b) => b.updatedAt - a.updatedAt)

  return view
}

export const parseLedger = (text: string): Ledger | null => {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) return null
    const l = value as Ledger

    return l.v === 1 && typeof l.sessionId === 'string' && typeof l.totals === 'object' ? l : null
  } catch {
    return null
  }
}

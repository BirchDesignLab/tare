// usage-meter's $.state contract: what the status entry, the band and the pane draw from.
// A session's ledger is also the JSON file written to <ledger folder>/<YYYY-MM>/<session id>.json.

/** Which loop a model call ran in. */
export type AgentKind = 'main' | 'subagent' | 'workflow' | 'teammate' | 'fork' | 'other'

/** Token and spend totals over a set of model calls; `cost` in US dollars at list price. */
export type Acc = {
  calls: number
  in: number
  cw: number
  cr: number
  out: number
  cost: number
  ctxSum: number
  peakCtx: number
}

/** One agent loop of the session, as `agent.spawn` described it (`other` when it never did). */
export type AgentEntry = {
  kind: AgentKind
  type: string
  runId?: string
  description?: string
  acc: Acc
}

export type RateLimit = { kind: string; percentUsed: number; resetsAt?: string }

export type Ledger = {
  v: 1
  /** `backfill`: built from the transcripts by `/meter backfill`; absent: recorded live. */
  source?: 'backfill'
  sessionId: string
  /** The file this ledger is written to; fixed when the session's first ledger is made. */
  path: string
  startedAt: number
  updatedAt: number
  endedAt?: number
  endReason?: string
  cwd: string
  repo?: { root: string; name: string | null; branch?: string }
  engineVersion?: string
  totals: Acc
  byKind: Partial<Record<AgentKind, Acc>>
  byModel: Record<string, Acc>
  /** Keyed by local day, YYYY-MM-DD. */
  byDay: Record<string, Acc>
  /** Calls and cost per context bucket: [0,100k) [100k,200k) [200k,300k) [300k,400k) [400k,∞). */
  histCalls: number[]
  histCost: number[]
  agents: Record<string, AgentEntry>
  /** What the engine itself reported (session.measure): cost at its prices, the live window, rate limits. */
  engine: {
    costUsd?: number
    /** The engine's figure from earlier processes of a resumed session: the engine counts each process from 0. */
    costBase?: number
    ctxTokens?: number
    ctxWindow?: number
    ctxPercent?: number
    rateLimits: RateLimit[]
    rateLimitKinds: string[]
  }
  last: {
    mainAt?: number
    mainCtx?: number
    mainModel?: string
    mainEffort?: string
    /** The last 30 main-thread calls' costs. */
    mainCosts: number[]
  }
  heavy: { fable: number; xhigh: number; max: number }
}

export type Alert = { id: string; level: 'warn' | 'info'; text: string }

/** Another session's ledger, read from disk: not ended and written within the last 12 hours. */
export type LiveRow = {
  sessionId: string
  label: string
  ctx: number
  /** What the engine reported, else the estimate. */
  cost: number
  engineCost?: number
  estCost?: number
  lastMainAt: number
  updatedAt: number
}

/** The month from every other session's ledger; the own session is added live. */
export type MonthView = {
  month: string
  refreshedAt: number
  sessions: number
  cost: number
  calls: number
  byDay: Record<string, number>
  byModel: Record<string, number>
  byRepo: Record<string, number>
  live: LiveRow[]
  /** The newest rate limits another session reported, windows not yet reset: shown until this session's first measure. */
  rateLimits?: RateLimit[]
}

declare module 'claude-code' {
  interface PluginState {
    'usage-meter': {
      ledger: Ledger | null
      alerts: Alert[]
      dismissed: string[]
      month: MonthView | null
    }
  }
}

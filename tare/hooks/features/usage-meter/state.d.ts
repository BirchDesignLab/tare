// usage-meter's $.state values: what the status entry, the band and the pane draw from.
// A session's ledger is also the JSON file written to <ledger folder>/<YYYY-MM>/<session id>.json.

/** Which loop a model call ran in. */
export type AgentKind = 'main' | 'subagent' | 'workflow' | 'teammate' | 'fork' | 'keeper' | 'other'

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

/** Why the main thread wrote most of its context to the cache again. */
export type MissCause =
  | 'idle past TTL'
  | 'model switch'
  | 'effort change'
  | 'tools changed'
  | 'system prompt changed'
  | 'compaction'
  | 'resume'
  | 'unknown'

/** A count, tokens and US dollars at list price. */
export type Tally = { n: number; tokens: number; cost: number }

/** The session's waste, priced as the census prices it (scripts/analysis/waste-census.mjs). */
export type Waste = {
  /** Cache rebuilds by cause: `cost` is the write over what a warm read of those tokens costs. */
  misses: Partial<Record<MissCause, Tally>>
  /** Status polls and sleep/wait commands; `cost` is the main calls that asked for them. */
  polls: Tally
  /** Tool errors; `cost` is the main calls spent reacting to them. */
  errors: Tally
  /** Tool results kept in context, by tool (a shell call by command class): `tokens` held now, `cost` the reads so far. */
  carry: Record<string, Tally>
  lastMiss?: { at: number; cause: MissCause; tokens: number; cost: number }
}

/** cache-keeper: the pings that hold the main thread's cache on its TTL clock while a return is likely. */
export type Keeper = {
  /** When the main thread's cache was last written or read: a real call or a ping. */
  cacheAt?: number
  pings: number
  pingCost: number
  /** Real calls after a lapse the pings bridged, and the rebuilds they avoided (at list price). */
  saves: number
  saved: number
  /** Pings in this idle gap; the gap ends at the next real main call. */
  gapPings: number
  /** Pings sent on the Keep warm set at `holdAt`: capped per hold, and not reset by a real call. */
  holdPings?: number
  holdAt?: number
  /** Pings on `day` (local), capped per day. */
  dayPings: number
  day?: string
  lastPingAt?: number
  /** Why the keeper pings or will ping, or why it will not: the band and the switchboard show it. */
  reason?: string
  /** When the planned ping goes out. */
  nextAt?: number
  /** Background work the session waits on: subagents and workflow agents running, background shells. */
  work: { agents: number; shells: number }
  /** The process is alive (its keeper can ping): a heartbeat every few minutes. */
  aliveAt?: number
  /** The main thread's TTL as this session knows it. */
  ttl?: '5m' | '1h'
}

/** A Keep warm or Let go for one session: `<ledger folder>/keeper/<session id>.json`, written by any session, obeyed by its own. */
export type Hold = { hold: 'warm' | 'let-go' | null; at: number }

export type RateLimit = { kind: string; percentUsed: number; resetsAt?: string }

/** One reading of a 5h or 7d window for the forecast: at most one per window every 5 minutes, the newest 24 each. */
export type TrailSample = { kind: string; at: number; pct: number }

/** List-price spend in the 5-minute bucket that starts at `at`: the newest 12, an hour. */
export type BurnBucket = { at: number; cost: number }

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
  /** Absent on ledgers written before 1.2.0 and on backfilled ones. */
  waste?: Waste
  keeper?: Keeper
  /** The forecast's readings and spend: absent on older ledgers and while the forecast is off. */
  trail?: TrailSample[]
  burn?: BurnBucket[]
}

/** `actions`: the cache alert's Keep warm and Let it go, the handover's Hand off (with Hide), in place of Hide. */
export type Alert = {
  id: string
  level: 'warn' | 'info'
  text: string
  actions?: readonly ('keep-warm' | 'let-go' | 'release' | 'hand-off' | 'hide')[]
}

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
  model?: string
  /** From the session's keeper (1.2.0 and later). */
  cacheAt?: number
  ttl?: '5m' | '1h'
  aliveAt?: number
  keeperReason?: string
  keeperNextAt?: number
  work?: { agents: number; shells: number }
  /** The session's forecast readings and spend, merged with this session's. */
  trail?: TrailSample[]
  burn?: BurnBucket[]
}

/** `/meter waste`: the month's waste from every live-recorded ledger, this session's added live. */
export type WasteView = {
  month: string
  refreshedAt: number
  /** Sessions with a waste record, of all the month's. */
  sessions: number
  of: number
  cost: number
  waste: Waste
  keeper: Keeper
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

/** The keys this feature adds to tare's $.state, inlined into PluginState['tare'] by scripts/build/manifest.mjs. */
export interface State {
  ledger: Ledger | null
  alerts: Alert[]
  dismissed: string[]
  month: MonthView | null
  wasteView: WasteView | null
  /** This session's Keep warm or Let go, from its hold file. */
  hold: Hold | null
  /** Holds of the other live sessions, by session id, for the switchboard's buttons. */
  holds: Record<string, Hold>
  /** `/meter demo band-*`: one sample row drawn by the band beside the real ones, until Hide or `/meter demo off`. */
  usageMeterDemo: Alert | null
}
// The meter's module state, its constants and its config: what every other file of the feature reads. Module state
// starts over on a reload; the ledger itself lives in $.state and on disk.
//
// One object, `S`, holds what would be module-level `let`s: an import cannot reassign another file's binding,
// so the files the hooks module was split into share this object instead.
//
// The $.state atoms are NOT here: the engine's scan reads a read/update source only from an atom(...) declared in the
// same file, so each file declares the atoms it uses (same ref, same initial value).

import type { EngineInterface, PluginOptions } from 'claude-code'

import type { Ctx } from '../../shared/feature'
import type { KeeperPolicy, Shape } from './cache'
import { emptyTally } from './extras'
import type { TurnTally } from './extras'
import { LIST_PRICES } from './pricing'
import type { CacheTtl, PriceRow } from './pricing'
import type { Alert, Hold } from './state'

export type Engine = EngineInterface

export const VERSION = '1.6.0'
export const PANE = 'usage-meter'
export const WASTE_PANE = 'usage-meter-waste'
// The keeper's one question over the session's own transcript: four output tokens in the fork-refresh check.
export const PING_PROMPT = 'Reply with the single word: ok'
export const HEARTBEAT_MS = 5 * 60_000
// Commands that rewrite the cache, or may: the sentinel prices them before they run.
export const BREAKERS = ['model', 'fast', 'effort', 'reload-plugins', 'mcp']
export const MINUTE = 60_000
export const FLUSH_MS = 15_000
export const CALLS_FLUSH_MS = 60_000
export const TICK_MS = 20_000
export const MONTH_MS = 5 * MINUTE
export const MAX_ROWS = 50_000
export const ROW_COLUMNS = ['tSec', 'agent', 'model', 'in', 'cacheWrite', 'cacheRead', 'out', 'costMicroUsd']


export type Config = {
  budget: number
  handoverTokens: number
  alertPercent: number
  forecast: boolean
  cacheTtl: 'auto' | CacheTtl
  cacheAlertTokens: number
  priceOverrides: string
  ledgerDir: string
  reportDir: string
  keeper: KeeperPolicy
  keeperGapPings: number
  coldSendTokens: number
  priceTags: boolean
  receipts: boolean
  stopUsd: number
  stopCalls: number
}

export const configOf = (options: PluginOptions): Config => {
  const num = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback
  const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const ttl = str(options.cacheTtl)
  const keeper = str(options.keeper)

  return {
    budget: num(options.monthlyBudgetUsd, 0),
    handoverTokens: num(options.handoverTokens, 300_000),
    alertPercent: num(options.alertPercent, 80),
    forecast: options.forecast !== false,
    cacheTtl: ttl === '5m' || ttl === '1h' ? ttl : 'auto',
    cacheAlertTokens: num(options.cacheAlertTokens, 100_000),
    priceOverrides: str(options.priceOverrides),
    ledgerDir: str(options.ledgerDir),
    reportDir: str(options.reportDir),
    // Pings cost money: by hand (only on Keep warm) unless the person picks auto. Before 1.5.0 auto was the default.
    keeper: keeper === 'off' || keeper === 'auto' ? keeper : 'by hand',
    keeperGapPings: num(options.keeperGapPings, 2),
    coldSendTokens: num(options.coldSendTokens, 300_000),
    priceTags: options.priceTags !== false,
    receipts: options.receipts !== false,
    stopUsd: num(options.stopTurnUsd, 0),
    stopCalls: num(options.stopTurnCalls, 0),
  }
}

/** Until register runs: the feature's ctx as the entry module hands it, with nothing else on. */
const NO_CTX: Ctx = { plugin: 'tare', feature: 'usage-meter', level: 'core', isOn: () => false }

export const S = {
  /** The feature's ctx from register: what status, log and guard key on, and isOn('handoff'). */
  ctx: NO_CTX,
  cfg: configOf({}),
  prices: LIST_PRICES as readonly PriceRow[],
  root: '',
  tzOffset: 0,
  learnedTtl: undefined as CacheTtl | undefined,
  // From the settings (`promptCacheTtl`, `subagentPromptCacheTtl`) or CLAUDE_CODE_PROMPT_CACHE_TTL, read at start.
  settingsTtl: undefined as CacheTtl | undefined,
  settingsAgentTtl: undefined as CacheTtl | undefined,
  isBackfilling: false,
  isWorking: false,
  /** The surface this session started on: the turn receipt is a terminal line only. */
  surface: undefined as string | undefined,
  isDirty: false,
  /** A flush is due (markDirty armed it): no timer wakes while the ledger is unchanged. */
  isFlushArmed: false,
  lastCallsFlush: 0,
  rows: [] as number[][],
  models: [] as string[],
  agentIds: [] as string[],
  // The cache pack's own: what the last main request looked like, and what the hooks saw since.
  prevShape: undefined as Shape | undefined,
  composed: {} as { tools?: string; system?: string },
  compactions: 0,
  isResumed: false,
  // Pauses in this process that ended in a rewrite with no other cause named: the second teaches 5m (learnTtl).
  fiveMinuteSigns: 0,
  isPinging: false,
  typedAt: undefined as number | undefined,
  /** What the person has in the prompt box now, from prompt.change; empty once it is sent. */
  draft: '',
  pendingErrors: 0,
  pendingBreaker: undefined as { command: string; args: string } | undefined,
  runningAgents: new Map<string, number>(),
  shells: [] as number[],
  mainSteps: 0,
  // The extras: the running main turn and what it spent, and what every call spent since the person's last prompt.
  mainTurnId: undefined as string | undefined,
  turnTally: emptyTally() as TurnTally,
  /** Cache-read tokens the running turn's calls read, for the cost note. */
  turnRead: 0,
  sinceInput: { calls: 0, cost: 0 },
  stoppedFor: undefined as string | undefined,
  // Models priced as the fallback that this process has already said so for.
  unpriced: new Set<string>(),
}

export const callsPath = (path: string): string => path.replace(/\.json$/, '.calls.json')
export const ttl = (): CacheTtl | undefined => (S.cfg.cacheTtl === 'auto' ? (S.settingsTtl ?? S.learnedTtl) : S.cfg.cacheTtl)
// Subagents, workflow agents, forks and teammates write the 5m cache unless the settings say otherwise.
export const agentTtl = (): CacheTtl => S.settingsAgentTtl ?? '5m'

const PEOPLE = new Set(['composer', 'bridge', 'sdk'])
// The person typed it: the terminal's prompt box, the desktop app (an SDK host) or a remote client.
export const isPerson = (origin: { kind: string }): boolean => PEOPLE.has(origin.kind)

export const holdPath = (sessionId: string): string => `${S.root}/keeper/${sessionId}.json`

export const parseHold = (text: string): Hold | null => {
  try {
    const value = JSON.parse(text) as Partial<Hold>
    const hold = value.hold === 'warm' || value.hold === 'let-go' ? value.hold : null

    return typeof value.at === 'number' ? { hold, at: value.at } : null
  } catch {
    return null
  }
}

export const asTtl = (value: unknown): CacheTtl | undefined => (value === '5m' || value === '1h' ? value : undefined)

export const ttlOf = (stored: unknown): CacheTtl | undefined =>
  asTtl(typeof stored === 'object' && stored !== null ? (stored as { ttl?: unknown }).ttl : undefined)

export const indexIn = (list: string[], value: string): number => {
  const at = list.indexOf(value)
  if (at >= 0) return at
  list.push(value)

  return list.length - 1
}

export const ACTION_LABELS: Record<NonNullable<Alert['actions']>[number], string> = {
  'keep-warm': 'Keep warm',
  'let-go': 'Let it cool',
  release: 'Let it cool',
  'hand-off': 'Hand off',
  compact: 'Compact',
  hide: 'Hide',
}

/**
 * The handoff feature registers /handoff: the handover alert and the cold-send guard offer it while it is on. The
 * feature's being on says it (no command.list lookup), and a press calls handoff's
 * exported startHandoff directly (what /handoff runs).
 */
export const canHandOff = (): boolean => S.ctx.isOn('handoff')

export const localHour = (now: number): number => new Date(now - S.tzOffset * MINUTE).getUTCHours()

export const commandOf = (input: unknown): string | undefined =>
  typeof input === 'object' && input !== null && typeof (input as { command?: unknown }).command === 'string'
    ? (input as { command: string }).command
    : undefined

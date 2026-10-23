import { atom, read, update } from 'claude-code'
import type { EngineInterface, ModelUsage, PluginOptions, Register, TurnStepInput, TurnStepToolUse, TurnUsage } from 'claude-code'

import type { AgentKind, Alert, Hold, Keeper, Ledger, MissCause, Waste } from '../types'
import {
  addTally,
  chargeCarry,
  dropCarry,
  hashOf,
  holdCarry,
  isAvoidable,
  isPoll,
  isUsualHour,
  keeperOf,
  missCost,
  missOf,
  planPing,
  STOPPED,
  sumKeepers,
  sumWaste,
  tokensOfText,
  toolKey,
  wasteOf,
} from './cache'
import type { KeeperPolicy, Plan, Shape } from './cache'
import { ASK_SYSTEM, askPrompt, emptyTally, ledgerSummary, overBudget, questionOf, receiptText } from './extras'
import type { TurnTally } from './extras'
import type { Section } from './format'
import {
  clockTime,
  count,
  dur,
  mainContext,
  monthName,
  nextCallCost,
  paneRows,
  paneSections,
  rateLabel,
  statusText,
  tok,
  ttlMs,
  usd,
  wasteSections,
} from './format'
import {
  applyStep,
  buildMonthView,
  dayKey,
  daysInMonth,
  monthCost,
  monthKey,
  newLedger,
  nextMonth,
  pace,
  parseLedger,
  prevMonth,
  withAgent,
  withEngine,
} from './ledger'
import { LIST_PRICES, callCost, contextOf, parseOverrides, rebuildCost } from './pricing'
import type { CacheTtl, PriceRow } from './pricing'
import { buildReport, countPrs, parseShortstat } from './report'
import type { RepoOutput } from './report'

const VERSION = '1.4.0'
const PANE = 'usage-meter'
const WASTE_PANE = 'usage-meter-waste'
// The keeper's one question over the session's own transcript: four output tokens in the fork-refresh check.
const PING_PROMPT = 'Reply with the single word: ok'
const HEARTBEAT_MS = 5 * 60_000
// Commands that rewrite the cache, or may: the sentinel prices them before they run.
const BREAKERS = ['model', 'fast', 'effort', 'reload-plugins', 'mcp']
const MINUTE = 60_000
const FLUSH_MS = 15_000
const CALLS_FLUSH_MS = 60_000
const TICK_MS = 20_000
const MONTH_MS = 5 * MINUTE
const MAX_ROWS = 50_000
const ROW_COLUMNS = ['tSec', 'agent', 'model', 'in', 'cacheWrite', 'cacheRead', 'out', 'costMicroUsd']

const ledgerAtom = atom({ plugin: 'usage-meter', key: 'ledger' } as const, null)
const alertsAtom = atom({ plugin: 'usage-meter', key: 'alerts' } as const, [])
const dismissedAtom = atom({ plugin: 'usage-meter', key: 'dismissed' } as const, [])
const monthAtom = atom({ plugin: 'usage-meter', key: 'month' } as const, null)
const wasteViewAtom = atom({ plugin: 'usage-meter', key: 'wasteView' } as const, null)
const holdAtom = atom({ plugin: 'usage-meter', key: 'hold' } as const, null)
const holdsAtom = atom({ plugin: 'usage-meter', key: 'holds' } as const, {})
const demoAtom = atom({ plugin: 'usage-meter', key: 'demo' } as const, null)

type Engine = EngineInterface

type Config = {
  budget: number
  handoverTokens: number
  alertPercent: number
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

const configOf = (options: PluginOptions): Config => {
  const num = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback
  const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const ttl = str(options.cacheTtl)
  const keeper = str(options.keeper)

  return {
    budget: num(options.monthlyBudgetUsd, 0),
    handoverTokens: num(options.handoverTokens, 150_000),
    alertPercent: num(options.alertPercent, 80),
    cacheTtl: ttl === '5m' || ttl === '1h' ? ttl : 'auto',
    cacheAlertTokens: num(options.cacheAlertTokens, 100_000),
    priceOverrides: str(options.priceOverrides),
    ledgerDir: str(options.ledgerDir),
    reportDir: str(options.reportDir),
    keeper: keeper === 'off' || keeper === 'by hand' ? keeper : 'auto',
    keeperGapPings: num(options.keeperGapPings, 2),
    coldSendTokens: num(options.coldSendTokens, 200_000),
    priceTags: options.priceTags !== false,
    receipts: options.receipts !== false,
    stopUsd: num(options.stopTurnUsd, 0),
    stopCalls: num(options.stopTurnCalls, 0),
  }
}

// Module state starts over on a reload; the ledger itself lives in $.state and on disk.
let cfg = configOf({})
let prices: readonly PriceRow[] = LIST_PRICES
let root = ''
let tzOffset = 0
let learnedTtl: CacheTtl | undefined
// From the settings (`promptCacheTtl`, `subagentPromptCacheTtl`) or CLAUDE_CODE_PROMPT_CACHE_TTL, read at start.
let settingsTtl: CacheTtl | undefined
let settingsAgentTtl: CacheTtl | undefined
let isBackfilling = false
let isWorking = false
let isDirty = false
let lastCallsFlush = 0
let rows: number[][] = []
let models: string[] = []
let agentIds: string[] = []
// The cache pack's own: what the last main request looked like, and what the hooks saw since.
let prevShape: Shape | undefined
let composed: { tools?: string; system?: string } = {}
let compactions = 0
let isResumed = false
let isPinging = false
let typedAt: number | undefined
let pendingErrors = 0
let pendingBreaker: { command: string; args: string } | undefined
const runningAgents = new Map<string, number>()
let shells: number[] = []
let mainSteps = 0
// Idea 8's extras: the running main turn and what it spent, and what every call spent since the person's last prompt.
let mainTurnId: string | undefined
let turnTally: TurnTally = emptyTally()
let sinceInput = { calls: 0, cost: 0 }
let stoppedFor: string | undefined

const slash = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '')
const callsPath = (path: string): string => path.replace(/\.json$/, '.calls.json')
const ttl = (): CacheTtl | undefined => (cfg.cacheTtl === 'auto' ? (settingsTtl ?? learnedTtl) : cfg.cacheTtl)
// Subagents, workflow agents, forks and teammates write the 5m cache unless the settings say otherwise.
const agentTtl = (): CacheTtl => settingsAgentTtl ?? '5m'

const PEOPLE = new Set(['composer', 'bridge', 'sdk'])
// The person typed it: the terminal's prompt box, the desktop app (an SDK host) or a remote client.
const isPerson = (origin: { kind: string }): boolean => PEOPLE.has(origin.kind)

const holdPath = (sessionId: string): string => `${root}/keeper/${sessionId}.json`

const parseHold = (text: string): Hold | null => {
  try {
    const value = JSON.parse(text) as Partial<Hold>
    const hold = value.hold === 'warm' || value.hold === 'let-go' ? value.hold : null

    return typeof value.at === 'number' ? { hold, at: value.at } : null
  } catch {
    return null
  }
}

const readHold = async ($: Engine, sessionId: string): Promise<Hold | null> =>
  (await $.fs.exists(holdPath(sessionId))) ? parseHold(await $.fs.read(holdPath(sessionId))) : null

const asTtl = (value: unknown): CacheTtl | undefined => (value === '5m' || value === '1h' ? value : undefined)

const ttlOf = (stored: unknown): CacheTtl | undefined =>
  asTtl(typeof stored === 'object' && stored !== null ? (stored as { ttl?: unknown }).ttl : undefined)

const readSetting = async ($: Engine, key: string): Promise<unknown> => $.settings.read({ key }).catch(() => undefined)

const readSettingsTtl = async ($: Engine): Promise<void> => {
  settingsTtl = asTtl(await $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL')) ?? asTtl(await readSetting($, 'promptCacheTtl'))
  settingsAgentTtl = asTtl(await readSetting($, 'subagentPromptCacheTtl'))
}

const indexIn = (list: string[], value: string): number => {
  const at = list.indexOf(value)
  if (at >= 0) return at
  list.push(value)

  return list.length - 1
}

const log = ($: Engine, text: string): void => $.ui.log(`usage-meter: ${text}`, { to: 'debug' })

const ACTION_LABELS: Record<NonNullable<Alert['actions']>[number], string> = {
  'keep-warm': 'Keep warm',
  'let-go': 'Let it go',
  release: 'Stop keeping',
  'hand-off': 'Hand off',
  hide: 'Hide',
}

const guard = ($: Engine, what: string, work: () => Promise<unknown>): void => {
  work().catch(err => log($, `${what}: ${String(err)}`))
}

// The engine's own time zone, since the module's environment may not have one.
const readTzOffset = async ($: Engine, now: number): Promise<number> => {
  const own = new Date().getTimezoneOffset()
  if (own !== 0) return own
  const held = (await $.store.get('tz')) as { offset?: unknown; at?: unknown } | undefined
  if (typeof held?.offset === 'number' && typeof held.at === 'number' && now - held.at < 12 * 60 * MINUTE) {
    return held.offset
  }
  const asked: [string[], (out: string) => number][] = [
    [['node', '-e', 'process.stdout.write(String(new Date().getTimezoneOffset()))'], out => Number(out)],
    [['powershell', '-NoProfile', '-Command', '[TimeZoneInfo]::Local.GetUtcOffset([DateTime]::Now).TotalMinutes'], out => -Number(out)],
  ]
  for (const [argv, parse] of asked) {
    try {
      const ran = await $.process.run(argv, { timeoutMs: 5000 })
      const offset = parse(ran.stdout.trim())
      if (ran.exitCode === 0 && ran.stdout.trim() !== '' && Number.isFinite(offset)) {
        await $.store.set('tz', { offset, at: now })

        return offset
      }
    } catch {
      // not installed: try the next
    }
  }

  return 0
}

const configDir = async ($: Engine): Promise<string> => {
  const own = await $.env.get('CLAUDE_CONFIG_DIR')
  if (own !== undefined && own !== '') return own
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'

  return `${home}/.claude`
}

const findLedger = async ($: Engine, sessionId: string, now: number): Promise<Ledger | null> => {
  const month = monthKey(now, tzOffset)
  for (const m of [month, prevMonth(month)]) {
    const path = `${root}/${m}/${sessionId}.json`
    if (await $.fs.exists(path)) {
      const found = parseLedger(await $.fs.read(path))
      if (found !== null) return { ...found, path }
    }
  }

  return null
}

const loadRows = async ($: Engine, l: Ledger): Promise<void> => {
  try {
    const held = JSON.parse(await $.fs.read(callsPath(l.path))) as { rows?: number[][]; models?: string[]; agents?: string[] }
    rows = held.rows ?? []
    models = held.models ?? []
    agentIds = held.agents ?? []
  } catch {
    rows = []
    models = []
    agentIds = []
  }
}

const describeRepo = async ($: Engine, sessionId: string): Promise<void> => {
  const repo = await $.session.repo()
  const version = await $.session.version()
  let branch: string | undefined
  if (repo !== null) {
    const ran = await $.process.run(['git', '-C', repo.root, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeoutMs: 5000 })
    if (ran.exitCode === 0 && ran.stdout.trim() !== '') branch = ran.stdout.trim()
  }
  await update($, ledgerAtom, l =>
    l === null || l.sessionId !== sessionId
      ? l
      : {
          ...l,
          engineVersion: version.version,
          ...(repo === null
            ? {}
            : { repo: { root: slash(repo.root), name: repo.name, ...(branch === undefined ? {} : { branch }) } }),
        },
  )
  isDirty = true
}

/** The ledger of the session running now: a new one, a resumed one read back, or the one held across a reload. */
const ensureLedger = async ($: Engine): Promise<Ledger | null> => {
  const sessionId = await $.session.id()
  const held = await read($, ledgerAtom)
  if (held !== null && held.sessionId === sessionId) {
    if (rows.length === 0 && held.totals.calls > 0) await loadRows($, held)

    return held
  }
  const now = await $.clock.now()
  const found = await findLedger($, sessionId, now)
  const fresh = newLedger({
    sessionId,
    path: `${root}/${monthKey(now, tzOffset)}/${sessionId}.json`,
    startedAt: now,
    cwd: slash(await $.session.cwd()),
  })
  rows = []
  models = []
  agentIds = []
  prevShape = undefined
  pendingErrors = 0
  isResumed = found !== null
  if (found !== null) await loadRows($, found)
  const { endedAt: _endedAt, endReason: _endReason, ...kept } = found ?? fresh
  // A resumed session runs in a new process, whose engine counts its cost from 0 again.
  const resumed =
    found?.engine.costUsd === undefined ? kept : { ...kept, engine: { ...kept.engine, costBase: found.engine.costUsd } }
  const l = await update($, ledgerAtom, () => resumed)
  await update($, dismissedAtom, () => [])
  await update($, holdAtom, () => null)
  isDirty = true
  // A timer, not the hook's own dispatch: work that outlives a hook belongs to the clock.
  $.clock.after(0, () => guard($, 'repo', () => describeRepo($, sessionId)))

  return l
}

const flush = async ($: Engine, isFinal: boolean): Promise<void> => {
  const l = await read($, ledgerAtom)
  // A session that never called a model leaves no ledger behind.
  if (l === null || (!isDirty && !isFinal) || l.totals.calls === 0) return
  isDirty = false
  try {
    await $.fs.write(l.path, JSON.stringify(l))
    const now = await $.clock.now()
    if (isFinal || now - lastCallsFlush >= CALLS_FLUSH_MS) {
      lastCallsFlush = now
      await $.fs.write(
        callsPath(l.path),
        JSON.stringify({ v: 1, sessionId: l.sessionId, startedAt: l.startedAt, columns: ROW_COLUMNS, agents: agentIds, models, rows }),
      )
    }
  } catch (err) {
    isDirty = true
    throw err
  }
}

const loadLedgers = async ($: Engine, months: readonly string[]): Promise<Ledger[]> => {
  const found: Ledger[] = []
  for (const month of months) {
    const dir = `${root}/${month}`
    const entries = await $.fs.list(dir).catch(() => [])
    const names = entries
      .filter(entry => entry.kind === 'file' && entry.name.endsWith('.json') && !entry.name.endsWith('.calls.json'))
      .map(entry => entry.name)
    for (let i = 0; i < names.length; i += 16) {
      const batch = await Promise.all(
        names.slice(i, i + 16).map(name => $.fs.read(`${dir}/${name}`).then(parseLedger, () => null)),
      )
      for (const l of batch) if (l !== null) found.push(l)
    }
  }

  return found
}

const refreshMonth = async ($: Engine): Promise<void> => {
  const now = await $.clock.now()
  const month = monthKey(now, tzOffset)
  const own = await read($, ledgerAtom)
  const others = (await loadLedgers($, [month, prevMonth(month)])).filter(l => l.sessionId !== own?.sessionId)
  const view = await update($, monthAtom, () => buildMonthView(month, others, now))
  const inMonth = others.filter(l => monthCost(l, month) > 0)
  const recorded = inMonth.filter(l => l.waste !== undefined)
  await update($, wasteViewAtom, () => ({
    month,
    refreshedAt: now,
    sessions: recorded.length,
    of: inMonth.length,
    cost: inMonth.reduce((sum, l) => sum + monthCost(l, month), 0),
    waste: sumWaste(recorded.map(wasteOf)),
    keeper: sumKeepers(recorded.map(keeperOf)),
  }))
  const holds: Record<string, Hold> = {}
  for (const row of view?.live ?? []) {
    const held = await readHold($, row.sessionId).catch(() => null)
    if (held !== null && held.hold !== null) holds[row.sessionId] = held
  }
  await update($, holdsAtom, () => holds)
}

/** Keep warm, Let go, or neither, for any live session: its own keeper reads the file on its next tick. */
const setHold = async ($: Engine, sessionId: string, hold: Hold['hold']): Promise<void> => {
  const now = await $.clock.now()
  const value: Hold = { hold, at: now }
  await $.fs.write(holdPath(sessionId), JSON.stringify(value))
  const own = await read($, ledgerAtom)
  if (own?.sessionId === sessionId) {
    await update($, holdAtom, () => value)
    await keeperTick($, now)
    await evaluateAlerts($, now)
  } else {
    await update($, holdsAtom, holds => {
      const { [sessionId]: _old, ...rest } = holds

      return hold === null ? rest : { ...rest, [sessionId]: value }
    })
  }
}

/** When the main thread's cache was last written or read: its last call, or a ping since. */
const cacheAtOf = (l: Ledger): number | undefined => keeperOf(l).cacheAt ?? l.last.mainAt

const showStatus = async ($: Engine, now: number): Promise<void> => {
  const l = await read($, ledgerAtom)
  if (l === null) return $.ui.status(undefined)
  const t = ttl()
  const month = await read($, monthAtom)
  $.ui.status(
    statusText({
      ledger: l,
      month,
      monthKey: monthKey(now, tzOffset),
      budget: cfg.budget,
      isWorking,
      isKept: keeperOf(l).nextAt !== undefined || (await read($, holdAtom))?.hold === 'warm',
      ...(t === undefined || cacheAtOf(l) === undefined ? {} : { cacheLeftMs: (cacheAtOf(l) ?? 0) + ttlMs(t) - now }),
    }),
  )
}

// The handoff mod registers /handoff: the handover alert and the cold-send guard offer it while it is listed.
let handoffSeen: { at: number; isListed: boolean } | undefined
const hasHandoff = async ($: Engine, now: number): Promise<boolean> => {
  if (handoffSeen === undefined || now - handoffSeen.at > MINUTE) {
    const listed = await $.command.list().catch(() => [])
    handoffSeen = { at: now, isListed: listed.some(command => command.name === 'handoff') }
  }

  return handoffSeen.isListed
}

// The band's rows, built from figures: alertsFor passes the real ones, /meter demo samples.
const handoverAlert = (ctx: number, canHandOff: boolean): Alert => ({
  id: 'handover',
  level: 'warn',
  text: `Context ${tok(ctx)} is past the ${tok(cfg.handoverTokens)} handover line: hand off or /compact before it grows.`,
  ...(canHandOff ? { actions: ['hand-off', 'hide'] as const } : {}),
})

const cacheExpiringAlert = (left: number, ctx: number, extra: number): Alert => ({
  id: 'cache',
  level: 'info',
  text: `Cache expires in ${dur(left)} on ${tok(ctx)}: a call after that writes it again, about ${usd(extra)} extra.`,
  actions: ['keep-warm', 'let-go'],
})

const rateAlert = (r: { kind: string; percentUsed: number; resetsAt?: string }, now: number): Alert => ({
  id: `rate-${r.kind}`,
  level: 'warn',
  text: `${rateLabel(r.kind)} limit at ${Math.round(r.percentUsed)}%${r.resetsAt === undefined ? '' : `, resets ${clockTime(r.resetsAt, now, tzOffset)}`}.`,
})

const paceAlert = (month: string, projected: number, budget: number, spent: number): Alert => ({
  id: 'pace',
  level: 'warn',
  text: `${monthName(month)} is on pace for ${usd(projected)} against a ${usd(budget)} budget (${usd(spent)} so far).`,
})

const alertsFor = async ($: Engine, l: Ledger, now: number): Promise<Alert[]> => {
  const alerts: Alert[] = []
  const ctx = mainContext(l) ?? 0
  if (ctx >= cfg.handoverTokens) alerts.push(handoverAlert(ctx, await hasHandoff($, now)))
  const t = ttl()
  const cacheAt = cacheAtOf(l)
  const hold = (await read($, holdAtom))?.hold ?? null
  if (t !== undefined && !isWorking && cacheAt !== undefined && ctx >= cfg.cacheAlertTokens && hold !== 'let-go') {
    const left = cacheAt + ttlMs(t) - now
    const warnWithin = t === '1h' ? 10 * MINUTE : 90_000
    const k = keeperOf(l)
    const ping = nextCallCost(prices, l.last.mainModel ?? '', ctx, t).warm
    if (left > 0 && hold === 'warm') {
      alerts.push({
        id: 'cache',
        level: 'info',
        text: `Cache kept warm on ${tok(ctx)}: a ping before each lapse, about ${usd(ping)} an ${t === '1h' ? 'hour' : '4 minutes'}.`,
        actions: ['release'],
      })
    } else if (left > 0 && left <= warnWithin) {
      const extra = rebuildCost(prices, l.last.mainModel ?? '', ctx, t)
      alerts.push(
        k.nextAt !== undefined
          ? {
              id: 'cache',
              level: 'info',
              text: `Cache expires in ${dur(left)} on ${tok(ctx)}: the keeper pings in ${dur(k.nextAt - now)} (${k.reason ?? 'planned'}), about ${usd(ping)}.`,
              actions: ['let-go'],
            }
          : cacheExpiringAlert(left, ctx, extra),
      )
    }
  }
  for (const r of l.engine.rateLimits) if (r.percentUsed >= cfg.alertPercent) alerts.push(rateAlert(r, now))
  const month = await read($, monthAtom)
  const thisMonth = monthKey(now, tzOffset)
  if (cfg.budget > 0 && month !== null && month.month === thisMonth) {
    const spent = month.cost + monthCost(l, thisMonth)
    const projected = pace(spent, thisMonth, now, tzOffset)
    if (projected > cfg.budget) alerts.push(paceAlert(thisMonth, projected, cfg.budget, spent))
  }
  const heavy = [
    /fable|mythos/.test(l.last.mainModel ?? '') ? (l.last.mainModel ?? 'fable') : '',
    l.last.mainEffort === 'xhigh' || l.last.mainEffort === 'max' ? `effort ${l.last.mainEffort}` : '',
  ].filter(Boolean)
  if (heavy.length > 0) alerts.push({ id: 'heavy', level: 'info', text: `Heavy main thread: ${heavy.join(', ')}.` })

  return alerts
}

const evaluateAlerts = async ($: Engine, now: number): Promise<void> => {
  const l = await read($, ledgerAtom)
  if (l === null) return
  const alerts = await alertsFor($, l, now)
  const shown = await read($, alertsAtom)
  // A toast once per crossing: an alert that was not up before.
  for (const alert of alerts) {
    if (!shown.some(one => one.id === alert.id)) $.ui.toast(alert.text, { timeoutMs: 8000 })
  }
  const dismissed = await read($, dismissedAtom)
  const stillUp = dismissed.filter(id => alerts.some(alert => alert.id === id))
  if (stillUp.length !== dismissed.length) await update($, dismissedAtom, () => stillUp)
  const isSame =
    alerts.length === shown.length && alerts.every((alert, i) => alert.id === shown[i]?.id && alert.text === shown[i]?.text)
  if (!isSame) await update($, alertsAtom, () => alerts)
}

const tick = async ($: Engine): Promise<void> => {
  const now = await $.clock.now()
  const own = await read($, ledgerAtom)
  if (own !== null) {
    // Another session's switchboard may have written this one's hold.
    const held = await readHold($, own.sessionId).catch(() => null)
    const current = await read($, holdAtom)
    if (held?.at !== current?.at || held?.hold !== current?.hold) await update($, holdAtom, () => held)
    await keeperTick($, now)
  }
  await showStatus($, now)
  await evaluateAlerts($, now)
  if ((await $.ui.panes()).some(pane => (pane.id === PANE || pane.id === WASTE_PANE) && pane.isShown)) $.ui.invalidate('ui.render')
}

const localHour = (now: number): number => new Date(now - tzOffset * MINUTE).getUTCHours()

const workNow = (now: number): { agents: number; shells: number } => {
  // Nothing that ran this long is still waited on: a lost end is forgotten after 3 hours.
  for (const [id, at] of runningAgents) if (now - at > 3 * 60 * MINUTE) runningAgents.delete(id)
  shells = shells.filter(at => now - at < 3 * 60 * MINUTE)

  return { agents: runningAgents.size, shells: shells.length }
}

const updateKeeper = async ($: Engine, sessionId: string, fn: (k: Keeper) => Keeper): Promise<void> => {
  await update($, ledgerAtom, l => (l === null || l.sessionId !== sessionId ? l : { ...l, keeper: fn(keeperOf(l)) }))
  isDirty = true
}

/** The keeper's plan for this moment: written to the ledger for the band and the switchboard, and the ping when it is due. */
const keeperTick = async ($: Engine, now: number): Promise<void> => {
  const l = await read($, ledgerAtom)
  if (l === null || l.last.mainAt === undefined) return
  const k = keeperOf(l)
  const day = dayKey(now, tzOffset)
  const hours = ((await $.store.get('hours')) as number[] | undefined) ?? []
  const plan: Plan = planPing({
    now,
    policy: cfg.keeper,
    ttl: ttl(),
    cacheAt: cacheAtOf(l),
    ctx: mainContext(l) ?? 0,
    floor: cfg.cacheAlertTokens,
    isWorking: isWorking || isPinging,
    work: workNow(now),
    hold: (await read($, holdAtom))?.hold ?? null,
    gapPings: k.gapPings,
    dayPings: k.day === day ? k.dayPings : 0,
    maxGapPings: cfg.keeperGapPings,
    isUsualHour: isUsualHour(hours, localHour(now)),
    ...(typedAt === undefined ? {} : { typedAgoMs: now - typedAt }),
    ...(k.lastPingAt === undefined ? {} : { lastPingAt: k.lastPingAt }),
  })
  const work = workNow(now)
  const t = ttl()
  const isChanged =
    k.reason !== plan.reason ||
    k.nextAt !== plan.at ||
    k.ttl !== t ||
    k.work.agents !== work.agents ||
    k.work.shells !== work.shells ||
    now - (k.aliveAt ?? 0) >= HEARTBEAT_MS
  if (isChanged) {
    await updateKeeper($, l.sessionId, held => {
      const { nextAt: _nextAt, ttl: _ttl, ...rest } = held

      return {
        ...rest,
        reason: plan.reason,
        work,
        aliveAt: now - (held.aliveAt ?? 0) >= HEARTBEAT_MS ? now : (held.aliveAt ?? now),
        ...(plan.willPing && plan.at !== undefined ? { nextAt: plan.at } : {}),
        ...(t === undefined ? {} : { ttl: t }),
      }
    })
  }
  if (plan.ping && !isPinging) $.clock.after(0, () => guard($, 'ping', () => ping($, l.sessionId, plan.reason)))
}

/** One fork over the session's own transcript: the cache serves it, and the read restarts the cache's TTL clock. */
const ping = async ($: Engine, sessionId: string, reason: string): Promise<void> => {
  if (isPinging || isWorking) return
  isPinging = true
  try {
    const held = await read($, ledgerAtom)
    if (held === null || held.sessionId !== sessionId) return
    const model = held.last.mainModel ?? ''
    const r = await $.model.fork({ prompt: PING_PROMPT })
    const now = await $.clock.now()
    const day = dayKey(now, tzOffset)
    if (!r.isAnswered && r.reason === 'nothing-to-fork') {
      // A host that keeps no snapshot (a desktop session after an app restart, a resume) has nothing to ping with.
      await updateKeeper($, sessionId, k => ({ ...k, gapPings: STOPPED, reason: 'nothing to fork' }))
      log($, 'ping: nothing to fork')

      return
    }
    const usage: ModelUsage = r.usage
    const ctx = usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens
    // A fork writes its own tail at the 5m rate.
    const cost = callCost(prices, model, usage, '5m')
    const isRefreshed = r.isAnswered && usage.cache_read_input_tokens >= 0.5 * ctx
    await update($, ledgerAtom, l =>
      l === null || l.sessionId !== sessionId
        ? l
        : applyStep(l, { at: now, day, kind: 'keeper', model, usage, cost }),
    )
    if (rows.length < MAX_ROWS) {
      rows.push([
        Math.round((now - held.startedAt) / 1000),
        indexIn(agentIds, 'keeper'),
        indexIn(models, model),
        usage.input_tokens,
        usage.cache_creation_input_tokens,
        usage.cache_read_input_tokens,
        usage.output_tokens,
        Math.round(cost * 1e6),
      ])
    }
    await updateKeeper($, sessionId, k => ({
      ...k,
      pings: k.pings + 1,
      pingCost: k.pingCost + cost,
      // A ping that found no cache wrote it again: no more this gap.
      gapPings: isRefreshed ? k.gapPings + 1 : STOPPED,
      dayPings: (k.day === day ? k.dayPings : 0) + 1,
      day,
      lastPingAt: now,
      ...(isRefreshed ? { cacheAt: now } : { reason: 'the ping missed the cache' }),
    }))
    log($, `ping (${reason}): ${isRefreshed ? 'cache held' : 'missed the cache'}, read ${tok(usage.cache_read_input_tokens)}, ${usd(cost)}`)
  } finally {
    isPinging = false
  }
}

// Learns the main thread's cache TTL from a pause: a cache read after more than 5 minutes means 1h.
const learnTtl = async ($: Engine, held: Ledger, model: string, usage: TurnUsage, now: number): Promise<void> => {
  if (cfg.cacheTtl !== 'auto' || settingsTtl !== undefined || held.last.mainAt === undefined || held.last.mainModel !== model) return
  const gap = now - held.last.mainAt
  const ctx = contextOf(usage)
  if (gap < 5.5 * MINUTE || gap > 55 * MINUTE || ctx < 20_000) return
  const seen: CacheTtl | undefined =
    usage.cache_read_input_tokens > 0.5 * ctx ? '1h' : usage.cache_creation_input_tokens > 0.5 * ctx ? '5m' : undefined
  if (seen === undefined || seen === learnedTtl) return
  learnedTtl = seen
  await $.store.set('learnedTtl', { ttl: seen, at: now, gapMs: gap })
  log($, `learned cache TTL ${seen} from a ${dur(gap)} gap`)
}

type Sense = {
  cause: MissCause | undefined
  missCost: number
  saved: number
  pollCost: number
  errorCost: number
  model: string
  ctx: number
  now: number
}

/** What a main call says about the cache and the waste: a miss and its cause, a rebuild the keeper avoided, polls, errors. */
const senseMain = (
  l: Ledger,
  model: string,
  effort: string | undefined,
  usage: TurnUsage,
  toolUses: readonly TurnStepToolUse[],
  cost: number,
  now: number,
): Sense => {
  const t = ttl()
  const shape: Shape = { model, compactions, ...(effort === undefined ? {} : { effort }), ...composed }
  const k = keeperOf(l)
  const cacheAt = prevShape === undefined && !isResumed ? undefined : cacheAtOf(l)
  const cause = missOf({ usage, now, ttl: t, cacheAt, prev: prevShape, shape, isResumed })
  const ctx = contextOf(usage)
  // The call came after the cache would have lapsed, the keeper's pings held it, and the call read it.
  const isSave =
    cause === undefined && k.gapPings > 0 && t !== undefined && l.last.mainAt !== undefined && now - l.last.mainAt >= ttlMs(t)
  prevShape = shape
  isResumed = false
  const isPollCall = toolUses.some(use => isPoll(toolKey(use.name, commandOf(use.input))))
  const errorCost = pendingErrors > 0 ? cost : 0
  pendingErrors = 0

  return {
    cause,
    missCost: cause === undefined ? 0 : missCost(prices, model, usage, t),
    saved: isSave ? rebuildCost(prices, model, ctx, t) : 0,
    pollCost: isPollCall ? cost : 0,
    errorCost,
    model,
    ctx,
    now,
  }
}

const withSense = (l: Ledger, s: Sense | undefined): Ledger => {
  if (s === undefined) return l
  const k = keeperOf(l)
  let w: Waste = chargeCarry(wasteOf(l), prices, s.model, s.ctx)
  if (s.cause !== undefined) {
    w = {
      ...w,
      misses: { ...w.misses, [s.cause]: addTally(w.misses[s.cause], 1, l.last.mainCtx ?? s.ctx, s.missCost) },
      lastMiss: { at: s.now, cause: s.cause, tokens: s.ctx, cost: s.missCost },
    }
  }
  if (s.pollCost > 0) w = { ...w, polls: addTally(w.polls, 0, 0, s.pollCost) }
  if (s.errorCost > 0) w = { ...w, errors: addTally(w.errors, 0, 0, s.errorCost) }
  const { nextAt: _nextAt, ...rest } = k

  return {
    ...l,
    waste: w,
    // A real call opens the next idle gap: the cache is fresh and no ping has gone out in it yet.
    keeper: { ...rest, cacheAt: s.now, gapPings: 0, saves: k.saves + (s.saved > 0 ? 1 : 0), saved: k.saved + s.saved },
  }
}

const commandOf = (input: unknown): string | undefined =>
  typeof input === 'object' && input !== null && typeof (input as { command?: unknown }).command === 'string'
    ? (input as { command: string }).command
    : undefined

const recordStep = async ($: Engine, e: TurnStepInput, usage: TurnUsage, toolUses: readonly TurnStepToolUse[]): Promise<void> => {
  const held = await read($, ledgerAtom)
  if (held === null) return
  const now = await $.clock.now()
  const kind: AgentKind = e.agentId === undefined ? 'main' : (held.agents[e.agentId]?.kind ?? 'other')
  const model = usage.model === '' ? e.model : usage.model
  const effort = e.effort === undefined ? undefined : String(e.effort)
  if (kind === 'main') await learnTtl($, held, model, usage, now)
  const cost = callCost(prices, model, usage, kind === 'main' ? ttl() : agentTtl())
  const sense = kind === 'main' ? senseMain(held, model, effort, usage, toolUses, cost, now) : undefined
  await update($, ledgerAtom, l =>
    l === null || l.sessionId !== held.sessionId
      ? l
      : withSense(applyStep(l, {
          at: now,
          day: dayKey(now, tzOffset),
          kind,
          model,
          usage,
          cost,
          ...(e.agentId === undefined ? {} : { agentId: e.agentId }),
          ...(effort === undefined ? {} : { effort }),
        }),
        sense,
      ),
  )
  if (sense?.cause !== undefined && isAvoidable(sense.cause) && sense.missCost >= 0.5) {
    rebuildToast($, sense.cause, usage.cache_creation_input_tokens, sense.missCost)
  }
  if (rows.length < MAX_ROWS) {
    rows.push([
      Math.round((now - held.startedAt) / 1000),
      e.agentId === undefined ? -1 : indexIn(agentIds, e.agentId),
      indexIn(models, model),
      usage.input_tokens,
      usage.cache_creation_input_tokens,
      usage.cache_read_input_tokens,
      usage.output_tokens,
      Math.round(cost * 1e6),
    ])
  }
  isDirty = true
  turnTally = { ...turnTally, calls: turnTally.calls + 1, cost: turnTally.cost + cost, rebuild: turnTally.rebuild + (sense?.missCost ?? 0) }
  sinceInput = { calls: sinceInput.calls + 1, cost: sinceInput.cost + cost }
  await stopIfOver($)
  await showStatus($, now)
  if (kind === 'main') await evaluateAlerts($, now)
}

/** The budget stop: past the limit with no prompt from the person, the running main turn ends, once per stretch. */
const stopIfOver = async ($: Engine): Promise<void> => {
  if (stoppedFor !== undefined) return
  const why = overBudget(sinceInput, { usd: cfg.stopUsd, calls: cfg.stopCalls })
  if (why === undefined) return
  stoppedFor = why
  const turnId = mainTurnId
  if (turnId !== undefined) $.clock.after(0, () => guard($, 'stop', () => $.turn.abort({ turnId })))
  await stopNotice($, `Turn stopped: ${why}. Send a prompt to go on.`)
}

/** The stop's notice: a transcript line, a native notification, else a toast (the desktop answers no-surface). */
const stopNotice = async ($: Engine, text: string): Promise<string> => {
  $.ui.log(`usage-meter: ${text}`)
  const sent = await $.ui.notify(text).catch(err => ({ isSent: false as const, reason: `failed: ${String(err).slice(0, 80)}` }))
  if (sent.isSent) return `sent via ${sent.channel}`
  $.ui.toast(text, { timeoutMs: 15_000 })

  return `not sent (${sent.reason}), toast shown instead`
}

const rebuildToast = ($: Engine, cause: MissCause, tokens: number, cost: number, tag = ''): void =>
  $.ui.toast(`cache rebuilt (${cause}): ${tok(tokens)} written again, about ${usd(cost)}.${tag}`, { timeoutMs: 10_000 })

const receiptLine = ($: Engine, t: TurnTally, stopped?: string, tag = ''): void =>
  $.ui.log(`usage-meter: ${receiptText(t, stopped)}${tag}`)

/** One dim transcript line after each main turn; the model never reads it. */
const receipt = ($: Engine, isAborted: boolean): void => {
  const t = turnTally
  turnTally = emptyTally()
  if (!cfg.receipts || t.calls === 0) return
  receiptLine($, t, isAborted && stoppedFor !== undefined ? 'budget' : undefined)
}

/** `/meter ask`: Haiku over a summary of this month's and last month's ledgers. */
const ask = async ($: Engine, args: string): Promise<string> => {
  const question = questionOf(args)
  if (question === '') return 'Usage: /meter ask "why was Tuesday expensive?"'
  const now = await $.clock.now()
  const month = monthKey(now, tzOffset)
  await flush($, true)
  const ledgers = await loadLedgers($, [prevMonth(month), month])
  // A session spanning a month end is in both folders: the newer file wins.
  const bySession = new Map<string, Ledger>()
  for (const l of ledgers) if ((bySession.get(l.sessionId)?.updatedAt ?? -1) < l.updatedAt) bySession.set(l.sessionId, l)
  if (bySession.size === 0) return 'No ledgers yet: /meter backfill reads past sessions in.'
  const r = await $.model.complete({
    model: 'haiku',
    system: ASK_SYSTEM,
    prompt: askPrompt(question, ledgerSummary([...bySession.values()], dayKey(now, tzOffset))),
    maxTokens: 800,
    timeoutMs: 60_000,
  })
  if (!r.isAnswered) return `No answer: ${r.reason}${r.reason === 'api-error' ? ` (${r.status ?? 'no status'})` : ''}.`
  const cost = callCost(prices, 'claude-haiku-5-5', r.usage, '5m')

  return `${r.text.trim()}\n\n(Haiku over ${count(bySession.size)} ledgers, ${tok(contextOf(r.usage))} in, about ${usd(cost)}.)`
}

const gitOutput = async ($: Engine, repoRoot: string, month: string): Promise<RepoOutput> => {
  const empty: RepoOutput = { root: repoRoot, commits: 0, added: 0, removed: 0 }
  try {
    const email = (await $.process.run(['git', '-C', repoRoot, 'config', 'user.email'], { timeoutMs: 5000 })).stdout.trim()
    const ran = await $.process.run(
      [
        'git', '-C', repoRoot, 'log', '--all', '--no-merges',
        `--since=${month}-01T00:00:00`, `--until=${nextMonth(month)}-01T00:00:00`,
        ...(email === '' ? [] : [`--author=${email}`]),
        '--shortstat', '--format=@%H',
      ],
      { timeoutMs: 30_000 },
    )
    if (ran.exitCode !== 0) return { ...empty, error: ran.stderr.trim().slice(0, 200) }

    return { ...empty, ...parseShortstat(ran.stdout), ...(email === '' ? {} : { author: email }), ...(await prOutput($, repoRoot, month)) }
  } catch (err) {
    return { ...empty, error: String(err).slice(0, 200) }
  }
}

// The month's pull requests by the gh user, opened and merged, from the repo's own remote.
const prOutput = async ($: Engine, repoRoot: string, month: string): Promise<Pick<RepoOutput, 'prs' | 'prError'>> => {
  try {
    const remotes = await $.process.run(['git', '-C', repoRoot, 'remote'], { timeoutMs: 5000 })
    if (remotes.exitCode !== 0 || remotes.stdout.trim() === '') return { prError: 'no git remote' }
    const range = `${month}-01..${month}-${String(daysInMonth(month)).padStart(2, '0')}`
    const counts: number[] = []
    for (const search of [`created:${range}`, `merged:${range}`]) {
      const ran = await $.process.run(
        ['gh', 'pr', 'list', '--author', '@me', '--state', 'all', '--search', search, '--json', 'number', '--limit', '1000'],
        { cwd: repoRoot, timeoutMs: 30_000 },
      )
      const found = ran.exitCode === 0 ? countPrs(ran.stdout) : undefined
      if (found === undefined) return { prError: (ran.stderr.trim().split(/\r?\n/)[0] ?? '').slice(0, 200) || 'gh gave no list' }
      counts.push(found)
    }

    return { prs: { opened: counts[0] ?? 0, merged: counts[1] ?? 0 } }
  } catch (err) {
    return { prError: `gh not run: ${String(err).slice(0, 160)}` }
  }
}

const BACKFILL_FLAGS = ['--force', '--dry-run']

type BackfillDone = { written?: number; kept?: number; calls?: number; cost?: number; ms?: number; dryRun?: boolean }

/** Runs the shipped Node script over the transcripts; it writes the ledgers itself and prints a JSON summary last. */
const backfill = async ($: Engine, args: readonly string[]): Promise<string> => {
  const month = args.find(arg => /^\d{4}-\d{2}$/.test(arg))
  const flags = args.filter(arg => BACKFILL_FLAGS.includes(arg))
  const version = await $.process.run(['node', '--version'], { timeoutMs: 10_000 }).catch(() => undefined)
  if (version === undefined || version.exitCode !== 0) return 'Backfill needs Node 23.6 or later on PATH: node was not found.'
  const [major = 0, minor = 0] = version.stdout.trim().replace(/^v/, '').split('.').map(Number)
  if (major < 23 || (major === 23 && minor < 6)) return `Backfill needs Node 23.6 or later on PATH (found ${version.stdout.trim()}).`
  await flush($, true)
  const ran = await $.process.run(
    [
      'node', `${slash($.plugin.root)}/scripts/backfill.mjs`,
      '--ledger', root, '--projects', `${slash(await configDir($))}/projects`,
      '--skip', await $.session.id(), '--tz-offset', String(tzOffset),
      ...(month === undefined ? [] : ['--month', month]), ...flags,
    ],
    { timeoutMs: 600_000 },
  )
  const last = ran.stdout.trim().split(/\r?\n/).at(-1) ?? ''
  let done: BackfillDone | undefined
  try {
    done = JSON.parse(last) as BackfillDone
  } catch {
    done = undefined
  }
  if (ran.exitCode !== 0 || done === undefined) {
    return `Backfill failed (exit ${ran.exitCode}): ${(ran.stderr.trim() || last).slice(0, 300)}`
  }
  await refreshMonth($)

  return `Backfill${done.dryRun === true ? ' (dry run)' : ''}${month === undefined ? '' : ` ${month}`}: ${count(done.written ?? 0)} sessions ${done.dryRun === true ? 'to write' : 'written'}, ${count(done.calls ?? 0)} calls, ${usd(done.cost ?? 0)} list-price; ${count(done.kept ?? 0)} kept as they were; ${dur(done.ms ?? 0)}.`
}

const runBackfill = async ($: Engine, args: readonly string[]): Promise<void> => {
  try {
    $.ui.toast(await backfill($, args), { timeoutMs: 15_000 })
  } catch (err) {
    $.ui.toast(`Backfill failed: ${String(err).slice(0, 300)}`, { timeoutMs: 15_000 })
  } finally {
    isBackfilling = false
  }
}

const startBackfill = ($: Engine, args: readonly string[]): string => {
  if (isBackfilling) return 'Backfill is already running.'
  isBackfilling = true
  $.clock.after(0, () => guard($, 'backfill', () => runBackfill($, args)))

  return 'Backfill started: reading the transcripts. A toast says when it is done.'
}

const writeReport = async ($: Engine, wanted: string | undefined): Promise<string> => {
  const now = await $.clock.now()
  const month = wanted !== undefined && /^\d{4}-\d{2}$/.test(wanted) ? wanted : monthKey(now, tzOffset)
  await flush($, true)
  const ledgers = await loadLedgers($, [month, prevMonth(month)])
  const roots = [...new Set(ledgers.flatMap(l => (l.repo === undefined ? [] : [l.repo.root])))]
  const output: RepoOutput[] = []
  for (const repoRoot of roots) output.push(await gitOutput($, repoRoot, month))
  const report = buildReport({ month, ledgers, output, generatedAt: now, tzOffset, ledgerRoot: root, version: VERSION })
  const dir = slash(cfg.reportDir === '' ? `${root}/reports` : cfg.reportDir)
  await $.fs.write(`${dir}/usage-${month}.md`, report.md)
  await $.fs.write(`${dir}/usage-${month}.csv`, report.csv)

  return `Wrote ${dir}/usage-${month}.md and .csv: ${usd(report.total)} list-price over ${report.sessions} sessions.`
}

const currentSections = async ($: Engine): Promise<Section[]> => {
  const now = await $.clock.now()
  const t = ttl()

  return paneSections({
    ledger: await read($, ledgerAtom),
    month: await read($, monthAtom),
    monthKey: monthKey(now, tzOffset),
    now,
    tzOffset,
    budget: cfg.budget,
    ttl: t,
    ttlSource:
      cfg.cacheTtl !== 'auto' ? 'config' : settingsTtl !== undefined ? 'settings' : t === undefined ? 'not learned yet' : 'learned',
    subagentTtl: agentTtl(),
    subagentTtlSource: settingsAgentTtl === undefined ? 'default' : 'settings',
    prices,
    hold: await read($, holdAtom),
    holds: await read($, holdsAtom),
  })
}

const openPane = async ($: Engine): Promise<string> => {
  $.clock.after(0, () => guard($, 'month', () => refreshMonth($)))
  // Inline above the prompt the pane opens a third of the screen tall unless asked: ask for the whole of it.
  const opened = await $.ui.open({ id: PANE, title: 'Usage meter', rows: paneRows(await currentSections($)) })

  return opened.isPlaced ? 'pane opened.' : `pane waiting: ${opened.reason}.`
}

const openWaste = async ($: Engine): Promise<string> => {
  await refreshMonth($)
  const now = await $.clock.now()
  const sections = wasteSections({ ledger: await read($, ledgerAtom), view: await read($, wasteViewAtom), monthKey: monthKey(now, tzOffset), now })
  const opened = await $.ui.open({ id: WASTE_PANE, title: 'Usage meter: waste', rows: paneRows(sections) })

  return opened.isPlaced ? 'waste pane opened.' : `waste pane waiting: ${opened.reason}.`
}

/** The sentinel's price tag before a command that rewrites a warm cache, or may. */
const priceTag = async ($: Engine, command: string): Promise<'run' | 'later' | 'not now'> => {
  const l = await read($, ledgerAtom)
  const t = ttl()
  const cacheAt = l === null ? undefined : cacheAtOf(l)
  const now = await $.clock.now()
  const ctx = l === null ? 0 : (mainContext(l) ?? 0)
  if (l === null || t === undefined || cacheAt === undefined || now >= cacheAt + ttlMs(t) || ctx < cfg.cacheAlertTokens) return 'run'
  const model = l.last.mainModel ?? ''
  // The terminal asks before /model itself; an effort change on a 5.5 model keeps the cache.
  if (command === 'model' && (await $.session.surfaces()).includes('terminal')) return 'run'
  if (command === 'effort' && /-5-5/.test(model)) return 'run'

  return askPrice($, command, ctx, rebuildCost(prices, model, ctx, t))
}

type PriceChoice = 'run' | 'later' | 'not now'

const askPrice = async ($: Engine, command: string, ctx: number, cost: number, tag = ''): Promise<PriceChoice> => {
  const verb = command === 'reload-plugins' || command === 'mcp' ? 'may rewrite' : 'rewrites'
  const answer = await $.ui
    .ask(`${tag}/${command} ${verb} ${tok(ctx)} cached tokens, about ${usd(cost)}. Run it now?`, [
      'Run it now',
      'After the next /clear',
      'Not now',
    ])
    .catch(() => 'Run it now')

  return answer === 'Run it now' ? 'run' : answer === 'After the next /clear' ? 'later' : 'not now'
}

type ColdChoice = 'send' | 'compact' | 'cancel' | 'handoff'

const askCold = async ($: Engine, ctx: number, price: { cold: number; warm: number }, canHandOff: boolean, tag = ''): Promise<ColdChoice> => {
  const answer = await $.ui
    .ask(
      `${tag}The cache is cold on ${tok(ctx)}: this prompt writes it again, about ${usd(price.cold)} (a warm call reads it for ${usd(price.warm)}). Send it?`,
      ['Send', 'Compact first', ...(canHandOff ? ['Hand off instead'] : []), 'Cancel'],
    )
    .catch(() => 'Send')

  return answer === 'Compact first' ? 'compact' : answer === 'Hand off instead' ? 'handoff' : answer === 'Cancel' ? 'cancel' : 'send'
}

/** The cold-send guard: a prompt about to rewrite a big cold cache asks first. */
const coldSend = async ($: Engine): Promise<ColdChoice> => {
  const l = await read($, ledgerAtom)
  const t = ttl()
  const cacheAt = l === null ? undefined : cacheAtOf(l)
  const ctx = l === null ? 0 : (mainContext(l) ?? 0)
  const now = await $.clock.now()
  if (cfg.coldSendTokens <= 0 || l === null || t === undefined || cacheAt === undefined) return 'send'
  if (now < cacheAt + ttlMs(t) || ctx < cfg.coldSendTokens) return 'send'

  return askCold($, ctx, nextCallCost(prices, l.last.mainModel ?? '', ctx, t), await hasHandoff($, now))
}

// `/meter demo <id>`: each surface through its real drawing or asking code, with sample figures and `(demo)` on it.
// Nothing real changes: no ledger, hold or budget writes, no ping, no command run, no prompt sent.
const DEMO_IDS = ['band-handover', 'band-cache', 'band-limit', 'band-budget', 'ask-price', 'ask-cold', 'toast-rebuild', 'receipt', 'notify'] as const
const DEMO_TAG = ' (demo)'
const DEMO_MODEL = 'claude-opus-5-5'
const DEMO_CTX = 300_000

const DEMO_WOULD: Record<NonNullable<Alert['actions']>[number], string> = {
  'keep-warm': 'would keep the cache warm, a ping before each lapse',
  'let-go': 'would let the cache lapse, no pings this gap',
  release: 'would stop keeping the cache warm',
  'hand-off': 'would run /handoff',
  hide: 'would hide the row until it crosses again',
}

const PRICE_WOULD: Record<PriceChoice, string> = {
  run: 'would run /model now',
  later: 'would run /model after the next /clear',
  'not now': 'would not run /model; the cache stays warm',
}

const COLD_WOULD: Record<ColdChoice, string> = {
  send: 'would send the prompt',
  compact: 'would compact first, then send',
  handoff: 'would run /handoff transcript and put the prompt back in the box',
  cancel: 'would hold the prompt back and put it in the box',
}

const demoAlert = async ($: Engine, id: string, now: number): Promise<Alert | undefined> => {
  const t: CacheTtl = '1h'
  const budget = cfg.budget > 0 ? cfg.budget : 2500
  const base =
    id === 'band-handover'
      ? handoverAlert(Math.max(182_000, cfg.handoverTokens + 32_000), await hasHandoff($, now))
      : id === 'band-cache'
        ? cacheExpiringAlert(7 * MINUTE, DEMO_CTX, rebuildCost(prices, DEMO_MODEL, DEMO_CTX, t))
        : id === 'band-limit'
          ? rateAlert({ kind: 'five_hour', percentUsed: Math.max(86, cfg.alertPercent), resetsAt: new Date(now + 2 * 60 * MINUTE).toISOString() }, now)
          : id === 'band-budget'
            ? paceAlert(monthKey(now, tzOffset), budget * 1.36, budget, budget * 0.76)
            : undefined

  return base === undefined ? undefined : { ...base, id: `demo-${base.id}`, text: `${base.text}${DEMO_TAG}` }
}

const isDemo = (alert: Alert): boolean => alert.id.startsWith('demo-')

/** A press on the demo row: says what it would do, and clears the row. */
const demoPress = async ($: Engine, action: keyof typeof DEMO_WOULD): Promise<void> => {
  $.ui.toast(`demo: ${DEMO_WOULD[action]}`)
  await update($, demoAtom, () => null)
}

const demo = async ($: Engine, id: string | undefined): Promise<string> => {
  const list = `demo ids: ${DEMO_IDS.join(', ')}; off clears.`
  if (id === undefined || id === '') return list
  if (id === 'off') {
    await update($, demoAtom, () => null)

    return 'demo off: demo state cleared.'
  }
  const now = await $.clock.now()
  const alert = await demoAlert($, id, now)
  if (alert !== undefined) {
    await update($, demoAtom, () => alert)

    return `${id}: shown in the band above the prompt${DEMO_TAG}; Hide or /meter demo off clears it.`
  }
  if (id === 'ask-price') {
    const cost = rebuildCost(prices, DEMO_MODEL, DEMO_CTX, '1h')
    // An ask waits on the person: a timer, not the command's own dispatch.
    $.clock.after(0, () => guard($, 'demo ask', async () => $.ui.toast(`demo: ${PRICE_WOULD[await askPrice($, 'model', DEMO_CTX, cost, '(demo) ')]}`)))

    return 'ask-price: asking (demo); the answer comes back as a toast, nothing runs.'
  }
  if (id === 'ask-cold') {
    const price = nextCallCost(prices, DEMO_MODEL, DEMO_CTX, '1h')
    const canHandOff = await hasHandoff($, now)
    $.clock.after(0, () => guard($, 'demo ask', async () => $.ui.toast(`demo: ${COLD_WOULD[await askCold($, DEMO_CTX, price, canHandOff, '(demo) ')]}`)))

    return 'ask-cold: asking (demo); the answer comes back as a toast, nothing is sent.'
  }
  if (id === 'toast-rebuild') {
    rebuildToast($, 'model switch', 280_000, missCost(prices, DEMO_MODEL, { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 280_000 }, '1h'), DEMO_TAG)

    return 'toast-rebuild: toast shown (demo).'
  }
  if (id === 'receipt') {
    receiptLine($, { calls: 7, cost: 0.84, polls: 2, errors: 1, rebuild: 0 }, undefined, DEMO_TAG)

    return 'receipt: line written to the transcript (demo).'
  }
  if (id === 'notify') {
    const why = overBudget({ calls: 3, cost: 5.2 }, { usd: 5, calls: 0 }) ?? '$5.20 since your last prompt'

    return `notify: ${await stopNotice($, `(demo) Turn stopped: ${why}. Send a prompt to go on.`)}`
  }

  return list
}

const countPrompt = async ($: Engine, now: number): Promise<void> => {
  const hours = ((await $.store.get('hours')) as number[] | undefined) ?? Array.from({ length: 24 }, () => 0)
  const hour = localHour(now)
  await $.store.set(
    'hours',
    hours.map((n, i) => (i === hour ? n + 1 : n)),
  )
}

const start = async ($: Engine): Promise<void> => {
  const now = await $.clock.now()
  root = slash(cfg.ledgerDir === '' ? `${await configDir($)}/usage-meter` : cfg.ledgerDir)
  tzOffset = await readTzOffset($, now)
  learnedTtl = ttlOf(await $.store.get('learnedTtl'))
  await readSettingsTtl($)
  await $.command.register({
    name: 'meter',
    description: 'Usage meter pane: this session, live sessions, the month',
    argumentHint: '[waste | ask "<question>" | refresh | report [YYYY-MM] | backfill [YYYY-MM] [--force] [--dry-run] [--wait] | demo <id>]',
  })
  await $.command.register({
    name: 'meter-report',
    description: 'Write the month usage report (Markdown and CSV)',
    argumentHint: '[YYYY-MM]',
  })
  await ensureLedger($)
  if ((await $.store.get('welcomed')) !== true) {
    await $.store.set('welcomed', true)
    $.ui.toast(
      // The engine puts the plugin's name in front of a toast. A terminal shows one line of it: keep it short.
      'on: cost in the status entry, /meter for the pane, /meter backfill for past sessions.',
      { timeoutMs: 15_000 },
    )
  }
  $.clock.every(FLUSH_MS, () => guard($, 'flush', () => flush($, false)))
  $.clock.every(TICK_MS, () => guard($, 'tick', () => tick($)))
  $.clock.every(MONTH_MS, () => guard($, 'month', () => refreshMonth($)))
  $.clock.after(0, () => guard($, 'month', () => refreshMonth($).then(() => tick($))))
}

const spawnedKind = (e: { workflow?: unknown; isTeammate?: true; fork: boolean }): AgentKind =>
  e.workflow !== undefined ? 'workflow' : e.isTeammate === true ? 'teammate' : e.fork ? 'fork' : 'subagent'

export const register: Register = (on, options) => {
  cfg = configOf(options)
  prices = [...parseOverrides(cfg.priceOverrides), ...LIST_PRICES]

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    try {
      await start($)
    } catch (err) {
      log($, `start: ${String(err)}`)
    }

    return started
  })

  on('session.end', async ($, e, next) => {
    try {
      const now = await $.clock.now()
      await update($, ledgerAtom, l =>
        l === null || l.sessionId !== e.sessionId ? l : { ...l, endedAt: now, endReason: e.reason },
      )
      await flush($, true)
    } catch (err) {
      log($, `end: ${String(err)}`)
    }

    return next(e)
  })

  // A /clear or a resume moves the process to another session id: the next main turn starts its ledger.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      isWorking = true
      mainTurnId = e.turnId
      turnTally = emptyTally()
      try {
        await ensureLedger($)
      } catch (err) {
        log($, `turn: ${String(err)}`)
      }
      // Stopped and still no prompt from the person (a task notification, a peer's message): this turn ends too.
      if (stoppedFor !== undefined) {
        const turnId = e.turnId
        $.clock.after(0, () => guard($, 'stop', () => $.turn.abort({ turnId })))
        $.ui.log(`usage-meter: turn stopped: ${stoppedFor}. Send a prompt to go on.`)
      }
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const answered = await next(e)
    if (e.agentId !== undefined) runningAgents.delete(e.agentId)
    if (e.agentId === undefined) {
      isWorking = false
      mainTurnId = undefined
      receipt($, e.reason === 'aborted')
      try {
        await flush($, false)
        await tick($)
      } catch (err) {
        log($, `turn end: ${String(err)}`)
      }
    }

    return answered
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) mainSteps += 1
    let response
    try {
      response = yield* next(e)
    } finally {
      if (e.agentId === undefined) mainSteps -= 1
    }
    try {
      if (response.usage !== null) await recordStep($, e, response.usage, response.toolUses)
    } catch (err) {
      log($, `step: ${String(err)}`)
    }

    return response
  })

  // Tags each agent with what spawned it, so its calls count as subagent, workflow, teammate or fork.
  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    const agentId = started.agentId
    if (agentId !== undefined) {
      runningAgents.set(agentId, await $.clock.now())
      try {
        await update($, ledgerAtom, l =>
          l === null
            ? l
            : withAgent(l, agentId, {
                kind: spawnedKind(e),
                type: e.subagentType,
                ...(e.workflow === undefined ? {} : { runId: e.workflow.runId }),
                ...(e.description === '' ? {} : { description: e.description.slice(0, 80) }),
              }),
        )
        isDirty = true
      } catch (err) {
        log($, `spawn: ${String(err)}`)
      }
    }

    return started
  }).catch(($, e, next) => next(e)) // an observer: whatever fails here, the spawn goes on

  on('session.measure', async ($, e, next) => {
    try {
      await update($, ledgerAtom, l => (l === null ? l : withEngine(l, e)))
      isDirty = true
      const now = await $.clock.now()
      await showStatus($, now)
      await evaluateAlerts($, now)
    } catch (err) {
      log($, `measure: ${String(err)}`)
    }

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'task-notification' && shells.length > 0) shells = shells.slice(1)
    if (!isPerson(e.origin) || e.command !== undefined || e.isMeta === true) return next(e)
    // The person is here: the budget stop counts afresh.
    sinceInput = { calls: 0, cost: 0 }
    stoppedFor = undefined
    const now = await $.clock.now()
    typedAt = undefined
    $.clock.after(0, () => guard($, 'hours', () => countPrompt($, now)))
    const own = await read($, ledgerAtom)
    // The person is back: a Keep warm or Let go held for the gap that just ended.
    if (own !== null && (await read($, holdAtom))?.hold != null) {
      $.clock.after(0, () => guard($, 'hold', () => setHold($, own.sessionId, null)))
    }
    const choice = await coldSend($)
    if (choice === 'cancel') {
      await $.prompt.fill({ text: e.text }).catch(() => undefined)

      return { drop: 'held back: the cache is cold. The prompt is back in the box.' }
    }
    if (choice === 'handoff') {
      await $.prompt.fill({ text: e.text }).catch(() => undefined)
      $.clock.after(0, () => guard($, 'hand off', () => $.command.run({ command: 'handoff', args: 'transcript' })))

      return { drop: 'held back: the cache is cold. /handoff writes the handoff from the transcript; the prompt is back in the box.' }
    }
    if (choice === 'compact') {
      const compacted = await $.session.compact().catch(err => ({ skip: String(err) }))
      if ('skip' in compacted && compacted.skip !== undefined) log($, `compact first: ${compacted.skip}`)
    }

    return next(e)
  }).catch(($, e, next) => next(e)) // the guard fails open: the prompt goes

  // Typing into a session whose cache lapses within minutes: the keeper warms it before the prompt goes.
  on('prompt.change', async ($, e, next) => {
    const answered = await next(e)
    if (e.text.trim() !== '' && !isWorking) {
      const now = await $.clock.now()
      typedAt = now
      $.clock.after(0, () => guard($, 'typing', () => keeperTick($, now)))
    }

    return answered
  }).catch(($, e, next) => next(e))

  // The request's tools and system prompt, hashed: a miss compares them with the last request's. A subagent renders
  // its own, so only a render while a main-thread step is out counts.
  on('prompt.compose', async ($, e, next) => {
    const composedNow = await next(e)
    if (mainSteps === 0) return composedNow
    composed = {
      tools: hashOf([...e.tools].sort().join(',')),
      system: hashOf(composedNow.sections.map(section => `${section.id}\n${section.text}`).join('\n')),
    }

    return composedNow
  }).catch(($, e, next) => next(e))

  on('session.compact', async ($, e, next) => {
    const compacted = await next(e)
    if (e.agentId === undefined && !('skip' in compacted && compacted.skip !== undefined)) {
      compactions += 1
      await update($, ledgerAtom, l => (l === null ? l : { ...l, waste: dropCarry(wasteOf(l)) }))
      isDirty = true
    }

    return compacted
  }).catch(($, e, next) => next(e))

  // Tool results the main thread keeps (carry), its errors, and background work it will wait on.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId !== undefined || ran.deny !== undefined) return ran
    try {
      const input = e as unknown as { command?: unknown; run_in_background?: unknown }
      const key = toolKey(String(e.tool), typeof input.command === 'string' ? input.command : undefined)
      if (ran.isError === true) pendingErrors += 1
      if (ran.isError === true) turnTally = { ...turnTally, errors: turnTally.errors + 1 }
      if (isPoll(key)) turnTally = { ...turnTally, polls: turnTally.polls + 1 }
      if ((key.startsWith('Bash:') || key.startsWith('PowerShell:')) && input.run_in_background === true) shells.push(await $.clock.now())
      if (String(e.tool) === 'Monitor') shells.push(await $.clock.now())
      const tokens = tokensOfText(ran.text ?? '')
      await update($, ledgerAtom, l => {
        if (l === null) return l
        let w = holdCarry(wasteOf(l), key, tokens)
        if (isPoll(key)) w = { ...w, polls: addTally(w.polls, 1, tokens, 0) }
        if (ran.isError === true) w = { ...w, errors: addTally(w.errors, 1, tokens, 0) }

        return { ...l, waste: w }
      })
      isDirty = true
    } catch (err) {
      log($, `tool: ${String(err)}`)
    }

    return ran
  }).catch(($, e, next) => next(e)) // an observer: the call goes on

  for (const command of BREAKERS) {
    on('command.run', { command }, async ($, e, next) => {
      if (!cfg.priceTags || !isPerson(e.origin)) return next(e)
      const choice = await priceTag($, command)
      if (choice === 'not now') return { text: `/${command} not run: the cache stays warm.` }
      if (choice === 'later') {
        pendingBreaker = { command, args: e.args }

        return { text: `/${command} runs after the next /clear.` }
      }

      return next(e)
    }).catch(($, e, next) => next(e))
  }

  on('command.run', { command: 'clear' }, async ($, e, next) => {
    const cleared = await next(e)
    const held = pendingBreaker
    pendingBreaker = undefined
    if (held !== undefined) $.clock.after(0, () => guard($, 'after clear', () => $.command.run({ command: held.command, args: held.args })))

    return cleared
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'meter' }, async ($, e) => {
    const [sub, ...rest] = e.args.trim().split(/\s+/)
    if (sub === 'waste') return { text: await openWaste($) }
    if (sub === 'ask') return { text: await ask($, e.args) }
    if (sub === 'demo') return { text: await demo($, rest[0]) }
    if (sub === 'report') return { text: await writeReport($, rest[0]) }
    // --wait answers when the backfill is done, for `claude -p`, which exits before a toast.
    if (sub === 'backfill') return { text: rest.includes('--wait') ? await backfill($, rest) : startBackfill($, rest) }
    if (sub === 'refresh') {
      await refreshMonth($)

      return { text: 'ledgers read again.' }
    }

    return { text: await openPane($) }
  })

  on('command.run', { command: 'meter-report' }, async ($, e) => ({
    text: await writeReport($, e.args.trim() === '' ? undefined : e.args.trim()),
  }))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const alerts = await read($, alertsAtom)
    const dismissed = await read($, dismissedAtom)
    const demoRow = await read($, demoAtom)
    const shown = [...alerts.filter(alert => !dismissed.includes(alert.id)), ...(demoRow === null ? [] : [demoRow])]
    if (e.props.hasSurvey || shown.length === 0) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {shown.map(alert => (
          <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
            <Text color={alert.level === 'warn' ? 'warning' : 'suggestion'} wrap="wrap">
              usage-meter: {alert.text}
            </Text>
            {alert.actions === undefined ? (
              <Button
                key={`hide-${alert.id}`}
                label="Hide"
                plain
                dimColor
                onPress={() => (isDemo(alert) ? demoPress($, 'hide') : update($, dismissedAtom, ids => [...ids, alert.id]))}
              />
            ) : (
              alert.actions.map(action => (
                <Button
                  key={`${action}-${alert.id}`}
                  label={ACTION_LABELS[action]}
                  plain
                  dimColor
                  onPress={() =>
                    isDemo(alert)
                      ? demoPress($, action)
                      : action === 'hide'
                        ? update($, dismissedAtom, ids => [...ids, alert.id])
                        : action === 'hand-off'
                          ? $.command.run({ command: 'handoff', args: '' }).catch(err => log($, `hand off: ${String(err)}`))
                          : holdOwn($, action === 'keep-warm' ? 'warm' : action === 'let-go' ? 'let-go' : null)
                  }
                />
              ))
            )}
          </Box>
        ))}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const sections = await currentSections($)

    return (
      <Box flexDirection="column" gap={1}>
        {sections.map(section => (
          <Box key={`section-${section.heading}`} flexDirection="column">
            <Text weight="bold">{section.heading}</Text>
            {section.rows.map(row =>
              typeof row === 'string' ? (
                <Text wrap="wrap">{row}</Text>
              ) : (
                <Box key={`row-${row.sessionId}`} flexDirection="row" gap={1}>
                  <Text wrap="wrap">{row.text}</Text>
                  {row.hold !== null ? (
                    <Button key={`release-${row.sessionId}`} label="Release" plain dimColor onPress={() => holdAny($, row.sessionId, null)} />
                  ) : row.canPing ? (
                    [
                      <Button key={`warm-${row.sessionId}`} label="Keep warm" plain dimColor onPress={() => holdAny($, row.sessionId, 'warm')} />,
                      <Button key={`go-${row.sessionId}`} label="Let go" plain dimColor onPress={() => holdAny($, row.sessionId, 'let-go')} />,
                    ]
                  ) : null}
                </Box>
              ),
            )}
          </Box>
        ))}
        <Box flexDirection="row" gap={2}>
          <Button key="refresh" label="Refresh" onPress={() => refreshMonth($).catch(err => log($, `month: ${String(err)}`))} />
          <Button
            key="report"
            label="Write report"
            onPress={() =>
              writeReport($, undefined).then(
                text => $.ui.toast(text, { timeoutMs: 10_000 }),
                err => $.ui.toast(`Report failed: ${String(err)}`),
              )
            }
          />
          <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: WASTE_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const now = await $.clock.now()
    const sections = wasteSections({ ledger: await read($, ledgerAtom), view: await read($, wasteViewAtom), monthKey: monthKey(now, tzOffset), now })

    return (
      <Box flexDirection="column" gap={1}>
        {sections.map(section => (
          <Box key={`waste-${section.heading}`} flexDirection="column">
            <Text weight="bold">{section.heading}</Text>
            {section.rows.map(row => (
              <Text wrap="wrap">{typeof row === 'string' ? row : row.text}</Text>
            ))}
          </Box>
        ))}
        <Box flexDirection="row" gap={2}>
          <Button key="refresh" label="Refresh" onPress={() => refreshMonth($).catch(err => log($, `month: ${String(err)}`))} />
          <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: WASTE_PANE })} />
        </Box>
      </Box>
    )
  })
}

const holdAny = ($: Engine, sessionId: string, hold: Hold['hold']): Promise<void> =>
  setHold($, sessionId, hold).catch(err => log($, `hold: ${String(err)}`))

const holdOwn = async ($: Engine, hold: Hold['hold']): Promise<void> => {
  const own = await read($, ledgerAtom)
  if (own !== null) await holdAny($, own.sessionId, hold)
}

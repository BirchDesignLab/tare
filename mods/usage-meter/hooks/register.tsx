import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register, TurnStepInput, TurnUsage } from 'claude-code'

import type { AgentKind, Alert, Ledger } from '../types'
import type { Section } from './format'
import { clockTime, count, dur, mainContext, monthName, paneRows, paneSections, rateLabel, statusText, tok, ttlMs, usd } from './format'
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

const VERSION = '1.1.0'
const PANE = 'usage-meter'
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
}

const configOf = (options: PluginOptions): Config => {
  const num = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback
  const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const ttl = str(options.cacheTtl)

  return {
    budget: num(options.monthlyBudgetUsd, 0),
    handoverTokens: num(options.handoverTokens, 150_000),
    alertPercent: num(options.alertPercent, 80),
    cacheTtl: ttl === '5m' || ttl === '1h' ? ttl : 'auto',
    cacheAlertTokens: num(options.cacheAlertTokens, 100_000),
    priceOverrides: str(options.priceOverrides),
    ledgerDir: str(options.ledgerDir),
    reportDir: str(options.reportDir),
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

const slash = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '')
const callsPath = (path: string): string => path.replace(/\.json$/, '.calls.json')
const ttl = (): CacheTtl | undefined => (cfg.cacheTtl === 'auto' ? (settingsTtl ?? learnedTtl) : cfg.cacheTtl)
// Subagents, workflow agents, forks and teammates write the 5m cache unless the settings say otherwise.
const agentTtl = (): CacheTtl => settingsAgentTtl ?? '5m'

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
  if (found !== null) await loadRows($, found)
  const { endedAt: _endedAt, endReason: _endReason, ...kept } = found ?? fresh
  // A resumed session runs in a new process, whose engine counts its cost from 0 again.
  const resumed =
    found?.engine.costUsd === undefined ? kept : { ...kept, engine: { ...kept.engine, costBase: found.engine.costUsd } }
  const l = await update($, ledgerAtom, () => resumed)
  await update($, dismissedAtom, () => [])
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
  await update($, monthAtom, () => buildMonthView(month, others, now))
}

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
      ...(t === undefined || l.last.mainAt === undefined ? {} : { cacheLeftMs: l.last.mainAt + ttlMs(t) - now }),
    }),
  )
}

const alertsFor = async ($: Engine, l: Ledger, now: number): Promise<Alert[]> => {
  const alerts: Alert[] = []
  const ctx = mainContext(l) ?? 0
  if (ctx >= cfg.handoverTokens) {
    alerts.push({
      id: 'handover',
      level: 'warn',
      text: `Context ${tok(ctx)} is past the ${tok(cfg.handoverTokens)} handover line: hand off or /compact before it grows.`,
    })
  }
  const t = ttl()
  if (t !== undefined && !isWorking && l.last.mainAt !== undefined && ctx >= cfg.cacheAlertTokens) {
    const left = l.last.mainAt + ttlMs(t) - now
    const warnWithin = t === '1h' ? 10 * MINUTE : 90_000
    if (left > 0 && left <= warnWithin) {
      const extra = rebuildCost(prices, l.last.mainModel ?? '', ctx, t)
      alerts.push({
        id: 'cache',
        level: 'info',
        text: `Cache expires in ${dur(left)} on ${tok(ctx)}: a call after that writes it again, about ${usd(extra)} extra.`,
      })
    }
  }
  for (const r of l.engine.rateLimits) {
    if (r.percentUsed >= cfg.alertPercent) {
      alerts.push({
        id: `rate-${r.kind}`,
        level: 'warn',
        text: `${rateLabel(r.kind)} limit at ${Math.round(r.percentUsed)}%${r.resetsAt === undefined ? '' : `, resets ${clockTime(r.resetsAt, now, tzOffset)}`}.`,
      })
    }
  }
  const month = await read($, monthAtom)
  const thisMonth = monthKey(now, tzOffset)
  if (cfg.budget > 0 && month !== null && month.month === thisMonth) {
    const spent = month.cost + monthCost(l, thisMonth)
    const projected = pace(spent, thisMonth, now, tzOffset)
    if (projected > cfg.budget) {
      alerts.push({
        id: 'pace',
        level: 'warn',
        text: `${monthName(thisMonth)} is on pace for ${usd(projected)} against a ${usd(cfg.budget)} budget (${usd(spent)} so far).`,
      })
    }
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
  await showStatus($, now)
  await evaluateAlerts($, now)
  if ((await $.ui.panes()).some(pane => pane.id === PANE && pane.isShown)) $.ui.invalidate('ui.render')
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

const recordStep = async ($: Engine, e: TurnStepInput, usage: TurnUsage): Promise<void> => {
  const held = await read($, ledgerAtom)
  if (held === null) return
  const now = await $.clock.now()
  const kind: AgentKind = e.agentId === undefined ? 'main' : (held.agents[e.agentId]?.kind ?? 'other')
  const model = usage.model === '' ? e.model : usage.model
  const effort = e.effort === undefined ? undefined : String(e.effort)
  if (kind === 'main') await learnTtl($, held, model, usage, now)
  const cost = callCost(prices, model, usage, kind === 'main' ? ttl() : agentTtl())
  await update($, ledgerAtom, l =>
    l === null || l.sessionId !== held.sessionId
      ? l
      : applyStep(l, {
          at: now,
          day: dayKey(now, tzOffset),
          kind,
          model,
          usage,
          cost,
          ...(e.agentId === undefined ? {} : { agentId: e.agentId }),
          ...(effort === undefined ? {} : { effort }),
        }),
  )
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
  await showStatus($, now)
  if (kind === 'main') await evaluateAlerts($, now)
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
  })
}

const openPane = async ($: Engine): Promise<string> => {
  $.clock.after(0, () => guard($, 'month', () => refreshMonth($)))
  // Inline above the prompt the pane opens a third of the screen tall unless asked: ask for the whole of it.
  const opened = await $.ui.open({ id: PANE, title: 'Usage meter', rows: paneRows(await currentSections($)) })

  return opened.isPlaced ? 'pane opened.' : `pane waiting: ${opened.reason}.`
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
    argumentHint: '[refresh | report [YYYY-MM] | backfill [YYYY-MM] [--force] [--dry-run] [--wait]]',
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
      try {
        await ensureLedger($)
      } catch (err) {
        log($, `turn: ${String(err)}`)
      }
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const answered = await next(e)
    if (e.agentId === undefined) {
      isWorking = false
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
    const response = yield* next(e)
    try {
      if (response.usage !== null) await recordStep($, e, response.usage)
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

  on('command.run', { command: 'meter' }, async ($, e) => {
    const [sub, ...rest] = e.args.trim().split(/\s+/)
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
    const shown = alerts.filter(alert => !dismissed.includes(alert.id))
    if (e.props.hasSurvey || shown.length === 0) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {shown.map(alert => (
          <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
            <Text color={alert.level === 'warn' ? 'warning' : 'suggestion'} wrap="wrap">
              usage-meter: {alert.text}
            </Text>
            <Button
              key={`hide-${alert.id}`}
              label="Hide"
              plain
              dimColor
              onPress={() => update($, dismissedAtom, ids => [...ids, alert.id])}
            />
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
            {section.rows.map(row => (
              <Text wrap="wrap">{row}</Text>
            ))}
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
}

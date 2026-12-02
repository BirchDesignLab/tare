// The ledger on disk and in $.state: finding, starting, flushing and reading ledgers, hold files, the month view.

import { atom, read, update } from 'claude-code'

import { guard } from '../../shared/guard'
import { slash } from '../../shared/slash'
import { keeperOf, sumKeepers, sumWaste, wasteOf } from './cache'
import { buildMonthView, latestBySession, monthCost, monthKey, newLedger, parseLedger, prevMonth } from './ledger'
import { CALLS_FLUSH_MS, FLUSH_MS, ROW_COLUMNS, S, asTtl, callsPath, holdPath, parseHold } from './live'
import type { Engine } from './live'
import type { Hold, Ledger, State } from './state'

const dismissedAtom = atom({ plugin: 'tare', key: 'dismissed' } as const, [] as State['dismissed'])
const holdAtom = atom({ plugin: 'tare', key: 'hold' } as const, null as State['hold'])
const holdsAtom = atom({ plugin: 'tare', key: 'holds' } as const, {} as State['holds'])
const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])
const monthAtom = atom({ plugin: 'tare', key: 'month' } as const, null as State['month'])
const wasteViewAtom = atom({ plugin: 'tare', key: 'wasteView' } as const, null as State['wasteView'])

export async function readHold($: Engine, sessionId: string): Promise<Hold | null> {
  return (await $.fs.exists(holdPath(sessionId))) ? parseHold(await $.fs.read(holdPath(sessionId))) : null
}

export async function readSetting($: Engine, key: string): Promise<unknown> {
  return $.settings.read({ key }).catch(() => undefined)
}

export async function readSettingsTtl($: Engine): Promise<void> {
  S.settingsTtl = asTtl(await $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL')) ?? asTtl(await readSetting($, 'promptCacheTtl'))
  S.settingsAgentTtl = asTtl(await readSetting($, 'subagentPromptCacheTtl'))
}

export async function findLedger($: Engine, sessionId: string, now: number): Promise<Ledger | null> {
  const month = monthKey(now, S.tzOffset)
  for (const m of [month, prevMonth(month)]) {
    const path = `${S.root}/${m}/${sessionId}.json`
    if (await $.fs.exists(path)) {
      const found = parseLedger(await $.fs.read(path))
      if (found !== null) return { ...found, path }
    }
  }

  return null
}

export async function loadRows($: Engine, l: Ledger): Promise<void> {
  try {
    const held = JSON.parse(await $.fs.read(callsPath(l.path))) as { rows?: number[][]; models?: string[]; agents?: string[] }
    S.rows = held.rows ?? []
    S.models = held.models ?? []
    S.agentIds = held.agents ?? []
  } catch {
    S.rows = []
    S.models = []
    S.agentIds = []
  }
}

export async function describeRepo($: Engine, sessionId: string): Promise<void> {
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
  markDirty($)
}

/** The ledger of the session running now: a new one, a resumed one read back, or the one held across a reload. */
export async function ensureLedger($: Engine): Promise<Ledger | null> {
  const sessionId = await $.session.id()
  const held = await read($, ledgerAtom)
  if (held !== null && held.sessionId === sessionId) {
    if (S.rows.length === 0 && held.totals.calls > 0) await loadRows($, held)
    // The session has moved (the desktop app starts one in a spare folder, then moves it to the project): the folder
    // and the repository it was described with at the start are the spare's. Describe it again where it is now.
    const cwd = slash(await $.session.cwd())
    if (cwd === held.cwd) return held
    const moved = await update($, ledgerAtom, l => (l === null || l.sessionId !== sessionId ? l : { ...l, cwd }))
    markDirty($)
    $.clock.after(0, () => void guard($, S.ctx, 'repo', () => describeRepo($, sessionId)))

    return moved
  }
  const now = await $.clock.now()
  const found = await findLedger($, sessionId, now)
  const fresh = newLedger({
    sessionId,
    path: `${S.root}/${monthKey(now, S.tzOffset)}/${sessionId}.json`,
    startedAt: now,
    cwd: slash(await $.session.cwd()),
  })
  S.rows = []
  S.models = []
  S.agentIds = []
  S.prevShape = undefined
  S.pendingErrors = 0
  S.isResumed = found !== null
  if (found !== null) await loadRows($, found)
  const { endedAt: _endedAt, endReason: _endReason, ...kept } = found ?? fresh
  // A resumed session runs in a new process, whose engine counts its cost from 0 again.
  const resumed =
    found?.engine.costUsd === undefined ? kept : { ...kept, engine: { ...kept.engine, costBase: found.engine.costUsd } }
  const l = await update($, ledgerAtom, () => resumed)
  await update($, dismissedAtom, () => [])
  await update($, holdAtom, () => null)
  markDirty($)
  // A timer, not the hook's own dispatch: work that outlives a hook belongs to the clock.
  $.clock.after(0, () => void guard($, S.ctx, 'repo', () => describeRepo($, sessionId)))

  return l
}

/**
 * Marks the ledger changed and makes sure it reaches disk within FLUSH_MS. Arming the flush on a change writes as often and leaves an idle session without the wake-up.
 */
export function markDirty($: Engine): void {
  S.isDirty = true
  if (S.isFlushArmed) return
  S.isFlushArmed = true
  $.clock.after(FLUSH_MS, () => {
    S.isFlushArmed = false
    void guard($, S.ctx, 'flush', () => flush($, false))
  })
}

export async function flush($: Engine, isFinal: boolean): Promise<void> {
  const l = await read($, ledgerAtom)
  // A session that never called a model leaves no ledger behind.
  if (l === null || (!S.isDirty && !isFinal) || l.totals.calls === 0) return
  S.isDirty = false
  try {
    await $.fs.write(l.path, JSON.stringify(l))
    const now = await $.clock.now()
    if (isFinal || now - S.lastCallsFlush >= CALLS_FLUSH_MS) {
      S.lastCallsFlush = now
      await $.fs.write(
        callsPath(l.path),
        JSON.stringify({ v: 1, sessionId: l.sessionId, startedAt: l.startedAt, columns: ROW_COLUMNS, agents: S.agentIds, models: S.models, rows: S.rows }),
      )
    }
  } catch (err) {
    markDirty($)
    throw err
  }
}

export async function loadLedgers($: Engine, months: readonly string[]): Promise<Ledger[]> {
  const found: Ledger[] = []
  for (const month of months) {
    const dir = `${S.root}/${month}`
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

export async function refreshMonth($: Engine): Promise<void> {
  const now = await $.clock.now()
  const month = monthKey(now, S.tzOffset)
  const own = await read($, ledgerAtom)
  const others = latestBySession(await loadLedgers($, [month, prevMonth(month)])).filter(l => l.sessionId !== own?.sessionId)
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

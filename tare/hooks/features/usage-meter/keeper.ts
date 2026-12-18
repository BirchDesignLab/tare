// The cache keeper: its plan each tick, the ping (a fork over the session's own transcript), holds (Keep warm, Let
// go) for this or any live session, and the TTL learned from a pause.

import { atom, read, update } from 'claude-code'
import type { ModelUsage, TurnUsage } from 'claude-code'

import { emit } from '../../shared/feedback'
import { guard, log } from '../../shared/guard'
import { HELD_CAP, STOPPED, isUsualHour, keeperOf, leadOf, missOf, planPing, ttlMsOf } from './cache'
import type { HoldStop, Plan, Shape } from './cache'
import { dur, mainContext, nextCallCost, tok, usd } from './format'
import { evaluateAlerts } from './band'
import { markDirty } from './disk'
import { applyStep, dayKey } from './ledger'
import { HEARTBEAT_MS, MAX_ROWS, MINUTE, PING_PROMPT, S, holdPath, indexIn, localHour, ttl } from './live'
import type { Engine } from './live'
import { callCost, contextOf } from './pricing'
import type { CacheTtl } from './pricing'
import type { Hold, Keeper, Ledger, State } from './state'

const holdAtom = atom({ plugin: 'tare', key: 'hold' } as const, null as State['hold'])
const holdsAtom = atom({ plugin: 'tare', key: 'holds' } as const, {} as State['holds'])
const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])

/** When the main thread's cache was last written or read: its last call, or a ping since. */
export const cacheAtOf = (l: Ledger): number | undefined => keeperOf(l).cacheAt ?? l.last.mainAt

/**
 * Why the Keep warm in force stopped, from the ping it last sent (#77), or undefined while it has not. A press is a new hold:
 * a failed or missed ping before it no longer counts. A host with nothing to fork stays stopped until a real call (retrying
 * is pointless before then). A real call since the ping ends any stop.
 */
export function holdStopOf(l: Ledger, hold: Hold | null): HoldStop | undefined {
  const p = keeperOf(l).lastPing
  if (hold?.hold !== 'warm' || p === undefined || p.isHeld !== true || p.at <= (l.last.mainAt ?? 0)) return undefined
  if (p.result === 'nothing-to-fork') return 'nothing-to-fork'
  if (p.at < hold.at) return undefined

  return p.result === 'failed' || p.result === 'missed' ? p.result : undefined
}

/** Whether this session's cache is held: a Keep warm in force, or a ping the keeper has planned. */
export async function isKeptNow($: Engine, l: Ledger): Promise<boolean> {
  return keeperOf(l).nextAt !== undefined || (await read($, holdAtom))?.hold === 'warm'
}

export const workNow = (now: number): { agents: number; shells: number } => {
  // Nothing that ran this long is still waited on: a lost end is forgotten after 3 hours.
  for (const [id, at] of S.runningAgents) if (now - at > 3 * 60 * MINUTE) S.runningAgents.delete(id)
  S.shells = S.shells.filter(at => now - at < 3 * 60 * MINUTE)

  return { agents: S.runningAgents.size, shells: S.shells.length }
}

const hhmm = (ms: number): string => new Date(ms - S.tzOffset * MINUTE).toISOString().slice(11, 16)

/** What a Keep warm press will do, from the keeper's plan: `Keeping warm: pinging now (~$0.09).`, `... a ping at 13:47 (~$0.09), up to 12.`, or why it cannot. */
export const holdSays = (plan: Plan, price: number | undefined, now: number): string => {
  if (!plan.willPing || plan.reason !== 'kept warm') return `Can't keep warm: ${plan.reason}`
  const cost = price === undefined ? '' : ` (~${usd(price)})`
  if (plan.ping || plan.at === undefined || plan.at <= now) return `Keeping warm: pinging now${cost}.`

  return `Keeping warm: a ping at ${hhmm(plan.at)}${cost}, up to ${HELD_CAP}.`
}

/** Keep warm, Let go, or neither, for any live session: its own keeper reads the file on its next tick. Keep warm says what happens next. */
export async function setHold($: Engine, sessionId: string, hold: Hold['hold']): Promise<void> {
  const now = await $.clock.now()
  const value: Hold = { hold, at: now }
  await $.fs.write(holdPath(sessionId), JSON.stringify(value))
  const own = await read($, ledgerAtom)
  if (own?.sessionId === sessionId) {
    await update($, holdAtom, () => value)
    const plan = await keeperTick($, now)
    await evaluateAlerts($, now)
    if (hold === 'warm' && plan !== undefined) {
      const ctx = mainContext(own) ?? 0
      const t = ttl()
      const price = t === undefined ? undefined : nextCallCost(S.prices, own.last.mainModel ?? '', ctx, t).warm
      const said = holdSays(plan, price, now)
      log($, S.ctx, `keep warm: ${said} (plan: ${plan.reason})`)
      $.ui.toast(said, { timeoutMs: 8000 })
    }
  } else {
    if (hold === 'warm') $.ui.toast("Keep warm sent: that session's keeper picks it up on its next tick.", { timeoutMs: 8000 })
    await update($, holdsAtom, holds => {
      const { [sessionId]: _old, ...rest } = holds

      return hold === null ? rest : { ...rest, [sessionId]: value }
    })
  }
}

export async function holdAny($: Engine, sessionId: string, hold: Hold['hold']): Promise<void> {
  return setHold($, sessionId, hold).catch(err => log($, S.ctx, `hold: ${String(err)}`))
}

export async function holdOwn($: Engine, hold: Hold['hold']): Promise<void> {
  const own = await read($, ledgerAtom)
  if (own !== null) await holdAny($, own.sessionId, hold)
}

export async function updateKeeper($: Engine, sessionId: string, fn: (k: Keeper) => Keeper): Promise<void> {
  await update($, ledgerAtom, l => (l === null || l.sessionId !== sessionId ? l : { ...l, keeper: fn(keeperOf(l)) }))
  markDirty($)
}

/** The keeper's plan for this moment: written to the ledger for the band and the switchboard, and the ping when it is due. */
export async function keeperTick($: Engine, now: number): Promise<Plan | undefined> {
  const l = await read($, ledgerAtom)
  if (l === null || l.last.mainAt === undefined) return undefined
  const k = keeperOf(l)
  const day = dayKey(now, S.tzOffset)
  const hours = ((await $.store.get('hours')) as number[] | undefined) ?? []
  const hold = await read($, holdAtom)
  const plan: Plan = planPing({
    now,
    policy: S.cfg.keeper,
    ttl: ttl(),
    cacheAt: cacheAtOf(l),
    ctx: mainContext(l) ?? 0,
    floor: S.cfg.cacheAlertTokens,
    isWorking: S.isWorking || S.isPinging,
    work: workNow(now),
    hold: hold?.hold ?? null,
    gapPings: k.gapPings,
    // Counted for the hold in force: a Keep warm pressed again is a new hold with its own pings.
    holdPings: hold !== null && k.holdAt === hold.at ? (k.holdPings ?? 0) : 0,
    ...(holdStopOf(l, hold) === undefined ? {} : { holdStop: holdStopOf(l, hold) as HoldStop }),
    dayPings: k.day === day ? k.dayPings : 0,
    maxGapPings: S.cfg.keeperGapPings,
    isUsualHour: isUsualHour(hours, localHour(now)),
    ...(S.typedAt === undefined ? {} : { typedAgoMs: now - S.typedAt }),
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
  const cacheAt = cacheAtOf(l)
  const t2 = ttl()
  // A Keep warm whose ping is due while a turn runs sends nothing: say so, once, where the owner can find it.
  if (
    hold?.hold === 'warm' &&
    plan.reason === 'a turn is running' &&
    cacheAt !== undefined &&
    t2 !== undefined &&
    now >= cacheAt + ttlMsOf(t2) - leadOf(t2) &&
    !(k.lastPing?.result === 'skipped' && k.lastPing.at >= hold.at)
  ) {
    await skipped($, l.sessionId, now)
  }
  if (plan.ping && !S.isPinging) $.clock.after(0, () => void guard($, S.ctx, 'ping', () => ping($, l.sessionId, plan.reason)))

  return plan
}

const SKIPPED = 'a turn is running'

/** A Keep warm that did not hold, as a feedback signal (docs/feedback-format.md: keeper:<result>). */
async function keeperSignal($: Engine, result: 'nothing-to-fork' | 'missed' | 'busy' | 'error'): Promise<void> {
  const t = ttl()
  await emit($, S.ctx, { signature: `keeper:${result}`, ...(t === undefined ? {} : { detail: { ttlMin: t === '1h' ? 60 : 5 } }) })
}

async function skipped($: Engine, sessionId: string, now: number): Promise<void> {
  await updateKeeper($, sessionId, k => ({ ...k, lastPing: { at: now, result: 'skipped', detail: SKIPPED, isHeld: true } }))
  log($, S.ctx, `ping due (kept warm): skipped, ${SKIPPED}`)
  $.ui.toast(`Couldn't keep warm: ${SKIPPED}. It pings when the turn ends.`, { timeoutMs: 8000 })
  await keeperSignal($, 'busy')
}

/** The ping's outcome, kept on the keeper; a Keep warm's is also said in a toast, and any ping's failure is. */
async function outcome($: Engine, sessionId: string, isHeld: boolean, at: number, result: NonNullable<Keeper['lastPing']>['result'], detail?: string, cost?: number): Promise<void> {
  await updateKeeper($, sessionId, k => ({ ...k, lastPing: { at, result, isHeld, ...(detail === undefined ? {} : { detail }) } }))
  const failed =
    result === 'nothing-to-fork'
      ? 'nothing to fork (an app restart or resume leaves no snapshot). Send a message to warm it.'
      : result === 'failed'
        ? `${detail ?? 'error'}.`
        : undefined
  if (result === 'held' && isHeld) $.ui.toast(`Kept warm (${usd(cost ?? 0)}).`, { timeoutMs: 8000 })
  else if (result === 'missed' && isHeld) $.ui.toast('Ping missed the cache.', { timeoutMs: 8000 })
  else if (failed !== undefined) $.ui.toast(`${isHeld ? "Couldn't keep warm" : "The keeper's ping failed"}: ${failed}`, { timeoutMs: 8000 })
  if (isHeld && (result === 'nothing-to-fork' || result === 'missed' || result === 'failed')) await keeperSignal($, result === 'failed' ? 'error' : result)
  // A Keep warm that stopped shows its stop and the way out in the band now, not at the next tick.
  if (isHeld) await evaluateAlerts($, await $.clock.now())
}

/** One fork over the session's own transcript: the cache serves it, and the read restarts the cache's TTL clock. */
export async function ping($: Engine, sessionId: string, reason: string): Promise<void> {
  const isHeld = reason === 'kept warm'
  if (S.isPinging || S.isWorking) {
    // Due, and not sent: a Keep warm says so (the owner pressed it and waits); the auto policy tries again next tick.
    if (isHeld) await skipped($, sessionId, await $.clock.now())

    return
  }
  S.isPinging = true
  try {
    const held = await read($, ledgerAtom)
    if (held === null || held.sessionId !== sessionId) return
    const model = held.last.mainModel ?? ''
    let r
    try {
      r = await $.model.fork({ prompt: PING_PROMPT })
    } catch (err) {
      // A fork that fails (an API error, an overload) would be sent again every tick until the cache went cold.
      await updateKeeper($, sessionId, k => ({ ...k, gapPings: STOPPED, reason: 'the ping failed' }))
      log($, S.ctx, `ping failed: ${String(err)}`)
      await outcome($, sessionId, isHeld, await $.clock.now(), 'failed', err instanceof Error ? err.message : String(err))

      return
    }
    const now = await $.clock.now()
    const day = dayKey(now, S.tzOffset)
    if (!r.isAnswered && r.reason === 'nothing-to-fork') {
      // A host that keeps no snapshot (a desktop session after an app restart, a resume) has nothing to ping with.
      await updateKeeper($, sessionId, k => ({ ...k, gapPings: STOPPED, reason: 'nothing to fork' }))
      log($, S.ctx, 'ping: nothing to fork')
      await outcome($, sessionId, isHeld, now, 'nothing-to-fork')

      return
    }
    const usage: ModelUsage = r.usage
    const ctx = usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens
    // A fork writes its own tail at the 5m rate.
    const cost = callCost(S.prices, model, usage, '5m')
    const isRefreshed = r.isAnswered && usage.cache_read_input_tokens >= 0.5 * ctx
    await update($, ledgerAtom, l =>
      l === null || l.sessionId !== sessionId
        ? l
        : applyStep(l, { at: now, day, kind: 'keeper', model, usage, cost }),
    )
    if (S.rows.length < MAX_ROWS) {
      S.rows.push([
        Math.round((now - held.startedAt) / 1000),
        indexIn(S.agentIds, 'keeper'),
        indexIn(S.models, model),
        usage.input_tokens,
        usage.cache_creation_input_tokens,
        usage.cache_read_input_tokens,
        usage.output_tokens,
        Math.round(cost * 1e6),
      ])
    }
    const hold = reason === 'kept warm' ? await read($, holdAtom) : null
    await updateKeeper($, sessionId, k => ({
      ...k,
      pings: k.pings + 1,
      pingCost: k.pingCost + cost,
      ...(hold === null ? {} : { holdAt: hold.at, holdPings: (k.holdAt === hold.at ? (k.holdPings ?? 0) : 0) + 1 }),
      // A ping that found no cache wrote it again: no more this gap.
      gapPings: isRefreshed ? k.gapPings + 1 : STOPPED,
      dayPings: (k.day === day ? k.dayPings : 0) + 1,
      day,
      lastPingAt: now,
      ...(isRefreshed ? { cacheAt: now } : { reason: 'the ping missed the cache' }),
    }))
    await outcome($, sessionId, isHeld, now, isRefreshed ? 'held' : 'missed', undefined, cost)
    log($, S.ctx, `ping (${reason}): ${isRefreshed ? 'cache held' : 'missed the cache'}, read ${tok(usage.cache_read_input_tokens)}, ${usd(cost)}`)
  } finally {
    S.isPinging = false
  }
}

// Learns the main thread's cache TTL from a pause: a cache read after more than 5 minutes means 1h. A rewrite means
// 5m only where the ledger names no other cause (the same model, effort, tools, system prompt and compactions as the
// request before), and only once two such pauses agree in this process: one could be an eviction or a change the
// hashes miss, and the learned value is read by every later session.
export async function learnTtl($: Engine, held: Ledger, model: string, effort: string | undefined, usage: TurnUsage, now: number): Promise<void> {
  if (S.cfg.cacheTtl !== 'auto' || S.settingsTtl !== undefined || held.last.mainAt === undefined || held.last.mainModel !== model) return
  const gap = now - held.last.mainAt
  const ctx = contextOf(usage)
  if (gap < 5.5 * MINUTE || gap > 55 * MINUTE || ctx < 20_000) return
  let seen: CacheTtl | undefined
  if (usage.cache_read_input_tokens > 0.5 * ctx) {
    seen = '1h'
    S.fiveMinuteSigns = 0
  } else if (usage.cache_creation_input_tokens > 0.5 * ctx) {
    const shape: Shape = { model, compactions: S.compactions, ...(effort === undefined ? {} : { effort }), ...S.composed }
    const cause = missOf({ usage, now, ttl: undefined, cacheAt: held.last.mainAt, prev: S.prevShape, shape, isResumed: false })
    if (cause === 'unknown') S.fiveMinuteSigns += 1
    if (S.fiveMinuteSigns >= 2) seen = '5m'
  }
  if (seen === undefined || seen === S.learnedTtl) return
  S.learnedTtl = seen
  await $.store.set('learnedTtl', { ttl: seen, at: now, gapMs: gap })
  log($, S.ctx, `learned cache TTL ${seen} from a ${dur(gap)} gap`)
}

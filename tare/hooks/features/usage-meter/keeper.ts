// The cache keeper: its plan each tick, the ping (a fork over the session's own transcript), holds (Keep warm, Let
// go) for this or any live session, and the TTL learned from a pause.

import { atom, read, update } from 'claude-code'
import type { ModelUsage, TurnUsage } from 'claude-code'

import { guard, log } from '../../shared/guard'
import { STOPPED, isUsualHour, keeperOf, missOf, planPing } from './cache'
import type { Plan, Shape } from './cache'
import { dur, mainContext, tok, usd } from './format'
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

export const workNow = (now: number): { agents: number; shells: number } => {
  // Nothing that ran this long is still waited on: a lost end is forgotten after 3 hours.
  for (const [id, at] of S.runningAgents) if (now - at > 3 * 60 * MINUTE) S.runningAgents.delete(id)
  S.shells = S.shells.filter(at => now - at < 3 * 60 * MINUTE)

  return { agents: S.runningAgents.size, shells: S.shells.length }
}

/** Keep warm, Let go, or neither, for any live session: its own keeper reads the file on its next tick. */
export async function setHold($: Engine, sessionId: string, hold: Hold['hold']): Promise<void> {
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
export async function keeperTick($: Engine, now: number): Promise<void> {
  const l = await read($, ledgerAtom)
  if (l === null || l.last.mainAt === undefined) return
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
  if (plan.ping && !S.isPinging) $.clock.after(0, () => void guard($, S.ctx, 'ping', () => ping($, l.sessionId, plan.reason)))
}

/** One fork over the session's own transcript: the cache serves it, and the read restarts the cache's TTL clock. */
export async function ping($: Engine, sessionId: string, reason: string): Promise<void> {
  if (S.isPinging || S.isWorking) return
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

      return
    }
    const now = await $.clock.now()
    const day = dayKey(now, S.tzOffset)
    if (!r.isAnswered && r.reason === 'nothing-to-fork') {
      // A host that keeps no snapshot (a desktop session after an app restart, a resume) has nothing to ping with.
      await updateKeeper($, sessionId, k => ({ ...k, gapPings: STOPPED, reason: 'nothing to fork' }))
      log($, S.ctx, 'ping: nothing to fork')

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

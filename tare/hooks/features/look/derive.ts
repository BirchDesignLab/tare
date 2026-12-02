// The state the themes draw from, derived from what usage-meter already publishes in `$.state` (its `ledger`):
//   context   ledger.engine.ctxTokens, else ledger.last.mainCtx        (the same figure usage-meter's band and status use)
//   cache     ledger.keeper.cacheAt, else ledger.last.mainAt, with ledger.keeper.ttl ('5m' | '1h', as the meter knows it)
// With usage-meter off, or before its first call, the ledger is null and the state is calm: nothing used, cache warm.
// Pure functions: the feature's index reads the atom and the clock and passes them in.

import type { Ledger } from '../usage-meter/state'
import { MINUTE, coolingMs, ttlMs, warmthOf } from '../../shared/scale'
import { EMPTY_STATE, LINE, STEP } from './types'
import type { LookState, Mode } from './types'

/** The parts of usage-meter's ledger this feature reads. */
export type LedgerView = Pick<Ledger, 'engine' | 'last'> & { keeper?: Pick<NonNullable<Ledger['keeper']>, 'cacheAt' | 'ttl'> }

/** The look's state at `now`. `mode` is carried over from the last one. */
export const deriveState = (ledger: LedgerView | null | undefined, now: number, mode: Mode = EMPTY_STATE.mode): LookState => {
  if (ledger === null || ledger === undefined) return { ...EMPTY_STATE, mode }
  const ctx = ledger.engine.ctxTokens ?? ledger.last.mainCtx ?? 0
  const cacheAt = ledger.keeper?.cacheAt ?? ledger.last.mainAt
  const ttl = ledger.keeper?.ttl
  const recent = (ledger.last.mainCtxs ?? []).slice(-9)
  const base = { ctx, line: LINE, over: ctx > LINE, mode, ...(recent.length === 0 ? {} : { calls: recent }) } as const
  // The meter has not learned the TTL, or there has been no call: nothing to cool.
  if (cacheAt === undefined || ttl === undefined) return { ...base, warmth: 'warm', minutesToCold: null, coldAt: null }
  const coldAt = cacheAt + ttlMs(ttl)
  const left = coldAt - now
  // The cooling window follows the TTL (shared/scale.ts): the last 10 minutes of a 1h cache, the last 2 of a 5m one.
  const warmth = warmthOf(left, ttl)

  return { ...base, coolingMs: coolingMs(ttl), warmth, minutesToCold: left <= 0 ? 0 : Math.ceil(left / MINUTE), coldAt }
}

/**
 * Two states with the same key draw the same: the published state changes only when this does. A 5k step of context,
 * the warmth, the line; while cooling also the minute the cache goes cold (a call moves it).
 */
export const stepKey = (s: LookState): string =>
  [Math.floor(s.ctx / STEP), (s.calls ?? []).map(c => Math.floor(c / STEP)).join(','), s.warmth, s.over, s.warmth === 'cooling' && s.coldAt !== null ? Math.floor(s.coldAt / MINUTE) : '', s.mode].join('|')

/** What `$.theme.set` depends on: sound follows the cache (warm, cooling, cold), and the line has its own colors. */
export const setKey = (s: LookState): string => `${s.warmth}|${s.over ? 'over' : 'under'}|${s.mode}`

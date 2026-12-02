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
 * the warmth, the line; while cooling also the minute the cache goes cold (a call moves it) and the whole minutes
 * left, so a scene that grows with the cooling (Meniscus's frost) steps each minute: at most 10 redraws an hour.
 */
export const stepKey = (s: LookState): string =>
  [
    Math.floor(s.ctx / STEP),
    (s.calls ?? []).map(c => Math.floor(c / STEP)).join(','),
    s.warmth,
    s.over,
    s.warmth === 'cooling' && s.coldAt !== null ? `${Math.floor(s.coldAt / MINUTE)}/${s.minutesToCold ?? ''}` : '',
    s.mode,
  ].join('|')

/**
 * The state with `minutesToCold` counted from `coldAt` and the clock now. The published state is only as new as its
 * last step (a warm one, up to an hour old), and a scene asked again for a resize or a remount would restart its
 * live motion from that. Pure; a state with no cold time (unknown, or a forced demo) and a cold one pass through.
 */
export const freshen = (s: LookState, now: number): LookState => {
  if (s.coldAt === null || s.warmth === 'cold') return s
  const minutes = Math.max(0, Math.ceil((s.coldAt - now) / MINUTE))

  return minutes === s.minutesToCold ? s : { ...s, minutesToCold: minutes }
}

/** What `$.theme.set` depends on: sound follows the cache (warm, cooling, cold). The line changes no theme's args. */
export const setKey = (s: LookState): string => `${s.warmth}|${s.mode}`

/** The states `/tare theme demo` forces. */
export const DEMO_WORDS = ['warm', 'cooling', 'cold', 'over'] as const
export type DemoWord = (typeof DEMO_WORDS)[number]
export const isDemoWord = (value: string): value is DemoWord => (DEMO_WORDS as readonly string[]).includes(value)

/**
 * A forced state for a look-see: a made-up context and cache of a 1h TTL, with no cold time, so it holds still and no
 * clock moves it (`freshen` leaves it alone). `over` is the line crossed at 332k with the cache warm.
 */
export const demoState = (word: DemoWord, mode: Mode = EMPTY_STATE.mode): LookState => {
  const base = { ...EMPTY_STATE, mode, coldAt: null, coolingMs: coolingMs('1h') } as const
  const calls = (end: number): number[] => [-4, -3, -2, -1, 0].map(i => end + i * 9_000)
  switch (word) {
    case 'cooling':
      return { ...base, ctx: 250_000, calls: calls(250_000), warmth: 'cooling', minutesToCold: 2 }
    case 'cold':
      return { ...base, ctx: 120_000, calls: calls(120_000), warmth: 'cold', minutesToCold: 0 }
    case 'over':
      return { ...base, ctx: 332_000, over: true, calls: calls(332_000), warmth: 'warm', minutesToCold: 38 }
    default:
      return { ...base, ctx: 214_000, calls: calls(214_000), warmth: 'warm', minutesToCold: 38 }
  }
}

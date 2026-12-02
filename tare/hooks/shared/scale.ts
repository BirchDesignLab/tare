// The shared scale and the cache's cooling window: one place, so the band, the status line, BesidePrompt and the look's
// state read the same figures. Pure; nothing here takes `$`.

export const MINUTE = 60_000

/** The shared scale: 0 to 400k tokens, the 300k line at 75%, an overflow mark beyond it. */
export const SCALE = 400_000
export const LINE = 300_000

export type Ttl = '5m' | '1h'

/** How long a cache written now stays warm. */
export const ttlMs = (ttl: Ttl): number => (ttl === '1h' ? 60 : 5) * MINUTE

/**
 * The cache is `cooling` for the last 10 minutes of a 1h TTL and the last 2 minutes of a 5m one, so a 5m cache can be
 * warm. The band's cooling row, BesidePrompt's switch to the cold price and the look's `warmth` all use this one.
 */
export const coolingMs = (ttl: Ttl): number => (ttl === '1h' ? 10 : 2) * MINUTE

export type Warmth = 'warm' | 'cooling' | 'cold'

/** Where a cache with `left` ms to cold stands on a TTL. */
export const warmthOf = (left: number, ttl: Ttl): Warmth => (left <= 0 ? 'cold' : left <= coolingMs(ttl) ? 'cooling' : 'warm')

/** Where a context figure sits on the shared scale, 0 to 1 and then clamped: the line is 0.75. */
export const fractionOf = (ctx: number): number => Math.min(Math.max(ctx / SCALE, 0), 1)

/**
 * The mean growth per call over the last calls' contexts: a compaction's drop is left out of the mean. Undefined
 * with fewer than two growths to average, or none that grew.
 */
export const growthPerCall = (ctxs: readonly number[]): number | undefined => {
  const growth: number[] = []
  for (let i = 1; i < ctxs.length; i++) {
    const step = (ctxs[i] ?? 0) - (ctxs[i - 1] ?? 0)
    if (step >= 0) growth.push(step)
  }
  if (growth.length < 2) return undefined
  const mean = growth.reduce((sum, n) => sum + n, 0) / growth.length

  return mean > 0 ? mean : undefined
}

/** Calls until the line at this growth, rounded; undefined past the line or with no growth to go on. */
export const callsToLine = (ctx: number, growth: number | undefined): number | undefined =>
  growth === undefined || growth <= 0 || ctx >= LINE ? undefined : Math.max(1, Math.round((LINE - ctx) / growth))

// The words a theme's drawing carries for a reader who cannot see it (the Svg `alt`): the number is never only a picture.

import { LINE } from './types'
import type { LookState } from './types'

/** `214k`, `300k`, `1.1M`. */
export const kilo = (tokens: number): string =>
  tokens >= 999_500 ? `${(tokens / 1e6).toFixed(1)}M` : tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(Math.round(tokens))

/** `214k of 300k, 86k to the line, cache warm (38 min to cold)`; past the line, `332k, 32k past the 300k line`. */
export const altText = (s: LookState): string => {
  const level = s.over ? `${kilo(s.ctx)}, ${kilo(s.ctx - LINE)} past the ${kilo(LINE)} line` : `${kilo(s.ctx)} of ${kilo(LINE)}, ${kilo(LINE - s.ctx)} to the line`
  const cache =
    s.warmth === 'cold' ? 'cache cold' : s.minutesToCold === null ? `cache ${s.warmth}` : `cache ${s.warmth} (${s.minutesToCold} min to cold)`

  return `Context ${level}; ${cache}`
}

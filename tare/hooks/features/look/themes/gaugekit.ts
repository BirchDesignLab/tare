// What the three looks' resting gauges share: the band's 0-400k scale in a 420 x 30 viewBox (the shared ruler's, so a
// look's gauge sits where the ruler would), and the element a gauge returns. Pure. A look draws its own gauge in its
// folder (`gauge.ts`); the contract is `LookTheme.gauge` (../types.ts) and ../README.md.

import type { RenderElement } from 'claude-code'

import { gaugeAlt } from '../../../shared/gauge'
import { paletteCss } from '../../../shared/modecss'
import type { PalettePair } from '../../../shared/modecss'
import { LINE, SCALE } from '../types'

/** The viewBox of a wide gauge: 1 unit a thousand tokens, 6 in from the left. */
export const W = 420
export const H = 30
/** The scale's x for a number of tokens, clamped to 0-400k. */
export const X = (tokens: number): number => 6 + Math.min(Math.max(tokens, 0), SCALE) / 1000
/** The x of the 300k line. */
export const LINE_X = X(LINE)
/** One decimal, as a number. */
export const f1 = (n: number): number => Math.round(n * 10) / 10

/** The Svg source: both modes' palettes in its own style (`pair`), then the look's own `css` and `body`. */
export const gaugeSource = (pair: PalettePair, viewBox: string, css: string, body: string, defs = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" preserveAspectRatio="xMinYMid meet"><style>${paletteCss(pair)}${css}</style>${defs === '' ? '' : `<defs>${defs}</defs>`}${body}</svg>`

/** The element: one Svg, the number in its alt, a size that keeps the band one row. */
export const gaugeElement = (source: string, ctx: number, width: number, height: number): RenderElement => ({
  type: 'Svg',
  props: { source, alt: gaugeAlt(ctx), width, height },
})

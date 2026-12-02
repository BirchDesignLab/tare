// Meniscus's resting gauge (round-3/meniscus/theme.md, LOCKED: "one text line plus a hairline"): the band's words are the
// line; this is the hairline. A rail of the whole scale, the liquid along it to the context in the cache's color (green
// while warm, sage cooling, ice cold; never red or accent), a tiny curve where the liquid meets the glass, graduations
// every 100k, and the red etch at 300k. Past the line the liquid is red. `ln` marks the static line mark.

import type { RenderElement } from 'claude-code'

import type { PalettePair } from '../../../../shared/modecss'
import { LINE, SCALE } from '../../types'
import type { LookState } from '../../types'
import { H, LINE_X, W, X, f1, gaugeElement, gaugeSource } from '../gaugekit'

const RAIL = 18

export const gauge = (state: LookState, pair: PalettePair): RenderElement => {
  const tone = state.warmth
  const reach = Math.min(state.ctx, LINE)
  const parts: string[] = []
  parts.push(`<rect class="hairline f-hair" x="${X(0)}" y="${RAIL - 0.5}" width="${X(SCALE) - X(0)}" height="1"/>`)
  for (const k of [100, 200, 400]) parts.push(`<line class="s-hair" x1="${X(k * 1000)}" x2="${X(k * 1000)}" y1="${RAIL - 5}" y2="${RAIL - 1}" stroke-width="1"/>`)
  if (reach > 0) parts.push(`<rect class="f-${tone}" x="${X(0)}" y="${RAIL - 1}" width="${f1(X(reach) - X(0))}" height="2"/>`)
  if (state.over) parts.push(`<rect class="f-danger" x="${LINE_X}" y="${RAIL - 1}" width="${f1(X(state.ctx) - LINE_X)}" height="2"/>`)
  // the meniscus: a small rise of the surface where it meets the glass at the level
  if (state.ctx > 0) {
    const x = X(state.ctx)
    parts.push(`<path class="s-${state.over ? 'danger' : tone}" d="M${f1(x - 6)} ${RAIL - 1}q3 -4 6 0" fill="none" stroke-width="1"/>`)
  }
  // the etch: the one red mark, always
  parts.push(`<line class="s-danger ln" x1="${LINE_X}" x2="${LINE_X}" y1="${RAIL - 9}" y2="${RAIL + 8}" stroke-width="1.5"/>`)

  return gaugeElement(gaugeSource(pair, `0 0 ${W} ${H}`, '', parts.join('')), state.ctx, 240, 17)
}

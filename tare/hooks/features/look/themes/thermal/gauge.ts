// Thermal's resting gauge (round-3/thermal/theme.md: "Gauge bands: the scene's eight colors (dots by day)"): the scale in
// eight posterized 50k bands, filled up to the context, so the hottest band says how close the line is. By night each
// band is a flat color of the camera's ramp, by day halftone dots of growing size in ink. Under the line the ramp stops
// at amber and the dots are ink: nothing red or accent colored until the line, which is the red isotherm; the bands past
// it take the danger color (dots by day) and white-hot at the top. `ln` marks the static line mark.

import type { RenderElement } from 'claude-code'

import type { PalettePair } from '../../../../shared/modecss'
import { LINE } from '../../types'
import type { LookState } from '../../types'
import { H, LINE_X, W, X, f1, gaugeElement, gaugeSource } from '../gaugekit'

const BAND = 50_000
const COUNT = 8
const Y = 14
const HEIGHT = 9
/** Night: the camera's ramp, violet to amber under the line (the scene's red band reads amber here), red then white-hot past it. */
const NIGHT = ['#24124a', '#3a1670', '#5a1b8e', '#86208f', '#b62a74', '#ffb02e', 'DANGER', '#fff1c2']
/** Dot radii of the day halftone in a 4 unit tile, growing with the band. */
const DOT = [0.3, 0.45, 0.6, 0.8, 1, 1.2, 1.4, 1.7]

export const gauge = (state: LookState, pair: PalettePair): RenderElement => {
  const bands = Array.from({ length: COUNT }, (_, i) => i).filter(i => state.ctx > i * BAND)
  const css =
    '.nt{display:none}.dy{display:inline}@media (prefers-color-scheme: dark){.nt{display:inline}.dy{display:none}}' +
    NIGHT.map((c, i) => (c === 'DANGER' ? `.b${i}{fill:${pair.dark.danger}}` : `.b${i}{fill:${c}}`)).join('')
  const parts: string[] = []
  // the empty slots, then what is filled
  for (let i = 0; i < COUNT; i++) parts.push(`<rect class="s-hair" x="${X(i * BAND)}" y="${Y}" width="${X(BAND) - X(0)}" height="${HEIGHT}" fill="none" stroke-width=".7"/>`)
  let defs = ''
  for (const i of bands) {
    const x = X(i * BAND)
    const width = f1(X(Math.min(state.ctx, (i + 1) * BAND)) - x)
    parts.push(`<rect class="b${i} nt" x="${x}" y="${Y}" width="${width}" height="${HEIGHT}"/>`)
    parts.push(`<rect class="dy" x="${x}" y="${Y}" width="${width}" height="${HEIGHT}" fill="url(#d${i})"/>`)
    defs += `<pattern id="d${i}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="2" cy="2" r="${DOT[i]}" class="${(i + 1) * BAND > LINE ? 'f-danger' : 'f-ink'}"/></pattern>`
  }
  // the reticle at the level, then the line's isotherm
  if (state.ctx > 0) parts.push(`<line class="${state.over ? 's-danger' : 's-ink'}" x1="${f1(X(state.ctx))}" x2="${f1(X(state.ctx))}" y1="${Y - 4}" y2="${Y + HEIGHT + 4}" stroke-width="1.6"/>`)
  parts.push(`<line class="s-danger ln" x1="${LINE_X}" x2="${LINE_X}" y1="${Y - 6}" y2="${Y + HEIGHT + 6}" stroke-width="1.4"/>`)

  return gaugeElement(gaugeSource(pair, `0 0 ${W} ${H}`, css, parts.join(''), defs), state.ctx, 240, 17)
}

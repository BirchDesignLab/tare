// Balance's resting gauge (round-3/balance/theme.md): a small engraved dial, the scene's great dial in little. A 270
// degree scale from 0 to 400k with a tick every 50k, the red arc and ticks from the 300k line round to 400k, a needle at
// the context (ink; red only past the line), a pip on an inner track for each recent call (their spacing is the pace),
// and a lamp under the dial in the cache's color. The numbers are in the band's words beside it. `ln` marks the static
// line marks.

import type { RenderElement } from 'claude-code'

import type { PalettePair } from '../../../../shared/modecss'
import { LINE, SCALE, fractionOf } from '../../types'
import type { LookState } from '../../types'
import { f1, gaugeElement, gaugeSource } from '../gaugekit'

const C = 16
const R = 13.5
/** The point at a fraction of the scale, at a radius from the center: 0 is 7 o'clock, 1 is 5 o'clock, 0.5 straight up. */
const at = (fraction: number, radius: number): [number, number] => {
  const angle = ((-135 + 270 * fraction) * Math.PI) / 180

  return [f1(C + radius * Math.sin(angle)), f1(C - radius * Math.cos(angle))]
}

export const gauge = (state: LookState, pair: PalettePair): RenderElement => {
  const parts: string[] = []
  parts.push(`<circle cx="${C}" cy="${C}" r="15" class="f-card s-hair" stroke-width=".8"/>`)
  // the red arc, from the line to the end of the scale
  const [ax, ay] = at(fractionOf(LINE), R - 0.8)
  const [bx, by] = at(1, R - 0.8)
  parts.push(`<path class="s-danger ln" d="M${ax} ${ay}A${R - 0.8} ${R - 0.8} 0 0 1 ${bx} ${by}" fill="none" stroke-width="1.6"/>`)
  for (let k = 0; k <= 400; k += 50) {
    const major = k % 100 === 0
    const [x1, y1] = at(k / 400, R)
    const [x2, y2] = at(k / 400, R - (major ? 3.4 : 2))
    parts.push(`<line class="${k >= 300 ? 's-danger ln' : 's-inkMuted'}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke-width="${major ? 1 : 0.6}"/>`)
  }
  // the pace: a pip for each recent call on an inner track
  const calls = (state.calls ?? []).slice(-9)
  calls.forEach((v, i) => {
    const [x, y] = at(fractionOf(v), 6.6)
    parts.push(`<circle cx="${x}" cy="${y}" r=".7" class="${v > LINE ? 'f-danger' : 'f-inkSoft'}" opacity="${f1(0.3 + (0.7 * (i + 1)) / calls.length)}"/>`)
  })
  // the needle, then its pin
  const [nx, ny] = at(fractionOf(Math.min(state.ctx, SCALE)), R - 3.6)
  parts.push(`<line class="${state.over ? 's-danger' : 's-ink'}" x1="${C}" y1="${C}" x2="${nx}" y2="${ny}" stroke-width="1.3" stroke-linecap="round"/>`)
  parts.push(`<circle cx="${C}" cy="${C}" r="1.5" class="f-ink"/>`)
  // the lamp, in the cache's color
  parts.push(`<circle cx="${C}" cy="${C + 9.2}" r="1.3" class="f-${state.warmth}"/>`)

  return gaugeElement(gaugeSource(pair, '0 0 32 32', '', parts.join('')), state.ctx, 26, 26)
}

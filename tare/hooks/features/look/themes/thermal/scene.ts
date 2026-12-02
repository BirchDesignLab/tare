// Thermal's backdrop: a thermal camera by night, thermal paper by day. Ported from the designer's scene.svg (round-3/thermal)
// and its rewrite: the root class (`warm | cooling | cold`, plus `over4`) and the y of `#lv`, `#rt` and `#fr`.
//
// The scale is the shared one, 0 to 400k: the base (0k) at 76 percent of the height, the top (400k) at 6, so a 50k band is
// 8.75 percent and the 300k line sits at 23.5. Percent geometry, no `slice`. The scene follows the app's mode through
// `@media (prefers-color-scheme: dark)` (light is paper, dark is the camera). Pure: the state decides every number here.

import { altText } from '../../text'
import { COOLING_MS, fractionOf } from '../../types'
import type { BackdropSurface, LookState } from '../../types'

/** 0k and 400k, in percent of the height. */
export const BASE = 76
export const TOP = 6

/** The level's y in percent: the column's top edge. Past 400k it stays at the top. */
export const levelY = (ctx: number): number => BASE - (BASE - TOP) * fractionOf(ctx)

/**
 * How far the cold front has climbed from the floor, 0 to 1: nothing while warm, all of it when cold, the cooling window
 * between. The window is the state's `coolingMs` (a 1h cache cools for its last 10 minutes, a 5m one for its last 2; see
 * shared/scale.ts), read when the look feature puts it on the state. Until it does, the 1h window.
 */
export const frontFraction = (s: Pick<LookState, 'warmth' | 'minutesToCold'> & { coolingMs?: number }): number => {
  if (s.warmth === 'warm') return 0
  if (s.warmth === 'cold') return 1
  const window = (s.coolingMs ?? COOLING_MS) / 60_000
  // minutesToCold is rounded up, so the real time left is a half minute short of it on average
  return s.minutesToCold === null ? 0 : Math.min(1, Math.max(0, 1 - (s.minutesToCold - 0.5) / window))
}

const pct = (n: number): string => `${Math.round(n * 100) / 100}%`

/** The posterized bands, hot at the top: one per 50k. */
const BAND_Y = [67.25, 58.5, 49.75, 41, 32.25, 23.5, 14.75, 6]
const DOT_R = [0.45, 0.7, 0.95, 1.2, 1.5, 1.85, 2.1, 2.5]

const patterns = DOT_R.map(
  (r, i) =>
    `<pattern id="d${i}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="3" cy="3" r="${r}" fill="${i >= 6 ? '#c4321c' : '#1b1916'}"/></pattern>`,
).join('')

const bands = (cls: string): string => BAND_Y.map((y, i) => `<rect class="${cls}${i}" y="${y}%" width="100%" height="8.75%"/>`).join('')

const ticks = (xAttr: string): string => [67.25, 58.5, 49.75, 41, 32.25, 14.75, 6].map(y => `<rect${xAttr} y="${y}%" width="6" height="1"/>`).join('')

const STYLE = `.gr{fill:var(--g)}
.b0{fill:url(#d0)}.b1{fill:url(#d1)}.b2{fill:url(#d2)}.b3{fill:url(#d3)}.b4{fill:url(#d4)}.b5{fill:url(#d5)}.b6{fill:url(#d6)}.b7{fill:url(#d7)}
.cf rect{fill:var(--fz)}
.cf{opacity:var(--fo)}
.tk{fill:var(--tk);opacity:.45}
.ln{fill:var(--ln)}
.lnb{fill:var(--g)}
.rt{fill:none;stroke:var(--rt);stroke-width:1.5}
.ovf{display:none;fill:none;stroke:var(--ln);stroke-width:2}
.over4 .ovf{display:inline}
.ws{display:none}
.ph{fill:var(--rt);opacity:0;animation:feed 26s linear infinite}
.cooling .ph{animation-duration:44s}
.cold .ph{display:none}
#lv{animation:breathe 23s ease-in-out infinite}
.w{opacity:.3;animation:rise 29s linear infinite}
.w2{animation-duration:34s;animation-delay:-11s}
.w3{animation-duration:41s;animation-delay:-23s}
.cooling .w{animation-duration:58s}
.cooling .ws{opacity:.5}
.cold .ws{display:none}
@keyframes rise{0%{transform:translateY(0);opacity:0}12%{opacity:.55}70%{opacity:.35}100%{transform:translateY(-70%);opacity:0}}
@keyframes feed{0%{transform:translateY(0);opacity:0}6%{opacity:.4}92%{opacity:.4}100%{transform:translateY(-70%);opacity:0}}
@keyframes breathe{0%,100%{transform:translateY(0)}50%{transform:translateY(-2px)}}
@media (prefers-color-scheme: dark){
.th{--g:#0b0912;--ln:#fff3c4;--rt:#f3eef8;--tk:#8f86a3;--fo:1}
.b0{fill:#24124a}.b1{fill:#3a1670}.b2{fill:#5a1b8e}.b3{fill:#86208f}.b4{fill:#b62a74}.b5{fill:#e8484a}.b6{fill:#ffb02e}.b7{fill:#fff1c2}
.cooling .b0{fill:#22163e}.cooling .b1{fill:#33205a}.cooling .b2{fill:#4a2a70}.cooling .b3{fill:#66337a}.cooling .b4{fill:#85406f}.cooling .b5{fill:#a65a5e}
.cf .c0{fill:#0f1626}.cf .c1{fill:#13203a}.cf .c2{fill:#182b4c}.cf .c3{fill:#1e3a60}.cf .c4{fill:#264b74}.cf .c5{fill:#315f88}.cf .c6{fill:#5f8fb0}.cf .c7{fill:#a8cbe0}
.ws{display:inline}
.cooling .ws{opacity:.5}
.cold .ws{display:none}
.ph{display:none}
}`

const DEFS = `<linearGradient id="hg"><stop offset="0" stop-color="#fff"/><stop offset=".045" stop-color="#fff"/><stop offset=".15" stop-color="#fff" stop-opacity=".06"/><stop offset=".85" stop-color="#fff" stop-opacity=".06"/><stop offset=".955" stop-color="#fff"/><stop offset="1" stop-color="#fff"/></linearGradient>
<linearGradient id="lg"><stop offset="0" stop-color="#fff"/><stop offset=".06" stop-color="#fff"/><stop offset=".22" stop-color="#fff" stop-opacity=".3"/><stop offset=".78" stop-color="#fff" stop-opacity=".3"/><stop offset=".94" stop-color="#fff"/><stop offset="1" stop-color="#fff"/></linearGradient>
<radialGradient id="wg"><stop offset="0" stop-color="#ffe2b0" stop-opacity=".9"/><stop offset="1" stop-color="#ffe2b0" stop-opacity="0"/></radialGradient>
<mask id="hm"><rect width="100%" height="100%" fill="url(#hg)"/></mask>
<mask id="lm"><rect width="100%" height="100%" fill="url(#lg)"/></mask>`

const WISPS = `<g class="ws">
<ellipse class="w" cx="14" cy="76%" rx="9" ry="52" fill="url(#wg)"/>
<ellipse class="w w2" cx="34" cy="76%" rx="12" ry="64" fill="url(#wg)"/>
<ellipse class="w w3" cx="22" cy="76%" rx="7" ry="44" fill="url(#wg)"/>
<g transform="translate(-16 0)"><ellipse class="w w2" cx="100%" cy="76%" rx="10" ry="56" fill="url(#wg)"/></g>
<g transform="translate(-34 0)"><ellipse class="w w3" cx="100%" cy="76%" rx="12" ry="62" fill="url(#wg)"/></g>
<g transform="translate(-24 0)"><ellipse class="w" cx="100%" cy="76%" rx="7" ry="46" fill="url(#wg)"/></g>
</g>`

/**
 * The scene for a state. `warm`: full color, thermals rise (a print head by day). `cooling`: dulled, and the cold front
 * climbs from the floor over the cache's last minutes. `cold`: blue and still (a faded print by day). The front is
 * drawn at where the state puts it and, while cooling, a CSS animation carries it to the level over the time left, so
 * the scene needs no redraw each minute; motion off leaves the still frame at the drawn position.
 */
export const sceneSource = (s: LookState): string => {
  const level = levelY(s.ctx)
  const f = frontFraction(s)
  const front = s.warmth === 'warm' ? 100 : s.warmth === 'cold' ? 0 : BASE - f * (BASE - level)
  const cls = `th ${s.warmth}${s.ctx > 400_000 ? ' over4' : ''}`
  const left = s.warmth === 'cooling' && s.minutesToCold !== null ? Math.max(1, Math.round((s.minutesToCold - 0.5) * 60)) : 0
  const frontMotion =
    left > 0 && front > level ? `#fr{animation:fr ${left}s linear forwards}@keyframes fr{from{y:${pct(front)}}to{y:${pct(level)}}}` : ''

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" class="${cls}">` +
    `<style>.th{--g:#e4ddcf;--ln:#c4321c;--rt:#1b1916;--tk:#1b1916;--fz:#e4ddcf;--fo:.8}\n${STYLE}\n${frontMotion}</style>` +
    `<defs>${DEFS}` +
    `<clipPath id="lc"><rect id="lv" x="0" y="${pct(level)}" width="100%" height="100%"/></clipPath>` +
    `<clipPath id="fc"><rect id="fr" x="0" y="${pct(front)}" width="100%" height="100%"/></clipPath>` +
    `${patterns}</defs>` +
    `<rect class="gr" width="100%" height="100%"/>` +
    `<g mask="url(#hm)"><g clip-path="url(#lc)">${bands('b')}${WISPS}<g class="cf" clip-path="url(#fc)">${bands('c')}</g><rect class="ph" y="76%" width="100%" height="1.5"/></g></g>` +
    `<rect class="tk" y="76%" width="100%" height="1" mask="url(#lm)"/>` +
    `<g class="tk">${ticks('')}<g transform="translate(-6 0)">${ticks(' x="100%"')}</g></g>` +
    `<g mask="url(#lm)"><rect class="lnb" y="23.5%" width="100%" height="4" transform="translate(0 -2)"/><rect class="ln" y="23.5%" width="100%" height="1.5" transform="translate(0 -.75)"/></g>` +
    `<svg y="23.5%" width="1" height="1" overflow="visible"><path class="ln" d="M0 -7L11 0L0 7Z"/></svg>` +
    `<svg x="100%" y="23.5%" width="1" height="1" overflow="visible"><path class="ln" d="M0 -7L-11 0L0 7Z"/></svg>` +
    `<g class="ovf"><svg y="3%" width="1" height="1" overflow="visible"><path d="M4 4L10 -3L16 4"/></svg><svg x="100%" y="3%" width="1" height="1" overflow="visible"><path d="M-4 4L-10 -3L-16 4"/></svg></g>` +
    `<svg id="rt" x="100%" y="${pct(level)}" width="1" height="1" overflow="visible"><path class="rt" d="M-38 -5V-9H-34M-22 -9H-18V-5M-18 5V9H-22M-34 9H-38V5M-31 0H-25"/></svg>` +
    `</svg>`
  )
}

export const backdrop = (state: LookState, _surface: BackdropSurface) => ({
  type: 'Svg' as const,
  props: { source: sceneSource(state), alt: altText(state) },
})

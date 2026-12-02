// Balance's backdrop: a great dial pinned top left (context on the shared 0-400k scale, the 300k line at 75%), the
// movement pinned top right (a balance wheel and a power reserve for the cache), a lamp over it, a quiet middle and
// foot. Percent geometry and pinned nested svgs, never a crop. The mode comes from CSS inside the Svg.
// Ported from the round-3 generator (scene.mjs) and its state rewrite (slots.js): the rewrite is a direct build here.

import { INK } from './palette'

type Pt = readonly [number, number]

/** What the scene is drawn from. `calls` is the context after each of the last calls, in thousands of tokens (oldest first). */
export type SceneState = {
  /** Context in thousands of tokens. */
  ctxK: number
  /** Past the 300k line. */
  over: boolean
  warmth: 'warm' | 'cooling' | 'cold'
  /** Minutes until the cache is cold; null while unknown. */
  minutes: number | null
  calls: readonly number[]
}

const f1 = (n: number): string => (Math.round(n * 10) / 10).toString()
const pol = (c: Pt, r: number, deg: number): Pt => {
  const a = (deg * Math.PI) / 180

  return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]
}
const pt = (p: Pt): string => `${f1(p[0])} ${f1(p[1])}`
const arc = (c: Pt, r: number, a0: number, a1: number): string => `M${pt(pol(c, r, a0))}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${pt(pol(c, r, a1))}`

// Great dial: the pivot pinned to the top-left corner, sweeping clockwise from the top edge to the left edge.
const C: Pt = [34, 34]
const R = 440
/** The needle's angle for a context in thousands: 0 to 400k over 3 to 87 degrees; past 400k it rests on the stop pin. */
export const needleAngle = (k: number): number => (k > 400 ? 88.3 : 3 + (Math.max(0, k) / 400) * 84)

// Power reserve (the cache): 60 minutes full at 330 degrees, cold at 210. Red from 10 minutes down.
const P: Pt = [900, 410]
const PR = 64
/** The reserve hand's angle for minutes left, 0 to 60. */
export const reserveAngle = (m: number): number => 210 + (Math.max(0, Math.min(60, m)) / 60) * 120

/** The last calls as pips on the inner track: their spacing is the pace, the gap to the red arc is the headroom. */
const pips = (calls: readonly number[]): string => {
  const n = calls.length

  return calls
    .map((v, i) => {
      const p = pol(C, R - 38, needleAngle(v))

      return `<circle class="${v > 300 ? 'pip pr' : 'pip'}" cx="${f1(p[0])}" cy="${f1(p[1])}" r="${i === n - 1 ? 5 : 3.4}" opacity="${f1(0.35 + (0.65 * (i + 1)) / n)}"/>`
    })
    .join('')
}

/* ---------- the parts that never change, built once ---------- */

const buildDial = (): { dial: string; rose: string } => {
  let ticks = ''
  let red = ''
  for (let v = 0; v <= 400; v += 10) {
    const major = v % 100 === 0
    const half = v % 50 === 0
    const len = major ? 30 : half ? 18 : 9
    const a = needleAngle(v)
    const seg = `M${pt(pol(C, R, a))}L${pt(pol(C, R - len, a))}`
    if (v >= 300) red += seg
    else ticks += `<path class="e" stroke-width="${major ? 2.4 : half ? 1.5 : 0.9}" d="${seg}"/>`
  }

  let labels = ''
  for (const v of [100, 200, 300, 400]) {
    const p = pol(C, R - 56, needleAngle(v))
    labels += `<text class="lab${v >= 300 ? ' lr' : ''}" x="${f1(p[0])}" y="${f1(p[1] + 8)}" text-anchor="middle">${v}</text>`
  }

  const ctxLab = pol(C, R - 108, 74)
  const stop = pol(C, R - 15, 88.9)
  const tri = [pol(C, R + 10, 89.4), pol(C, R + 26, 87.9), pol(C, R + 26, 90.9)]

  // guilloche: the visible quarter of an engraved rosette around the pivot
  let rose = ''
  for (const [rb, lobes, amp, n] of [
    [132, 9, 7, 4],
    [196, 13, 7, 4],
    [262, 19, 6, 4],
  ] as const) {
    for (let k = 0; k < n; k++) {
      let d = ''
      const phase = ((k / n) * 2 * Math.PI) / lobes
      for (let i = 0; i <= 64; i++) {
        const t = ((-12 + (i / 64) * 116) * Math.PI) / 180
        const r = rb + amp * Math.sin(lobes * (t + phase)) + amp * 0.45 * Math.sin(lobes * 2 * t)
        d += `${i ? 'L' : 'M'}${f1(C[0] + r * Math.cos(t))} ${f1(C[1] + r * Math.sin(t))}`
      }
      rose += `<path class="g" d="${d}"/>`
    }
  }

  const dial = `<path class="e" stroke-width=".8" d="${arc(C, R + 7, needleAngle(0), needleAngle(400))}"/>
<path class="e" stroke-width="1.2" d="${arc(C, R, needleAngle(0), needleAngle(400))}"/>
<path class="e" stroke-width=".6" stroke-dasharray="1 7" d="${arc(C, R - 38, needleAngle(0), needleAngle(400))}"/>
${ticks}
<path class="r" stroke-width="2.2" d="${red}"/>
<path class="r rz" stroke-width="8" d="${arc(C, R - 5, needleAngle(300), needleAngle(400))}"/>
${labels}
<text class="cap" x="${f1(ctxLab[0])}" y="${f1(ctxLab[1])}" text-anchor="middle">context</text>
<circle class="pin" cx="${f1(stop[0])}" cy="${f1(stop[1])}" r="4.5"/>
<path class="rf" d="M${tri.map(pt).join('L')}Z"/>`

  return { dial, rose }
}

const buildMovement = (): { wheel: string; reserve: string } => {
  const W: Pt = [930, 150]
  const O: Pt = [0, 0]
  let screws = ''
  for (let i = 0; i < 18; i++) {
    const p = pol(O, 118, i * 20 + 5)
    screws += `<circle class="wf" cx="${f1(p[0])}" cy="${f1(p[1])}" r="3.4"/>`
  }

  let arms = ''
  for (const a of [90, 210, 330]) {
    const q = [pol(O, 13, a - 14), pol(O, 104, a - 3), pol(O, 104, a + 3), pol(O, 13, a + 14)]
    arms += `M${q.map(pt).join('L')}Z`
  }

  let spring = ''
  for (let i = 0; i <= 7 * 20; i++) {
    const t = (i / 20) * 2 * Math.PI
    const r = 17 + (45 * i) / 140
    spring += `${i ? 'L' : 'M'}${f1(r * Math.cos(t))} ${f1(r * Math.sin(t))}`
  }

  let rticks = ''
  for (let m = 0; m <= 60; m += 5) {
    const major = m % 30 === 0
    const a = reserveAngle(m)
    rticks += `<path class="${m <= 10 ? 'r' : 'e'}" stroke-width="${major ? 2 : 1.1}" d="M${pt(pol(O, PR, a))}L${pt(pol(O, PR - (major ? 13 : 7), a))}"/>`
  }

  let rlabs = ''
  for (const m of [0, 30, 60]) {
    const p = pol(O, PR + 17, reserveAngle(m))
    rlabs += `<text class="sl${m === 0 ? ' lr' : ''}" x="${f1(p[0])}" y="${f1(p[1] + 5)}" text-anchor="middle">${m}</text>`
  }

  const wheel = `<g transform="translate(${W[0]} ${W[1]})">
<g class="wheel">
<circle class="w" r="111" stroke-width="9"/><circle class="w" r="102" stroke-width=".8"/>
${screws}
<path class="wf" d="${arms}"/>
<path class="w" stroke-width="1" d="${spring}"/>
<circle class="w" r="12" stroke-width="2"/>
</g>
<path class="cock" d="M170 -36L44 -22Q-2 -28 -10 0Q-2 28 44 22L170 36Z"/>
<circle class="jewel" r="7"/><circle class="hole" r="2.5"/>
<circle class="w" cx="70" r="6" stroke-width="1.4"/><path class="w" stroke-width="1.4" d="M65 0H75"/>
</g>`

  const reserve = `<g transform="translate(${P[0]} ${P[1]})">
<path class="e" stroke-width="1.2" d="${arc(O, PR, reserveAngle(0), reserveAngle(60))}"/>
<path class="r" stroke-width="5" d="${arc(O, PR - 3, reserveAngle(0), reserveAngle(10))}"/>
${rticks}
${rlabs}
<text class="cap" y="34" text-anchor="middle">cache</text>
</g>`

  return { wheel, reserve }
}

const WHEEL_AT: Pt = [930, 150]
const DIAL = buildDial()
const MOVEMENT = buildMovement()

const css = (resDrop: string, runSeconds: number): string => {
  const L = INK.light
  const D = INK.dark

  return `.bg{fill:${L.bg}}.vb{stop-color:${L.bg}}
.e{stroke:${L.eng};fill:none;stroke-linecap:round}.g{stroke:${L.eng};fill:none;stroke-width:.6}
.r{stroke:${L.red};fill:none;stroke-linecap:round}.rf{fill:${L.red}}
.lab{font-family:serif;font-style:italic;font-size:24px;fill:${L.eng}}.sl{font-family:serif;font-style:italic;font-size:15px;fill:${L.eng}}.cap{font-family:serif;font-style:italic;font-size:17px;fill:${L.mut}}.lr{fill:${L.red}}
.n{fill:${L.ndl}}.hole{fill:${L.bg}}.pip{fill:${L.ndl}}.pr{fill:${L.red}}.pin{fill:${L.eng}}
.w{stroke:${L.eng};fill:none}.wf{fill:${L.eng}}.cock{fill:${L.bg2};stroke:${L.eng};stroke-width:1.2}.jewel{fill:${L.ndl}}
.lampA{stop-color:${L.lamp}}.coldA{stop-color:${L.cold}}
.dial{opacity:.5}.rose{opacity:.42}.needle{opacity:.82}.move{opacity:.5}.rz{opacity:.7}
.lamp{opacity:.75}.cast{opacity:0}
.cooling .lamp{opacity:.3}.cooling .cast{opacity:.25}
.cold .lamp{opacity:0}.cold .cast{opacity:.6}.cold .n,.cold .jewel,.cold .pip{fill:#4d6178}
.over .n,.pip.pr,.lab.lr,.sl.lr{fill:${L.red}}.over .rz{opacity:1}
.set{animation:set 2.6s cubic-bezier(.3,0,.3,1) 1 both}
.warm .wheel{animation:osc 24s ease-in-out -6s infinite}
.cooling .wheel{animation:osc2 36s ease-in-out -9s infinite}
.run{animation-name:run;animation-timing-function:linear;animation-iteration-count:1;animation-fill-mode:forwards}
.cold .run{animation:none}
@keyframes set{0%{transform:rotate(-2.4deg)}55%{transform:rotate(.9deg)}78%{transform:rotate(-.3deg)}100%{transform:rotate(0deg)}}
@keyframes osc{0%,100%{transform:rotate(-150deg)}50%{transform:rotate(150deg)}}
@keyframes osc2{0%,100%{transform:rotate(-38deg)}50%{transform:rotate(38deg)}}
@media (max-width:1000px){.veil{opacity:.55}}
@media (max-width:640px){.veil{opacity:.3}}
@media (prefers-color-scheme:dark){
.bg{fill:${D.bg}}.vb{stop-color:${D.bg}}
.e,.g,.w{stroke:${D.eng}}.r{stroke:${D.red}}
.lab,.sl,.wf,.pin{fill:${D.eng}}.cap{fill:${D.mut}}.rf,.lr,.pr{fill:${D.red}}
.n,.pip,.jewel{fill:${D.ndl}}.hole{fill:${D.bg}}.cock{fill:${D.bg2};stroke:${D.eng}}
.lampA{stop-color:${D.lamp}}.coldA{stop-color:${D.cold}}
.dial{opacity:.62}.rose{opacity:.34}.needle{opacity:.9}.move{opacity:.62}
.lamp{opacity:.34}.cooling .lamp{opacity:.13}.cooling .cast{opacity:.12}.cold .lamp{opacity:0}.cold .cast{opacity:.3}
.cold .e,.cold .g,.cold .w{stroke:#56636e}.cold .wf,.cold .pin,.cold .lab,.cold .sl{fill:#56636e}.cold .cock{stroke:#56636e}
.cold .n,.cold .jewel,.cold .pip{fill:#9db0c2}
.over .n,.pip.pr,.lab.lr,.sl.lr{fill:${D.red}}.cold .r{stroke:${D.red}}
}
@keyframes run{to{transform:rotate(-${resDrop}deg)}}.run{animation-duration:${runSeconds}s}`.replace(/\n/g, '')
}

/** The whole scene for one state: a finished frame (the plain markup is the resting place of every moving part). */
export const buildScene = (s: SceneState): string => {
  // the reserve: cold stands at zero; unknown rests full and does not run; otherwise it runs down live in CSS
  const m = s.warmth === 'cold' ? 0 : (s.minutes ?? 60)
  const runs = s.warmth !== 'cold' && s.minutes !== null
  const drop = runs ? f1(reserveAngle(m) - reserveAngle(0)) : '0'
  const seconds = Math.max(1, Math.round(m * 60))
  const cls = s.warmth + (s.over ? ' over' : '')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" id="tare-balance" class="${cls}" role="img" aria-label="Balance backdrop">
<style>${css(drop, seconds)}</style>
<defs>
<radialGradient id="lamp"><stop offset="0" class="lampA"/><stop offset=".5" class="lampA" stop-opacity=".35"/><stop offset="1" class="lampA" stop-opacity="0"/></radialGradient>
<radialGradient id="cast"><stop offset="0" class="coldA"/><stop offset="1" class="coldA" stop-opacity="0"/></radialGradient>
<linearGradient id="veilR"><stop offset="0" class="vb" stop-opacity=".82"/><stop offset=".72" class="vb" stop-opacity=".82"/><stop offset="1" class="vb" stop-opacity="0"/></linearGradient>
<linearGradient id="veilL" x1="1" x2="0"><stop offset="0" class="vb" stop-opacity=".82"/><stop offset=".72" class="vb" stop-opacity=".82"/><stop offset="1" class="vb" stop-opacity="0"/></linearGradient>
<linearGradient id="foot" x2="0" y2="1"><stop offset="0" class="vb" stop-opacity="0"/><stop offset=".5" class="vb"/><stop offset="1" class="vb"/></linearGradient>
</defs>
<rect class="bg" width="100%" height="100%"/>
<svg width="100%" height="100%" viewBox="0 0 1000 700" preserveAspectRatio="xMaxYMin meet">
<circle class="lamp" cx="${WHEEL_AT[0]}" cy="${WHEEL_AT[1]}" r="620" fill="url(#lamp)"/>
<circle class="cast" cx="${WHEEL_AT[0]}" cy="${WHEEL_AT[1]}" r="620" fill="url(#cast)"/>
</svg>
<svg width="100%" height="100%" viewBox="0 0 1000 700" preserveAspectRatio="xMinYMin meet">
<g class="rose">${DIAL.rose}</g>
<g class="dial">
${DIAL.dial}
</g>
<g id="pips">${pips(s.calls)}</g>
<g class="needle">
<g id="ndl" transform="translate(34 34) rotate(${f1(needleAngle(s.ctxK))})"><g class="set">
<path class="n" d="M-74 -5L-8 -10L${R - 12} 0L-8 10L-74 5Z"/>
<circle class="n" cx="-58" r="17"/><circle class="hole" cx="-58" r="9"/>
</g></g>
<circle class="n" cx="34" cy="34" r="24"/><circle class="hole" cx="34" cy="34" r="8"/>
</g>
</svg>
<svg width="100%" height="100%" viewBox="0 0 1000 700" preserveAspectRatio="xMaxYMin meet">
<g class="move">
${MOVEMENT.wheel}
${MOVEMENT.reserve}
<g id="res" transform="translate(${P[0]} ${P[1]}) rotate(${f1(reserveAngle(m))})"><g class="run">
<path class="n" d="M-12 -2.5L0 -4L56 0L0 4L-12 2.5Z"/>
</g></g>
<circle class="n" cx="${P[0]}" cy="${P[1]}" r="7"/><circle class="hole" cx="${P[0]}" cy="${P[1]}" r="2.5"/>
</g>
</svg>
<rect class="veil" x="50%" width="390" height="100%" fill="url(#veilR)"/><rect class="veil" x="50%" width="390" height="100%" transform="translate(-390 0)" fill="url(#veilL)"/>
<rect y="76%" width="100%" height="24%" fill="url(#foot)"/>
</svg>
`
}

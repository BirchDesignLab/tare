// Meniscus's backdrop: the window is the glass. The liquid's edge is the context on the shared 0-400k scale, etched red at
// 300k; the color is the cache (Viridian green while warm, sage-grey cooling, ice blue cold, with frost grown from the top
// corners as it nears cold). Liquid at full strength in the gutters and about 15% under the chat column; graduations pinned
// right, glass base above the message box, the foot flat. Percent geometry and pinned nested svgs, never a crop; the mode
// comes from CSS inside the Svg. Ported from round-3/meniscus/scene.js with the Viridian palette (palette.ts).

import { INK } from './palette'
import type { Ink, Liquid } from './palette'

/** What the scene is drawn from. */
export type SceneState = {
  /** Context in thousands of tokens. */
  k: number
  warmth: 'warm' | 'cooling' | 'cold'
  /** Whole minutes until the cache is cold; null while unknown. */
  mins: number | null
  /** The cooling window in minutes: 10 for a 1h cache, 2 for a 5m one. Frost steps are fractions of it (10, 5, 2 minutes left of 10). */
  window: number
}

/* Shared scale: 0-400k, the 300k line at 75%. In the scene, 400k sits at TOP% of the window and 0k (the glass base) at
   BASE%; the foot below BASE stays flat and still. */
export const TOP = 6
export const BASE = 82
const SPAN = BASE - TOP

/** Where a level in thousands of tokens sits, as a percent of the window's height. */
export const yOf = (k: number): number => BASE - (SPAN * Math.min(Math.max(k, 0), 400)) / 400
/** The 300k etch: 25% of the height. */
export const LINE_Y = yOf(300)

/**
 * Frost step: 0 warm; while cooling 1, then 2 at half the window left, 3 at a fifth (10, 5 and 2 minutes of a 10 minute
 * window); 4 once cold.
 */
export const frostStep = (warmth: SceneState['warmth'], mins: number | null, window: number): number => {
  if (warmth === 'warm') return 0
  if (warmth === 'cold') return 4
  const left = mins ?? window
  if (left <= Math.ceil(window * 0.2)) return 3

  return left <= Math.ceil(window * 0.5) ? 2 : 1
}

const f = (n: number): string => (Math.round(n * 100) / 100).toString()

/** Deterministic frost crystals in a 1000 x 1000 corner box, the corner at (0,0). */
const crystals = (R: number, seed: number): string => {
  let s = seed
  const rnd = (): number => {
    s = (s * 16807) % 2147483647

    return (s - 1) / 2147483646
  }
  let d = ''
  const rays = 7
  for (let i = 0; i < rays; i++) {
    const a = ((8 + (74 / (rays - 1)) * i + (rnd() - 0.5) * 8) * Math.PI) / 180
    const len = R * (0.5 + rnd() * 0.42)
    const steps = 4
    d += 'M0 0'
    for (let j = 1; j <= steps; j++) {
      const t = (len * j) / steps
      const nx = Math.cos(a) * t + (rnd() - 0.5) * 6
      const ny = Math.sin(a) * t + (rnd() - 0.5) * 6
      d += `L${f(nx)} ${f(ny)}`
      if (j < steps) {
        const bl = (len - t) * (0.28 + rnd() * 0.14)
        for (const sg of [-1, 1]) {
          const ba = a + (sg * (52 + rnd() * 14) * Math.PI) / 180
          d += `M${f(nx)} ${f(ny)}L${f(nx + Math.cos(ba) * bl)} ${f(ny + Math.sin(ba) * bl)}`
        }
        d += `M${f(nx)} ${f(ny)}`
      }
    }
  }

  return d
}

/** x -> 1000 - x */
const mirror = (d: string): string => d.replace(/([ML])(-?[\d.]+) (-?[\d.]+)/g, (_, c: string, x: string, y: string) => `${c}${f(1000 - parseFloat(x))} ${y}`)

const cssFor = (P: Ink, L: Liquid): string =>
  `.bg{fill:${P.bg}}` +
  `.l0{stop-color:${L.l0};stop-opacity:${L.o0}}.l1{stop-color:${L.l1};stop-opacity:${L.o1}}.l2{stop-color:${L.l2};stop-opacity:${L.o2}}` +
  `.mn{stroke:${L.men}}.mnf{fill:${L.men}}.hl{fill:${L.hl}}.cs{stop-color:${L.ca}}` +
  `.rd{stroke:${P.red}}.rdf{fill:${P.red}}.ov{fill:${P.over};fill-opacity:${P.overOp}}.hz{stroke:${P.hatch}}` +
  `.tk{stroke:${P.tick}}.bs{stroke:${P.base}}.gl{fill:${P.glint};fill-opacity:${P.glintOp}}` +
  `.fs{stop-color:${P.frost}}.fo{stop-color:${P.frost};stop-opacity:0}.cr{stroke:${P.crystal};stroke-opacity:${P.crystalOp}}` +
  `.fz{fill:${P.frost};fill-opacity:${P.frostOp}}`

type Bubble = { x: number; y: number; dur: number; del: number }

/** The Svg source for a state: a pure function of it. */
export const buildScene = (o: SceneState): string => {
  const { k, warmth: w } = o
  const L = yOf(k)
  const over = k > 300
  const spill = k > 400
  const fz = frostStep(w, o.mins, o.window)
  const depth = BASE - L

  // palette: light first, dark under the app's own mode query
  let css = `${cssFor(INK.light, INK.light[w])}@media (prefers-color-scheme:dark){${cssFor(INK.dark, INK.dark[w])}}`

  // motion: warm drifts and fizzes, cooling slows, cold is still
  const bubbles: Bubble[] = []
  if (w !== 'cold' && depth > 12) {
    const spots: [number, number, number, number][] =
      w === 'warm'
        ? [[5.2, 0.62, 23, -3], [9.6, 0.38, 29, -14], [14.5, 0.74, 26, -9], [86.4, 0.5, 27, -6], [91, 0.7, 21, -17], [95.2, 0.32, 31, -11]]
        : [[9.6, 0.55, 38, -12], [91, 0.45, 41, -27]]
    for (const [x, at, dur, del] of spots) bubbles.push({ x, y: L + depth * at, dur, del })
  }
  const drift = w === 'warm' ? 26 : w === 'cooling' ? 44 : 0

  css += '.b{transform-box:view-box}'
  if (drift) css += `.dr{animation:dr ${drift}s linear infinite}@keyframes dr{to{transform:translateX(-200px)}}`
  if (w !== 'cold') css += '.ca{transform-box:view-box;animation:ca 34s ease-in-out infinite alternate}@keyframes ca{to{transform:translate(1.6%,0.8%)}}'
  bubbles.forEach((b, i) => {
    const from = BASE - 1.2 - b.y
    const to = L + 2.2 - b.y
    css +=
      `.b${i}{animation:b${i} ${b.dur}s linear ${b.del}s infinite}` +
      `@keyframes b${i}{0%{transform:translateY(${f(from)}%);opacity:0}14%{opacity:.6}82%{opacity:.42}100%{transform:translateY(${f(to)}%);opacity:0}}`
  })
  // a finished still frame when motion is off (last, so it wins over the per-bubble rules)
  css += '@media (prefers-reduced-motion:reduce){.dr,.ca,.b{animation:none}}'

  let s = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">'
  s += `<style>${css}</style>`
  s +=
    '<defs>' +
    '<linearGradient id="lq" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="l0"/><stop offset=".06" class="l1"/><stop offset="1" class="l2"/></linearGradient>' +
    '<linearGradient id="gx" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff"/><stop offset=".26" stop-color="#fff"/><stop offset=".38" stop-color="#fff" stop-opacity=".16"/><stop offset=".62" stop-color="#fff" stop-opacity=".16"/><stop offset=".74" stop-color="#fff"/><stop offset="1" stop-color="#fff"/></linearGradient>' +
    '<mask id="gut"><rect width="100%" height="100%" fill="url(#gx)"/></mask>' +
    '<radialGradient id="cg"><stop offset="0" class="cs" stop-opacity=".5"/><stop offset="1" class="cs" stop-opacity="0"/></radialGradient>' +
    (fz
      ? '<radialGradient id="fl" cx="0" cy="0" r="1"><stop offset="0" class="fs"/><stop offset="1" class="fo"/></radialGradient>' +
        '<radialGradient id="fr" cx="1" cy="0" r="1"><stop offset="0" class="fs"/><stop offset="1" class="fo"/></radialGradient>' +
        '<linearGradient id="ft" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="fs"/><stop offset="1" class="fo"/></linearGradient>'
      : '') +
    (over ? '<pattern id="hz" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="9" class="hz" stroke-width="1.2" stroke-opacity=".45"/></pattern>' : '') +
    '</defs>'

  // ground
  s += '<rect class="bg" width="100%" height="100%"/>'
  // glass wall glints, quiet, at the left edge
  s += `<rect class="gl" x="1.4%" y="${TOP}%" width="3" height="${SPAN}%" rx="1.5"/>`
  s += `<rect class="gl" x="2.1%" y="${TOP}%" width="1" height="${SPAN}%"/>`

  // liquid, loud in the gutters, about 15% under the chat column
  s += '<g mask="url(#gut)">'
  s += `<rect y="${f(L)}%" width="100%" height="${f(depth)}%" fill="url(#lq)"/>`
  if (over) {
    s += `<rect class="ov" y="${f(L)}%" width="100%" height="${f(LINE_Y - L)}%"/>`
    s += `<rect y="${f(L)}%" width="100%" height="${f(LINE_Y - L)}%" fill="url(#hz)"/>`
  }
  if (w !== 'cold' && depth > 8) {
    s += `<ellipse class="ca" cx="11%" cy="${f(L + depth * 0.3)}%" rx="9%" ry="${f(Math.min(6, depth * 0.18))}%" fill="url(#cg)"/>`
    s += `<ellipse class="ca" cx="89%" cy="${f(L + depth * 0.55)}%" rx="8%" ry="${f(Math.min(5, depth * 0.15))}%" fill="url(#cg)"/>`
  }
  bubbles.forEach((b, i) => {
    s += `<circle class="b b${i} mn" cx="${b.x}%" cy="${f(b.y)}%" r="${i % 3 === 1 ? 2 : 3}" fill="none" stroke-width="1.2" opacity=".45"/>`
  })
  // surface: a bright rim and the meniscus line, drifting slowly
  s += `<rect class="hl" y="${f(L)}%" width="100%" height="3" opacity=".5"/>`
  let wave = 'M0 0'
  for (let i = 0; i < 40; i++) wave += `q5 ${i % 2 ? 1.4 : -1.4} 10 0`
  s +=
    `<svg y="${f(L)}%" width="100%" height="8" viewBox="0 0 200 8" preserveAspectRatio="none" overflow="visible">` +
    `<path class="dr ${over ? 'rd' : 'mn'}" d="${wave}" fill="none" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`
  // the 300k line, etched red
  s += `<line class="rd" x1="0" x2="100%" y1="${f(LINE_Y)}%" y2="${f(LINE_Y)}%" stroke-width="1.5" stroke-dasharray="8 5"/>`
  s += '</g>'

  // glass base above the message box; the foot below stays flat
  s += `<line class="bs" x1="0" x2="100%" y1="${BASE}%" y2="${BASE}%" stroke-width="1.5"/>`
  s += `<line class="bs" x1="0" x2="100%" y1="${BASE + 0.7}%" y2="${BASE + 0.7}%" stroke-width="1" stroke-opacity=".5"/>`

  // frost, grown from the top corners as the cache nears cold
  if (fz) {
    const R = [0, 260, 380, 500, 640][fz] as number
    // headspace rim: frost fills the empty top of the glass, above 400k, from the top down
    const rim = [0, 2, 3.5, 5, TOP][fz] as number
    let fern = ''
    let sd = 5
    const rr = (): number => {
      sd = (sd * 16807) % 2147483647

      return (sd - 1) / 2147483646
    }
    for (let fx = 8; fx < 1000; fx += 16 + rr() * 14) {
      const fl = 30 + rr() * 30
      const lean = (rr() - 0.5) * 6
      fern += `M${f(fx)} 0L${f(fx + lean)} ${f(fl)}`
      for (let fb = 0.3; fb < 0.9; fb += 0.3) {
        const bx = fx + lean * fb
        const by = fl * fb
        const bl = (1 - fb) * 9
        fern += `M${f(bx)} ${f(by)}l${f(-bl)} ${f(bl * 0.8)}M${f(bx)} ${f(by)}l${f(bl)} ${f(bl * 0.8)}`
      }
    }
    s +=
      `<g mask="url(#gut)"><rect width="100%" height="${rim}%" fill="url(#ft)" opacity="${fz === 4 ? 1 : 0.85}"/>` +
      `<svg width="100%" height="${rim}%" viewBox="0 0 1000 60" preserveAspectRatio="none"><path class="cr" d="${fern}" fill="none" stroke-width="1" vector-effect="non-scaling-stroke"/></svg></g>`
    const cop = [0, 0.55, 0.75, 0.9, 1][fz] as number
    s +=
      '<svg width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="xMinYMin meet">' +
      `<rect width="${R}" height="${R}" fill="url(#fl)" opacity="${cop}"/>` +
      `<path class="cr" d="${crystals(R, 11)}" fill="none" stroke-width="1" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity="${cop}"/></svg>`
    s +=
      '<svg width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="xMaxYMin meet">' +
      `<rect x="${1000 - R}" width="${R}" height="${R}" fill="url(#fr)" opacity="${cop}"/>` +
      `<path class="cr" d="${mirror(crystals(R, 23))}" fill="none" stroke-width="1" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity="${cop}"/></svg>`
  }

  // graduations, pinned right: every 50k, only 300k labelled, the level notched
  let g = '<svg width="100%" height="100%" viewBox="0 0 64 1000" preserveAspectRatio="xMaxYMid meet">'
  g += `<line class="tk" x1="58" x2="58" y1="${TOP * 10}" y2="${BASE * 10}" stroke-width="1" stroke-opacity=".5"/>`
  for (let t = 0; t <= 400; t += 50) {
    const y = f(yOf(t) * 10)
    if (t === 300) g += `<line class="rd" x1="20" x2="58" y1="${y}" y2="${y}" stroke-width="2.4"/>`
    else g += `<line class="tk" x1="${t % 100 ? 46 : 38}" x2="58" y1="${y}" y2="${y}" stroke-width="1.2"/>`
  }
  g += `<text class="rdf" x="56" y="${f(LINE_Y * 10 - 7)}" text-anchor="end" font-family="monospace" font-size="12" font-weight="700">300k</text>`
  const oy = TOP * 10 - 16
  g += `<path class="${spill ? 'rd' : 'tk'}" d="M46 ${oy + 6}L52 ${oy}L58 ${oy + 6}" fill="none" stroke-width="${spill ? 2.4 : 1.2}" stroke-opacity="${spill ? 1 : 0.5}"/>`
  g += `<path class="${over ? 'rdf' : 'mnf'}" d="M63 ${f(L * 10)}L54 ${f(L * 10 - 5)}V${f(L * 10 + 5)}Z"/>`
  g += '</svg>'
  s += g
  s += '</svg>'

  return s
}

// Balance's leg of the hero: a zeroed scale, six calls land on the pan one by one and the needle steps up to 214k of
// the 300k line. Ported from round-3/balance/src/hero.mjs with the type outlined. The static markup is the END frame
// (it is what heroStill draws, and what stays on screen under reduced motion); the animation is the way there.
// Shared geometry with the other legs: 400k at y72, 300k at y184, 0k at y520, plate rx 14.
import { anim } from './hero-timeline.mjs'
import { textPaths } from './outline.mjs'
import { arc, f1, pol } from './svg.mjs'

export const W = 1280
export const H = 640
const INKS = {
  light: { wt: '#2b4f8e', wt2: '#3f66a8' },
  dark: { wt: '#c9a25a', wt2: '#e2c27f' },
}
const LAND = [0.7, 1.25, 1.8, 2.35, 2.9, 3.45]
const VAL = [34, 71, 105, 142, 178, 214]
const tx = (str, o) => textPaths(str, o)

/** { css, body }. `animated: false` draws the end frame only, with no classes and no css. */
export const balanceLeg = (P, { animated = true } = {}) => {
  const { wt, wt2 } = INKS[P.mode]
  const cx = 350
  const cy = 400
  const r = 170
  const A = v => -130 + (v / 400) * 260
  const SX = 660
  const Y = v => 520 - v * 1.12
  const RX = 770
  const cls = c => (animated ? ` class="${c}"` : '')
  let css = ''
  let s = ''

  // plate: the shared geometry, in Balance's own colours
  s += `<defs><radialGradient id="bg" cx=".3" cy=".6" r=".85"><stop offset="0" stop-color="${P.bg2}"/><stop offset="1" stop-color="${P.bg}"/></radialGradient></defs>`
  s += `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14" fill="url(#bg)" stroke="${P.line}"/><rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="8" fill="none" stroke="${P.fine}" stroke-opacity=".32"/>`

  // dial face and its guilloche
  s += `<circle cx="${cx}" cy="${cy}" r="${r + 30}" fill="${P.bg}" fill-opacity=".55" stroke="${P.fine}" stroke-opacity=".6"/><circle cx="${cx}" cy="${cy}" r="${r + 38}" fill="none" stroke="${P.fine}" stroke-opacity=".3"/>`
  let g = ''
  for (let k = 0; k < 12; k++) {
    let d = ''
    for (let i = 0; i <= 72; i++) {
      const t = (i / 72) * 2 * Math.PI
      const rr = 50 + 5.5 * Math.sin(9 * (t + k * 0.058))
      d += `${i ? 'L' : 'M'}${f1(cx + rr * Math.cos(t))} ${f1(cy + rr * Math.sin(t))}`
    }
    g += `<path d="${d}Z"/>`
  }
  s += `<g fill="none" stroke="${P.ink}" stroke-width=".6" opacity="${P.mode === 'dark' ? 0.32 : 0.22}">${g}</g>`
  s += `<path d="${arc(cx, cy, r - 5, A(300), A(400))}" fill="none" stroke="${P.red}" stroke-width="9" opacity=".85"/>`
  for (let v = 0; v <= 400; v += 5) {
    const M = v % 100 === 0
    const Hf = v % 50 === 0
    const Tn = v % 10 === 0
    const L = M ? 26 : Hf ? 17 : Tn ? 10 : 5
    const p0 = pol(cx, cy, r, A(v))
    const p1 = pol(cx, cy, r - L, A(v))
    s += `<line x1="${f1(p0[0])}" y1="${f1(p0[1])}" x2="${f1(p1[0])}" y2="${f1(p1[1])}" stroke="${v >= 300 ? P.red : P.ink}" stroke-width="${M ? 2.4 : Hf ? 1.4 : Tn ? 0.9 : 0.6}"/>`
    if (M) {
      const p = pol(cx, cy, r - 50, A(v))
      s += tx(String(v), { font: 'serifItalic', size: 26, x: p[0], y: p[1] + 8, anchor: 'middle', fill: v >= 300 ? P.red : P.text })
    }
  }

  // pips on the dial's inner track, one per call as it lands
  VAL.forEach((v, i) => {
    const p = pol(cx, cy, r + 13, A(v))
    s += `<circle${cls(`bp${i}`)} cx="${f1(p[0])}" cy="${f1(p[1])}" r="4" fill="${P.acc}"/>`
    if (animated) css += anim(`bp${i}`, [[LAND[i] - 0.01, 'opacity:0'], [LAND[i], 'opacity:1']])
  })

  // readout in the face: one per landing, the last stays
  const SEQ = [[0, LAND[0], '0k'], ...VAL.map((v, i) => [LAND[i], i < 5 ? LAND[i + 1] : 99, `${v}k`])]
  SEQ.forEach(([a, b, t], i) => {
    const last = i === SEQ.length - 1
    if (!animated && !last) return
    s += tx(t, { font: 'monoMedium', size: 34, x: cx, y: cy + 98, anchor: 'middle', fill: P.text, cls: animated ? `br${i}` : undefined, opacity: last ? undefined : 0 })
    if (!animated) return
    const f = a === 0 ? [[0, 'opacity:1']] : [[a - 0.01, 'opacity:0'], [a, 'opacity:1']]
    css += anim(`br${i}`, last ? [[a - 0.01, 'opacity:0'], [a, 'opacity:1']] : [...f, [b - 0.01, 'opacity:1'], [b, 'opacity:0']])
  })

  // needle: tared, then a step and a settle for each call
  const K = [[0, -9], [0.22, 3], [0.42, -1], [0.55, 0]]
  let prev = 0
  LAND.forEach((t, i) => {
    const v = VAL[i]
    const d = v - prev
    K.push([t, prev], [t + 0.1, v + d * 0.22], [t + 0.22, v - d * 0.08], [t + 0.34, v])
    prev = v
  })
  if (animated) css += `.bn{transform-origin:${cx}px ${cy}px}${anim('bn', K.map(([t, v]) => [t, `transform:rotate(${f1(A(v))}deg)`]))}`
  s += `<g${cls('bn')} style="transform:rotate(${f1(A(214))}deg)"><path d="M${cx - 5.5} ${cy + 36}L${cx} ${cy - r + 8}L${cx + 5.5} ${cy + 36}Z" fill="${P.acc}"/><circle cx="${cx}" cy="${cy + 36}" r="9" fill="none" stroke="${P.acc}" stroke-width="3.2"/></g>`
  s += `<circle cx="${cx}" cy="${cy}" r="13" fill="${P.acc}"/><circle cx="${cx}" cy="${cy}" r="4.5" fill="${P.bg}"/>`

  // the pan on its stem, and the calls that land on it
  const pk = [[0, 0]]
  LAND.forEach(t => pk.push([t, 0], [t + 0.06, 6], [t + 0.18, -2], [t + 0.3, 0]))
  if (animated) css += anim('bpan', pk.map(([t, y]) => [t, `transform:translateY(${y}px)`]))
  let dip = `<rect x="${cx - 7}" y="150" width="14" height="${cy - r - 30 - 150 + 2}" fill="${P.ink}" opacity=".85"/>`
  dip += `<path d="M${cx - 164} 140H${cx + 164}Q${cx + 152} 168 ${cx} 171Q${cx - 152} 168 ${cx - 164} 140Z" fill="${P.ink}"/><path d="M${cx - 164} 140H${cx + 164}" stroke="${P.acc}" stroke-width="2"/>`
  const SLOT = [[0, 108], [-55, 108], [55, 108], [-28, 76], [28, 76], [0, 44]].map(([dx, y]) => [cx + dx, y])
  SLOT.forEach(([x, y], i) => {
    const t = LAND[i]
    if (animated) {
      css += anim(`bw${i}`, [
        [t - 0.33, 'opacity:0;transform:translateY(-220px)'],
        [t - 0.32, 'opacity:1;transform:translateY(-220px);animation-timing-function:cubic-bezier(.55,0,1,.5)'],
        [t, 'opacity:1;transform:translateY(0)'],
      ])
    }
    dip += `<g${cls(`bw${i}`)}><rect x="${x - 22}" y="${y}" width="44" height="31" rx="5" fill="${wt}" stroke="${P.ink}" stroke-opacity=".5"/><rect x="${x - 22}" y="${y + 6}" width="44" height="3" fill="${wt2}" opacity=".7"/><rect x="${x - 6}" y="${y - 9}" width="12" height="10" rx="2" fill="${wt}"/><circle cx="${x}" cy="${y - 11}" r="5" fill="${wt2}"/></g>`
  })
  s += `<g${cls('bpan')}>${dip}</g>`

  // the shared vertical scale between dial and wordmark: the line the other legs pick up
  s += `<line x1="${SX}" x2="${SX}" y1="${Y(0)}" y2="${Y(400)}" stroke="${P.ink}" stroke-width="1.4"/><rect x="${SX - 2}" y="${Y(400)}" width="5" height="${f1(Y(300) - Y(400))}" fill="${P.red}"/>`
  for (let v = 0; v <= 400; v += 10) {
    const M = v % 100 === 0
    const L = M ? 16 : v % 50 === 0 ? 10 : 5
    s += `<line x1="${SX}" x2="${SX + L}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" stroke="${v >= 300 ? P.red : P.ink}" stroke-width="${M ? 1.6 : 0.8}"/>`
  }
  for (const v of [0, 100, 200, 300, 400]) s += tx(`${v}${v === 400 ? 'k' : ''}`, { font: 'mono', size: 22, x: SX + 24, y: Y(v) + 7, fill: v >= 300 ? P.red : P.mut })
  s += `<path d="M${SX} ${Y(400) - 12}l-6 -10h12z" fill="${P.red}" opacity=".8"/>`
  VAL.forEach((v, i) => {
    s += `<circle${cls(`bl${i}`)} cx="${SX - 12}" cy="${f1(Y(v))}" r="3.4" fill="${P.acc}"/>`
    if (animated) css += anim(`bl${i}`, [[LAND[i] - 0.01, 'opacity:0'], [LAND[i], 'opacity:1']])
  })
  if (animated) css += anim('blp', K.map(([t, v]) => [t, `transform:translateY(${f1(Y(Math.max(0, v)) - Y(0))}px)`]))
  s += `<g${cls('blp')} style="transform:translateY(${f1(Y(214) - Y(0))}px)"><path d="M${SX - 4} ${Y(0)}l-16 -8v16z" fill="${P.acc}"/></g>`

  // right: wordmark, one engraved line, the readout plate
  s += tx('Tare', { font: 'serif', size: 150, x: RX - 4, y: 290, tracking: 6, fill: P.text })
  s += tx('A CLAUDE CODE MOD · LOCAL ONLY', { font: 'mono', size: 22, x: RX + 2, y: 342, tracking: 2, fill: P.mut })
  s += `<rect x="${RX - 4}" y="384" width="476" height="62" rx="8" fill="${P.bg}" stroke="${P.line}"/>`
  const RS = [[0, LAND[0], '0k · tared'], ...VAL.map((v, i) => [LAND[i], i < 5 ? LAND[i + 1] : 99, i < 5 ? `${i + 1} call${i ? 's' : ''}` : '214k of 300k · 86k to the line'])]
  RS.forEach(([a, b, t], i) => {
    const last = i === RS.length - 1
    if (!animated && !last) return
    s += tx(t, { font: 'mono', size: 23, x: RX + 16, y: 424, fill: P.text, cls: animated ? `bq${i}` : undefined, opacity: last ? undefined : 0 })
    if (!animated) return
    const f = a === 0 ? [[0, 'opacity:1']] : [[a - 0.01, 'opacity:0'], [a, 'opacity:1']]
    css += anim(`bq${i}`, last ? [[a - 0.01, 'opacity:0'], [a, 'opacity:1']] : [...f, [b - 0.01, 'opacity:1'], [b, 'opacity:0']])
  })

  return { css, body: s }
}

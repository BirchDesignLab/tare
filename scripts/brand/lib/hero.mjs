// The README hero. For now: Balance's still end frame, ported from the round-3 Balance leg of the hero
// (round-3/balance/src/hero.mjs): six calls have landed on the pan and the needle stands at 214k of the 300k line.
//
// PLUG-IN POINT, the cycling three-theme hero (a later task): LOCKED says one weighing of about 14 s told across the
// three themes (calls land in Balance, the level reaches the line in Meniscus, Hand off lights in Thermal, back to
// Balance, calm, hold), colours through <picture>, reduced motion showing the still frame. Build it here: have `hero(P)`
// return the three legs as layers crossfaded in CSS, keep `heroStill(P)` as the frame the reduced-motion media query
// and a viewer without CSS animation fall back to, and keep the shared geometry below (400k y72, 300k y184, 0k y520,
// plate rx 14) so the legs line up. The legs' sources are round-3/<theme>/hero-frame-*.svg in the design folder.
import { arc, f1, pol, SV } from './svg.mjs'
import { textPaths } from './outline.mjs'

const INKS = {
  light: { wt: '#2b4f8e', wt2: '#3f66a8' },
  dark: { wt: '#c9a25a', wt2: '#e2c27f' },
}
const tx = (str, o) => textPaths(str, o)

export const heroStill = P => {
  const { wt, wt2 } = INKS[P.mode]
  const W = 1280
  const H = 640
  const cx = 350
  const cy = 400
  const r = 170
  const A = v => -130 + (v / 400) * 260
  const VAL = [34, 71, 105, 142, 178, 214]
  // the shared scale, matched to the other legs: 0k at y520, the 300k line at y184, 400k at y72
  const SX = 660
  const Y = v => 520 - v * 1.12
  const RX = 770
  let s = `<defs><radialGradient id="hg" cx=".3" cy=".6" r=".85"><stop offset="0" stop-color="${P.bg2}"/><stop offset="1" stop-color="${P.bg}"/></radialGradient></defs>`
  s += `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14" fill="url(#hg)" stroke="${P.line}"/><rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="8" fill="none" stroke="${P.fine}" stroke-opacity=".32"/>`

  // dial face
  s += `<circle cx="${cx}" cy="${cy}" r="${r + 30}" fill="${P.bg}" fill-opacity=".55" stroke="${P.fine}" stroke-opacity=".6"/><circle cx="${cx}" cy="${cy}" r="${r + 38}" fill="none" stroke="${P.fine}" stroke-opacity=".3"/>`
  let g = ''
  for (let k = 0; k < 12; k++) {
    let d = ''
    for (let i = 0; i <= 120; i++) {
      const t = (i / 120) * 2 * Math.PI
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
  // pips on the dial's inner track, one per call
  for (const v of VAL) {
    const p = pol(cx, cy, r + 13, A(v))
    s += `<circle cx="${f1(p[0])}" cy="${f1(p[1])}" r="4" fill="${P.acc}"/>`
  }
  s += tx('214k', { font: 'monoMedium', size: 34, x: cx, y: cy + 98, anchor: 'middle', fill: P.text })
  // needle
  s += `<g transform="rotate(${f1(A(214))} ${cx} ${cy})"><path d="M${cx - 5.5} ${cy + 36}L${cx} ${cy - r + 8}L${cx + 5.5} ${cy + 36}Z" fill="${P.acc}"/><circle cx="${cx}" cy="${cy + 36}" r="9" fill="none" stroke="${P.acc}" stroke-width="3.2"/></g>`
  s += `<circle cx="${cx}" cy="${cy}" r="13" fill="${P.acc}"/><circle cx="${cx}" cy="${cy}" r="4.5" fill="${P.bg}"/>`

  // the pan on its stem, with the six calls on it
  s += `<rect x="${cx - 7}" y="150" width="14" height="${cy - r - 30 - 150 + 2}" fill="${P.ink}" opacity=".85"/>`
  s += `<path d="M${cx - 164} 140H${cx + 164}Q${cx + 152} 168 ${cx} 171Q${cx - 152} 168 ${cx - 164} 140Z" fill="${P.ink}"/><path d="M${cx - 164} 140H${cx + 164}" stroke="${P.acc}" stroke-width="2"/>`
  for (const [dx, y] of [[0, 108], [-55, 108], [55, 108], [-28, 76], [28, 76], [0, 44]]) {
    const x = cx + dx
    s += `<g><rect x="${x - 22}" y="${y}" width="44" height="31" rx="5" fill="${wt}" stroke="${P.ink}" stroke-opacity=".5"/><rect x="${x - 22}" y="${y + 6}" width="44" height="3" fill="${wt2}" opacity=".7"/><rect x="${x - 6}" y="${y - 9}" width="12" height="10" rx="2" fill="${wt}"/><circle cx="${x}" cy="${y - 11}" r="5" fill="${wt2}"/></g>`
  }

  // the shared vertical scale between dial and wordmark: the line the other legs pick up
  s += `<line x1="${SX}" x2="${SX}" y1="${Y(0)}" y2="${Y(400)}" stroke="${P.ink}" stroke-width="1.4"/><rect x="${SX - 2}" y="${Y(400)}" width="5" height="${f1(Y(300) - Y(400))}" fill="${P.red}"/>`
  for (let v = 0; v <= 400; v += 10) {
    const M = v % 100 === 0
    const L = M ? 16 : v % 50 === 0 ? 10 : 5
    s += `<line x1="${SX}" x2="${SX + L}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" stroke="${v >= 300 ? P.red : P.ink}" stroke-width="${M ? 1.6 : 0.8}"/>`
  }
  for (const v of [0, 100, 200, 300, 400]) s += tx(`${v}${v === 400 ? 'k' : ''}`, { font: 'mono', size: 22, x: SX + 24, y: Y(v) + 7, fill: v >= 300 ? P.red : P.mut })
  s += `<path d="M${SX} ${Y(400) - 12}l-6 -10h12z" fill="${P.red}" opacity=".8"/>`
  for (const v of VAL) s += `<circle cx="${SX - 12}" cy="${f1(Y(v))}" r="3.4" fill="${P.acc}"/>`
  s += `<path d="M${SX - 4} ${f1(Y(214))}l-16 -8v16z" fill="${P.acc}"/>`

  // right: wordmark, one engraved line, the readout plate
  s += tx('Tare', { font: 'serif', size: 150, x: RX - 4, y: 290, tracking: 6, fill: P.text })
  s += tx('A CLAUDE CODE MOD · LOCAL ONLY', { font: 'mono', size: 22, x: RX + 2, y: 342, tracking: 2, fill: P.mut })
  s += `<rect x="${RX - 4}" y="384" width="476" height="62" rx="8" fill="${P.bg}" stroke="${P.line}"/>`
  s += tx('214k of 300k · 86k to the line', { font: 'mono', size: 23, x: RX + 16, y: 424, fill: P.text })

  return SV(W, H, s, 'Tare. A zeroed scale: six calls have landed on the pan and the needle stands at 214k of the 300k line, 86k to go.')
}

/** The README hero today. See the plug-in note at the top for the cycling one. */
export const hero = heroStill

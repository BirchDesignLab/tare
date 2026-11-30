// The tare wordmark, drawn: four lowercase letters built from superellipse bowls and straight stems,
// in units where the x-height runs from y=0 to the baseline at y=100. No font is involved, so it renders
// the same in a GitHub <img>, a PNG and anywhere else.
//
// Proportions (condensed semi-bold): vertical stems 19, horizontals 15.5 (optically thinner), round
// letters 70 wide with 1.6 overshoot; bowls are superellipses (n 2.6), counters squarer (n 3.1).
// The tare tick is a short horizontal amber rule centred under the word: the scale's zero mark.
import { above, below, clip, leftOf, orient, rect, rightOf, ring, rrect, superellipse } from './geom.mjs'

const V = 19 // vertical stem
const H = 15.5 // horizontal stroke
const O = 1.6 // overshoot of rounds past x-height and baseline
const N = 2.6 // bowl squareness
const NI = 3.1 // counter squareness
const W = 70 // width of a round letter

const se = (x0, x1, y0, y1, n = N) => superellipse({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, a: (x1 - x0) / 2, b: (y1 - y0) / 2, n }, 240)

// t: stem, crossbar at the x-height, tail turning right into the baseline. v and h set the stem and the
// horizontals; the mark (lib/mark.mjs) draws the same letter heavier so it holds at 28 px.
export const t = (x, { v = V, h = H } = {}) => {
  const s0 = x + 5
  const s1 = s0 + v
  const join = 100 + O - h - 30 // both curves' vertical centre: their left edges meet the stem flush here
  const outer = se(s0, s0 + v + 39, 2 * join - 100 - O, 100 + O)
  const inner = se(s1, s1 + 2 * 17, join - 30, 100 + O - h, NI)

  return {
    contours: [
      rect(s0, -24, v, join + 25), // overlaps the tail by 1: abutting pieces leave hairline seams in browsers
      rect(x, 0, v + 18, h - 1),
      ...clip(ring(outer, inner), [below(join), leftOf(x + v + 22)]),
    ],
    advance: v + 22,
  }
}

// a: double-storey, so it can never read as a q: an arch from a flat-cut left terminal into the right stem,
// and a lower bowl whose top stroke runs into the stem. The stem stands flat on the baseline.
const a = x => {
  const aw = 66
  const stem0 = x + aw - V
  const archCy = -O + 40
  const archOuter = se(x + 2, x + aw, -O, archCy * 2 + O)
  const archInner = se(x + V, stem0, -O + H, archCy * 2 + O - H, NI)
  const arch = ring(archOuter, archInner)
  const bowlOuter = se(x, stem0 + 3, 42, 100 + O)
  const bowlInner = se(x + V - 2, stem0, 42 + H, 100 + O - H, NI)

  return {
    contours: [
      rect(stem0, archCy - 1, V, 101 - archCy),
      ...clip(arch, [rightOf(x + aw / 2), above(archCy)]),
      ...clip(arch, [leftOf(x + aw / 2 + 1), above(27)]),
      ...ring(bowlOuter, bowlInner),
    ],
    advance: aw,
  }
}

// r: stem and a shoulder that springs thin from the stem and ends in a square-cut terminal.
const r = x => {
  const outer = se(x + 4, x + 54, -O, -O + 100)
  const inner = se(x + V, x + V + 24, -O + H, -O + H + 70, NI)

  const full = ring(outer, inner)
  const flush = -O + H + 35 // the counter's vertical centre, where its left edge meets the stem flush

  return {
    contours: [
      rect(x, 0, V, 100),
      ...clip(full, [rightOf(x + V / 2), leftOf(x + V + 13), above(flush)]),
      ...clip(full, [rightOf(x + V + 11), above(30)]),
    ],
    advance: 52,
  }
}

// e: bowl with a bar just above centre and a small aperture closing to a flat terminal.
const e = x => {
  const outer = se(x, x + W, -O, 100 + O)
  const inner = se(x + V - 1, x + W - V + 1, -O + H, 100 + O - H, NI)
  const barTop = 43
  const barBot = barTop + H - 1
  const full = ring(outer, inner)

  return {
    contours: [
      ...clip(full, [above(barBot)]),
      ...clip(full, [below(75)]),
      ...clip(full, [leftOf(x + W / 2)]),
      rect(x + 4, barTop, W - 8, barBot - barTop),
    ],
    advance: W,
  }
}

// Spacing: straight-to-straight gets the most room, round-to-open the least.
export const wordmark = () => {
  const letters = []
  let x = 0
  const place = (glyph, gap) => {
    const g = glyph(x)
    letters.push(...g.contours)
    x += g.advance + gap

    return g
  }
  place(t, 6)
  place(a, 15)
  place(r, 3)
  place(e, 0)
  // The tare tick: a short horizontal amber rule centred under the word, a full stem's clearance below
  // the baseline and lined up with no stem, so it reads as the scale's zero mark, not part of a letter.
  const tick = [orient(rrect(x / 2 - 22, 100 + V + 2, 44, 8, 2))]

  return { letters, tick, width: x, top: -24, bottom: 100 + V + 10 }
}

// Paint layers for the wordmark placed with its x-height top-left at (x, y), x-height xh px tall.
export const wordmarkLayers = ({ x, y, xh, ink, accent }) => {
  const wm = wordmark()
  const s = xh / 100
  const xf = c => c.map(k => k.map(([px, py]) => [x + px * s, y + py * s]))

  return { layers: [[xf(wm.letters), ink, 1], [xf(wm.tick), accent, 1]], width: wm.width * s, top: y + wm.top * s, bottom: y + wm.bottom * s }
}

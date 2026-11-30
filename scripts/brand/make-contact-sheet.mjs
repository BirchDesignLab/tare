// A proof sheet of the ten feature icons and the Tare mark at 128 px and 40 px (the mark also at 32 and
// 28 px) on GitHub's light (#ffffff) and dark (#0d1117) pages, grouped by level. For checking by eye;
// not a shipped asset.
// Usage: node scripts/brand/make-contact-sheet.mjs <out.png>
import { transform } from './lib/geom.mjs'
import { tileLayers } from './lib/icons.mjs'
import { markLayers } from './lib/mark.mjs'
import { FEATURES } from './lib/palette.mjs'
import { canvas, fill, png } from './lib/raster.mjs'
import { write } from './lib/svg.mjs'

const out = process.argv[2]
if (out === undefined) throw new Error('usage: make-contact-sheet.mjs <out.png>')
const GAP = 16
const items = [...FEATURES.map(f => ({ layers: tileLayers(f.name), level: f.level })), { layers: markLayers(), level: 'mark' }]
const xs = []
let x = GAP
items.forEach((it, i) => {
  if (i > 0 && it.level !== items[i - 1].level) x += 24
  xs.push(x)
  x += 128 + GAP
})
const W = x + GAP
const H = 2 * (GAP + 128 + GAP + 40 + GAP)
const cv = canvas(W, H)
const half = H / 2
fill(cv, [[[0, 0], [W, 0], [W, half], [0, half]]], '#ffffff')
fill(cv, [[[0, half], [W, half], [W, H], [0, H]]], '#0d1117')
for (const y0 of [0, half]) {
  items.forEach((it, i) => {
    const sizes = it.level === 'mark' ? [[128, 0], [40, 0], [32, 48], [28, 88]] : [[128, 0], [40, 0]]
    for (const [contours, colour, opacity] of it.layers)
      for (const [size, dx] of sizes) fill(cv, transform(contours, { s: size / 100, dx: xs[i] + dx, dy: y0 + GAP + (size === 128 ? 0 : 128 + GAP) }), colour, opacity)
  })
}
write(out, png(cv))
console.log(`wrote ${out}`)

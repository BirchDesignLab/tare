// Draws the levels picture for the README: assets/brand/levels-light.svg and levels-dark.svg (1280 x 356).
// One row of the ten feature icons, grouped by the level that adds them, and under it one bar per level
// spanning every feature that level turns on: core's bar covers three, flow's seven, fleet's all ten.
// The bars step out to the right, so "one install, three levels, each adds to the last" is the shape.
// "-light" is for light pages (dark ink), "-dark" for dark pages.
// Usage: node scripts/brand/make-levels.mjs
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tileLayers } from './lib/icons.mjs'
import { FEATURES, LEVEL_ORDER, LEVELS, ROOT, SANS, THEME } from './lib/palette.mjs'
import { esc, paths, svgDoc, write } from './lib/svg.mjs'

export const CAPTION = 'One install, three levels. Each level adds to the last.'
// The note after a level's name, at the end of its bar.
const NOTES = { core: '3 features, the default', flow: '7 features', fleet: 'all 10' }

const W = 1280
const H = 356
const PAD = 56
const TILE = 64
const GROUP_GAP = 32 // extra room between one level's features and the next
const LABEL_ROOM = 136 // right of the last tile, for fleet's name and note
const STEP = (W - 2 * PAD - LABEL_ROOM - TILE - 2 * GROUP_GAP) / (FEATURES.length - 1) // tile to tile
const TILE_Y = 112
const NAME_Y = TILE_Y + TILE + 28
const BAR_Y = [236, 272, 308] // bar centres
const BAR_H = 10

// x of each feature's tile, left edge
const tileX = () => {
  let gaps = 0

  return FEATURES.map((f, i) => {
    if (i > 0 && f.level !== FEATURES[i - 1].level) gaps++

    return PAD + gaps * GROUP_GAP + i * STEP
  })
}

export const levelsSvg = theme => {
  const T = THEME[theme]
  const xs = tileX()
  const parts = [`<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="20" fill="${T.bg}" stroke="${T.line}"/>`]
  parts.push(`<text x="${PAD}" y="70" font-family="${SANS}" font-size="26" font-weight="600" fill="${T.ink}">${esc(CAPTION)}</text>`)
  FEATURES.forEach((f, i) => {
    parts.push(paths(tileLayers(f.name), { s: TILE / 100, dx: xs[i], dy: TILE_Y }))
    parts.push(`<text x="${xs[i] + TILE / 2}" y="${NAME_Y}" text-anchor="middle" font-family="${SANS}" font-size="16" fill="${T.ink}">${esc(f.name)}</text>`)
  })
  LEVEL_ORDER.forEach((lv, k) => {
    const L = LEVELS[lv]
    const last = FEATURES.findLastIndex(f => f.level === lv)
    const x0 = xs[0]
    const x1 = xs[last] + TILE
    const y = BAR_Y[k]
    parts.push(`<rect x="${x0}" y="${y - BAR_H / 2}" width="${x1 - x0}" height="${BAR_H}" rx="${BAR_H / 2}" fill="${L[theme]}"/>`)
    const note = NOTES[lv] ? `<tspan dx="10" font-size="18" font-weight="400" fill="${T.ink2}">${esc(NOTES[lv])}</tspan>` : ''
    parts.push(`<text x="${x1 + 16}" y="${y + 7.5}" font-family="${SANS}" font-size="22" font-weight="600" fill="${L[theme]}">${esc(L.name)}${note}</text>`)
  })
  const title = `${CAPTION} core: ${names('core')}. flow adds ${names('flow')}. fleet adds ${names('fleet')}.`

  return svgDoc({ w: W, h: H, title, body: parts.join('\n  ') })
}

const names = lv => FEATURES.filter(f => f.level === lv).map(f => f.name).join(', ')

const main = () => {
  for (const theme of ['light', 'dark']) write(join(ROOT, 'assets', 'brand', `levels-${theme}.svg`), levelsSvg(theme))
  console.log('wrote assets/brand/levels-light.svg, levels-dark.svg')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main()

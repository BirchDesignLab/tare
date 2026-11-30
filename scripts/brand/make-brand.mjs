// Draws the Tare brand assets into assets/brand/: the wordmark (light and dark), the README hero
// (light and dark) and the social card (SVG, and a PNG rasterised here with no dependencies).
// "-light" files are for light pages (dark ink), "-dark" files for dark pages.
// Usage: node scripts/brand/make-brand.mjs
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { orient, rect, transform } from './lib/geom.mjs'
import { tileLayers } from './lib/icons.mjs'
import { FEATURES, LEVEL_ORDER, MONO, ROOT, SANS, THEME } from './lib/palette.mjs'
import { canvas, fill, png } from './lib/raster.mjs'
import { esc, paths, svgDoc, write } from './lib/svg.mjs'
import { findFont, loadFont } from './lib/ttf.mjs'
import { wordmarkLayers } from './lib/wordmark.mjs'

export const TAGLINE = 'See what every Claude Code call costs, then spend less of it.'
const OUT = join(ROOT, 'assets', 'brand')

// --- wordmark: 720 x 160, transparent, centred -----------------------------------------------------
const wordmarkSvg = theme => {
  const T = THEME[theme]
  const xh = 87.5 // 160 tall canvas: t top to tick bottom is 1.6 x-heights
  const probe = wordmarkLayers({ x: 0, y: 0, xh, ink: T.ink, accent: T.accent })
  const x = (720 - probe.width) / 2
  const y = (160 - (probe.bottom - probe.top)) / 2 - probe.top
  const wm = wordmarkLayers({ x, y, xh, ink: T.ink, accent: T.accent })

  return svgDoc({ w: 720, h: 160, title: 'tare', body: paths(wm.layers) })
}

// --- hero: 1280 x 400 --------------------------------------------------------------------------------
// One motif: the status line the meter writes, with invented round demo figures, labelled as such.
const STATUS = [
  ['sonnet', 'ink'],
  [' · turn ', 'ink2'],
  ['$0.04', 'ink'],
  [' · session ', 'ink2'],
  ['$1.20', 'accent'],
  [' · cache ', 'ink2'],
  ['93%', 'ink'],
  [' · 5h window ', 'ink2'],
  ['18%', 'ink'],
]

const heroSvg = theme => {
  const T = THEME[theme]
  const wm = wordmarkLayers({ x: 96, y: 84, xh: 110, ink: T.ink, accent: T.accent })
  const spans = STATUS.map(([s, k]) => `<tspan fill="${T[k]}">${esc(s)}</tspan>`).join('')
  const body = [
    `<rect x="0.5" y="0.5" width="1279" height="399" rx="24" fill="${T.bg}" stroke="${T.line}"/>`,
    paths(wm.layers),
    `<text x="96" y="284" font-family="${SANS}" font-size="30" fill="${T.ink2}">${esc(TAGLINE)}</text>`,
    `<rect x="96" y="310" width="1088" height="46" rx="12" fill="${T.strip}"/>`,
    `<text x="120" y="339" font-family="${MONO}" font-size="18" xml:space="preserve">${spans}</text>`,
    `<text x="1160" y="338" text-anchor="end" font-family="${SANS}" font-size="15" fill="${T.ink2}">demo figures</text>`,
  ].join('\n  ')

  return svgDoc({ w: 1280, h: 400, title: `tare: ${TAGLINE}`, body })
}

// --- social card: 1280 x 640, dark, full bleed ---------------------------------------------------------
const CARD = { w: 1280, h: 640, theme: 'dark', xh: 128, wx: 96, wy: 189, tagSize: 42, tagLines: ['See what every Claude Code call costs,', 'then spend less of it.'], tagY: [423, 477] }
// The ten icons in one row per level (3 / 4 / 3), each row centred on the widest.
const grid = () => {
  const size = 60
  const gap = 18
  const rows = LEVEL_ORDER.map(lv => FEATURES.filter(f => f.level === lv))
  const widest = Math.max(...rows.map(r => r.length))
  const span = n => n * size + (n - 1) * gap
  const x0 = CARD.w - 96 - span(widest)
  const y0 = (CARD.h - span(rows.length)) / 2

  return rows.flatMap((r, k) =>
    r.map((f, i) => ({ name: f.name, x: x0 + (span(widest) - span(r.length)) / 2 + i * (size + gap), y: y0 + k * (size + gap), s: size / 100 })),
  )
}

const cardLayers = () => {
  const T = THEME[CARD.theme]
  const wm = wordmarkLayers({ x: CARD.wx, y: CARD.wy, xh: CARD.xh, ink: T.ink, accent: T.accent })
  const tiles = grid().flatMap(g => tileLayers(g.name).map(([c, col, op]) => [transform(c, { s: g.s, dx: g.x, dy: g.y }), col, op]))

  return { T, layers: [[[orient(rect(0, 0, CARD.w, CARD.h))], T.bg, 1], ...wm.layers, ...tiles] }
}

const cardSvg = () => {
  const { T, layers } = cardLayers()
  const text = CARD.tagLines
    .map((l, i) => `<text x="${CARD.wx}" y="${CARD.tagY[i]}" font-family="${SANS}" font-size="${CARD.tagSize}" fill="${T.ink2}">${esc(l)}</text>`)
    .join('\n  ')

  return svgDoc({ w: CARD.w, h: CARD.h, title: `tare: ${TAGLINE}`, body: `${paths(layers)}\n  ${text}` })
}

const cardPng = () => {
  const { T, layers } = cardLayers()
  const cv = canvas(CARD.w, CARD.h)
  for (const [c, col, op] of layers) fill(cv, c, col, op)
  const path = findFont('regular')
  if (path === undefined) console.warn('no system sans found: social-card.png carries the wordmark and icons only')
  else {
    const font = loadFont(path)
    CARD.tagLines.forEach((l, i) => fill(cv, font.text(l, CARD.tagSize, CARD.wx, CARD.tagY[i]).contours, T.ink2))
  }

  return png(cv)
}

const main = () => {
  for (const theme of ['light', 'dark']) {
    write(join(OUT, `wordmark-${theme}.svg`), wordmarkSvg(theme))
    write(join(OUT, `hero-${theme}.svg`), heroSvg(theme))
  }
  write(join(OUT, 'social-card.svg'), cardSvg())
  write(join(OUT, 'social-card.png'), cardPng())
  console.log('wrote assets/brand/: wordmark-light/dark.svg, hero-light/dark.svg, social-card.svg, social-card.png')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main()

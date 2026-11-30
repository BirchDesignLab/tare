// Draws each feature's banner: docs/features/assets/<feature>/banner-light.svg and banner-dark.svg
// (1280 x 240). The icon tile at left on its level colour, the feature name, its level as plain text,
// its one-line promise and a small tare wordmark at right.
// Promise lines live in the FEATURES table in scripts/brand/lib/palette.mjs (60 characters at most).
// "-light" is for light pages (dark ink), "-dark" for dark pages.
// Usage: node scripts/brand/make-banners.mjs [--only <name>]
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tileLayers } from './lib/icons.mjs'
import { FEATURES, featureDir, LEVELS, SANS, THEME } from './lib/palette.mjs'
import { esc, paths, svgDoc, write } from './lib/svg.mjs'
import { wordmarkLayers } from './lib/wordmark.mjs'

const W = 1280
const H = 240

export const bannerSvg = (feature, theme) => {
  const T = THEME[theme]
  const L = LEVELS[feature.level]
  const tile = paths(tileLayers(feature.name), { s: 1.44, dx: 48, dy: 48 })
  const probe = wordmarkLayers({ x: 0, y: 0, xh: 30, ink: T.ink, accent: T.accent })
  const wm = wordmarkLayers({ x: W - 48 - probe.width, y: 172 - 30, xh: 30, ink: T.ink, accent: T.accent })
  const body = [
    `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="20" fill="${T.bg}" stroke="${T.line}"/>`,
    tile,
    `<text x="232" y="122" font-family="${SANS}" font-size="56" font-weight="600" fill="${T.ink}">${esc(feature.name)}<tspan dx="20" font-size="24" font-weight="600" fill="${L[theme]}">${esc(L.name)}</tspan></text>`,
    `<text x="232" y="172" font-family="${SANS}" font-size="26" fill="${T.ink2}">${esc(feature.promise)}</text>`,
    paths(wm.layers),
  ].join('\n  ')

  return svgDoc({ w: W, h: H, title: `${feature.name} (tare ${L.name}): ${feature.promise}`, body })
}

const main = () => {
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined
  for (const f of FEATURES) {
    if (only !== undefined && f.name !== only) continue
    for (const theme of ['light', 'dark']) write(join(featureDir(f.name), `banner-${theme}.svg`), bannerSvg(f, theme))
    console.log(`wrote docs/features/assets/${f.name}/banner-light.svg, banner-dark.svg`)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main()

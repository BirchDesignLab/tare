// Draws the icons: one per feature at docs/features/assets/<feature>/icon.svg and icon.png (512 px), and
// the Tare mark as the plugin icon (tare/.claude-plugin/icon.svg, icon.png) and as assets/brand/mark.svg.
// Why: `claude plugin validate` warns ICON_MISSING, and one drawn family keeps the features recognisable.
// Glyphs and tile colours live in lib/icons.mjs, the mark in lib/mark.mjs; see scripts/brand/README.md.
// No dependencies: shapes are polygons, rasterised by lib/raster.mjs and written with node:zlib.
// Usage: node scripts/brand/make-icons.mjs [--only <feature>]
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { transform } from './lib/geom.mjs'
import { tileLayers } from './lib/icons.mjs'
import { markLayers } from './lib/mark.mjs'
import { FEATURES, featureDir, ROOT } from './lib/palette.mjs'
import { canvas, fill, png } from './lib/raster.mjs'
import { paths, svgDoc, write } from './lib/svg.mjs'

const SIZE = 512

export const layersPng = (layers, size = SIZE) => {
  const cv = canvas(size, size)
  for (const [contours, colour, opacity] of layers) fill(cv, transform(contours, { s: size / 100 }), colour, opacity)

  return png(cv)
}

const layersSvg = (layers, title) => svgDoc({ w: 100, h: 100, width: SIZE, height: SIZE, title, body: paths(layers) })

const main = () => {
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined
  for (const f of FEATURES) {
    if (only !== undefined && f.name !== only) continue
    const dir = featureDir(f.name)
    write(join(dir, 'icon.svg'), layersSvg(tileLayers(f.name), `${f.name} icon`))
    write(join(dir, 'icon.png'), layersPng(tileLayers(f.name)))
    console.log(`wrote docs/features/assets/${f.name}/icon.svg, icon.png`)
  }
  if (only !== undefined) return
  const mark = markLayers()
  write(join(ROOT, 'tare', '.claude-plugin', 'icon.svg'), layersSvg(mark, 'tare'))
  write(join(ROOT, 'tare', '.claude-plugin', 'icon.png'), layersPng(mark))
  write(join(ROOT, 'assets', 'brand', 'mark.svg'), layersSvg(mark, 'tare'))
  console.log('wrote tare/.claude-plugin/icon.svg, icon.png and assets/brand/mark.svg')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main()

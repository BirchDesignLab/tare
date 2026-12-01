// The Tare mark: the wordmark's lowercase t standing on the amber tare bar, on the dark ink tile.
// The t is the wordmark's letter a step heavier (stem 22, horizontals 17) so it holds at 28 px; the bar is
// the wordmark's tick, widened so it reads as the scale the letter stands on. Same 100-unit tile as the icons.
import { bounds, orient, ring, rrect, transform } from './geom.mjs'
import { TILE_RADIUS } from './icons.mjs'
import { MARK_EDGE, THEME } from './palette.mjs'
import { t } from './wordmark.mjs'

const INK_TILE = THEME.dark.bg // #0E1116
const LETTER = THEME.dark.ink
const BAR = THEME.dark.accent
// The ink tile is all but GitHub's dark page colour, so a hairline at its edge says where the tile ends.
const EDGE_WIDTH = 2.5

// Layers in 100-unit space. tile: false gives the glyph alone, for placing on a page.
export const markLayers = ({ tile = true } = {}) => {
  const V = 22
  const letter = t(0, { v: V, h: 17 }).contours.map(c => orient(c))
  const b = bounds(letter)
  // wordmark units: as in the wordmark, the bar sits a stem plus two below the baseline (y 100)
  const barW = 64
  const bar = [orient(rrect(b.x0 + b.w / 2 - barW / 2, 100 + V + 2, barW, 11, 3))]
  const all = bounds([...letter, ...bar])
  const s = 72 / all.h
  const xf = { s, dx: 50 - (all.x0 + all.w / 2) * s, dy: 50 - (all.y0 + all.h / 2) * s }
  const layers = tile
    ? [
        [[orient(rrect(0, 0, 100, 100, TILE_RADIUS))], INK_TILE, 1],
        [ring(rrect(0, 0, 100, 100, TILE_RADIUS), rrect(EDGE_WIDTH, EDGE_WIDTH, 100 - 2 * EDGE_WIDTH, 100 - 2 * EDGE_WIDTH, TILE_RADIUS - EDGE_WIDTH)), MARK_EDGE, 1],
      ]
    : []
  layers.push([transform(letter, xf), LETTER, 1], [transform(bar, xf), BAR, 1])

  return layers
}

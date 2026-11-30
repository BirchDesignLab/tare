// The icon family: one glyph per feature on a 100-unit grid, kept inside 20-80, drawn from 2-6 rounded
// rectangles, arcs or rounded polygons. One metaphor each; the tile colour says the level.
// A part may carry `opacity` (drawn in the glyph colour, faded) or `knock: true` (drawn in the tile colour,
// a cut through the glyph).
import { arcStroke, circle, orient, rotate, roundPoly, rrect } from './geom.mjs'
import { FEATURES, GLYPH, LEVELS } from './palette.mjs'

const part = (contours, extra = {}) => ({ contours: contours.map(c => orient(c)), ...extra })
const deg = d => (d * Math.PI) / 180

// A bandage: a capsule laid at 45 degrees with its pad in the middle.
const BAND = rotate([rrect(20, 38, 60, 24, 12)], -45)
const PAD = rotate([rrect(40, 43, 20, 14, 2.5)], -45)

export const GLYPHS = {
  // core
  // three rising meter bars
  'usage-meter': [part([rrect(22, 58, 14, 20, 3), rrect(43, 42, 14, 36, 3), rrect(64, 26, 14, 52, 3)])],
  // a gate: two posts, two rails
  'lean-gate': [part([rrect(22, 20, 10, 60, 3), rrect(68, 20, 10, 60, 3), rrect(32, 34, 36, 8, 2), rrect(32, 56, 36, 8, 2)])],
  // stacked tiers
  'tiering-guard': [part([rrect(38, 22, 24, 12, 3), rrect(28, 44, 44, 12, 3), rrect(18, 66, 64, 12, 3)])],

  // flow
  // a scope: a ring open at one corner, a blip in the gap, the centre
  radar: [part(arcStroke(50, 50, 25.5, 9, deg(-10), deg(260))), part([circle(50, 50, 7.5), circle(68, 32, 7.5)])],
  // a bandage: small fixes for small hurts
  papercut: [part(BAND), part(PAD, { knock: true }), part(PAD, { opacity: 0.45 })],
  // a solid square over its faded offset copy
  'shadow-undo': [part([rrect(38, 20, 42, 42, 6)], { opacity: 0.4 }), part([rrect(20, 38, 42, 42, 6)])],
  // the old session faded, a forward arrow, the new session solid
  handoff: [
    part([rrect(20, 24, 11, 52, 4)], { opacity: 0.45 }),
    part([rrect(35, 45, 16, 10, 2), roundPoly([[47, 33], [64, 50], [47, 67]], 2.5), rrect(69, 24, 11, 52, 4)]),
  ],

  // fleet
  // three stacked trays
  'inbox-batcher': [22, 43, 64].map(y => part([rrect(20, y + 8, 60, 6, 3), rrect(20, y, 7, 14, 3), rrect(73, y, 7, 14, 3)])),
  // three lanes, each with a session at its own point
  'fleet-skills': [
    part([rrect(24, 20, 8, 60, 4), rrect(46, 20, 8, 60, 4), rrect(68, 20, 8, 60, 4), rrect(20, 28, 16, 12, 6), rrect(42, 50, 16, 12, 6), rrect(64, 38, 16, 12, 6)]),
  ],
  // a step ladder of four treads
  sdd: [part([rrect(20, 68, 24, 10, 3), rrect(32, 54, 24, 10, 3), rrect(44, 40, 24, 10, 3), rrect(56, 26, 24, 10, 3)])],
}

for (const f of FEATURES) if (GLYPHS[f.name] === undefined) throw new Error(`no glyph for ${f.name}`)

export const TILE_RADIUS = 18
export const levelOf = name => FEATURES.find(f => f.name === name).level
export const tileColour = name => LEVELS[levelOf(name)].tile

// Paint order for a tile: [contours, colour, opacity] in 100-unit space.
export const tileLayers = (name, { tile = true } = {}) => {
  const bg = tileColour(name)
  const layers = tile ? [[[orient(rrect(0, 0, 100, 100, TILE_RADIUS))], bg, 1]] : []
  for (const p of GLYPHS[name]) layers.push([p.contours, p.knock ? bg : GLYPH, p.opacity ?? 1])

  return layers
}

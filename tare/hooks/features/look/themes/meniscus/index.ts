// Meniscus: the window is the glass, the liquid its context, Viridian its color. The level is the context against the
// etched 300k line; the color is the cache (green while it is warm, sage-grey cooling, ice blue and frosted when cold).
//   palette.ts  the colors, the scene's inks   scene.ts  the backdrop for a state
//   sound.ts    the ThemeSound by warmth       style.ts  the message style (the specimen label)
// The contract is ../README.md.

import type { ThemeSetArgs } from 'claude-code'

import { makeColors } from '../../make-colors.js'
import { altText } from '../../text'
import type { BackdropSurface, LookState, LookTheme, Mode, Palette } from '../../types'
import { COOLING_MS } from '../../types'
import { DEFINITION, MESSAGE_COLORS } from './palette'
import { gauge } from './gauge'
import { buildScene } from './scene'
import { soundFor } from './sound'
import { styleOf } from './style'

const LIGHT: Palette = {
  ground: '#e4eae8',
  card: '#ecf1ef',
  ink: '#13201d',
  inkSoft: '#34433f',
  inkMuted: '#52615c',
  hair: '#c9d3d0',
  accent: '#3a679e',
  warm: '#0c6f53',
  cooling: '#51695f',
  cold: '#2a6890',
  danger: '#b8382f',
  good: '#3d7230',
}

const DARK: Palette = {
  ground: '#0b1315',
  card: '#111b1e',
  ink: '#e6efed',
  inkSoft: '#b9c7c4',
  inkMuted: '#8d9d99',
  hair: '#2c3b3f',
  accent: '#7aa4dc',
  warm: '#3ccf9f',
  cooling: '#a7bdb5',
  cold: '#93c2dc',
  danger: '#ef6f63',
  good: '#8fc47a',
}

/** Hex for Tare's own trees while Meniscus shows. */
const palette = (mode: Mode): Palette => (mode === 'light' ? LIGHT : DARK)

let colors: ThemeSetArgs['colors']

/** Both modes through `makeColors`, once, with the message colors it does not take added after it. */
const colorsOf = (): ThemeSetArgs['colors'] => {
  if (colors === undefined) {
    const theme = makeColors(DEFINITION).theme

    colors = { ...theme, inputs: { light: { ...theme.inputs.light, ...MESSAGE_COLORS.light }, dark: { ...theme.inputs.dark, ...MESSAGE_COLORS.dark } } }
  }

  return colors
}

// Panels frosted over the scene (blur 18, .74). Sound follows the cache: ambience while it is warm or cooling, silence once
// it is cold. The line crossed changes nothing in the room (no drone past the line).
const themeArgs = (state: LookState): ThemeSetArgs => ({
  colors: colorsOf(),
  backdrop: { scene: 'meniscus', glass: { blur: 18, opacity: 0.74 } },
  sound: soundFor(state.warmth === 'cold'),
  style: styleOf(),
})

/** The cooling window in minutes: the state's own (`coolingMs`, from the cache's TTL) where it carries one, else a 1h cache's 10. */
const windowOf = (state: LookState): number => ((state as LookState & { coolingMs?: number }).coolingMs ?? COOLING_MS) / 60_000

const backdrop = (state: LookState, _surface: BackdropSurface) => ({
  type: 'Svg' as const,
  props: {
    source: buildScene({ k: state.ctx / 1000, warmth: state.warmth, mins: state.warmth === 'cold' ? 0 : state.minutesToCold, window: windowOf(state) }),
    alt: altText(state),
  },
})

export const meniscus: LookTheme = {
  id: 'meniscus',
  title: 'Meniscus',
  blurb: 'The window is the glass: the level rises to the etched line, the color is the cache.',
  palette,
  themeArgs,
  backdrop,
  gauge,
}

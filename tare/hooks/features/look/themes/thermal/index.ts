// Thermal: a thermal camera by night, thermal paper by day. The theme contract is ../README.md.
//   colors.ts  the palette and makeColors      scene.ts  the backdrop for a state
//   sound.ts   the ThemeSound by warmth        style.ts  the message style (the bubble's heat edge)

import type { ThemeSetArgs } from 'claude-code'

import type { LookState, LookTheme } from '../../types'
import { colorsOf, paletteOf } from './colors'
import { gauge } from './gauge'
import { backdrop } from './scene'
import { soundOf } from './sound'
import { styleOf } from './style'

// A scene named by the id, frosted panels at 0.9 so words stay readable over it; sound follows the cache (silent when cold).
const themeArgs = (state: LookState): ThemeSetArgs => ({
  colors: colorsOf(),
  backdrop: { scene: 'thermal', glass: { blur: 12, opacity: 0.9 } },
  sound: soundOf(state),
  style: styleOf(),
})

export const thermal: LookTheme = {
  id: 'thermal',
  title: 'Thermal',
  blurb: 'A thermal camera by night, thermal paper by day: heat shows the cache cooling.',
  palette: paletteOf,
  themeArgs,
  backdrop,
  gauge,
}

// Thermal: thermal paper by day, a camera by night. STUB: a neutral palette, a still color ground, no sound, no style, and a quiet plain scene.
// Fill in this folder only. The contract is ../README.md; tests/look/themes.test.ts runs it against this theme.

import type { ThemeSetArgs } from 'claude-code'

import { makeColors } from '../../make-colors.js'
import { altText } from '../../text'
import type { BackdropSurface, LookState, LookTheme, Mode, Palette } from '../../types'

const LIGHT: Palette = {
  ground: '#f2f2f0',
  card: '#fafaf8',
  ink: '#1c1c1a',
  inkSoft: '#3d3d3a',
  inkMuted: '#5c5c58',
  hair: '#cfcfca',
  accent: '#2f5d8c',
  warm: '#a86f14',
  cooling: '#6a7f8f',
  cold: '#4f6f8c',
  danger: '#b3392f',
  good: '#4e7d3a',
}

const DARK: Palette = {
  ground: '#161614',
  card: '#1f1f1d',
  ink: '#ecece8',
  inkSoft: '#c9c9c3',
  inkMuted: '#a3a39c',
  hair: '#3a3a36',
  accent: '#7fa6d1',
  warm: '#d9a441',
  cooling: '#9fb3c2',
  cold: '#8fb4d9',
  danger: '#e0574a',
  good: '#8fbf7a',
}

const palette = (mode: Mode): Palette => (mode === 'light' ? LIGHT : DARK)

let colors: ThemeSetArgs['colors']

/** The same two palettes through `makeColors`, once. */
const colorsOf = (): ThemeSetArgs['colors'] => {
  colors ??= makeColors({
    label: 'Thermal',
    roles: { accent: LIGHT.accent, danger: LIGHT.danger, success: LIGHT.good, warning: LIGHT.warm, pro: '#6d4f94' },
    light: {
      gray: {
        anchors: {
          'surface-0': LIGHT.ground,
          'surface-1': LIGHT.card,
          'surface-2': LIGHT.card,
          'text-primary': LIGHT.ink,
          'text-secondary': LIGHT.inkSoft,
          'text-muted': LIGHT.inkMuted,
        },
      },
    },
    dark: {
      roles: { accent: DARK.accent, danger: DARK.danger, success: DARK.good, warning: DARK.warm },
      gray: {
        anchors: {
          'surface-0': DARK.ground,
          'surface-1': DARK.card,
          'surface-2': DARK.card,
          'surface-3': DARK.card,
          'text-primary': DARK.ink,
          'text-secondary': DARK.inkSoft,
          'text-muted': DARK.inkMuted,
        },
      },
    },
  }).theme

  return colors
}

// A still ground, no scene: nothing moves, nothing is drawn by `backdrop` below until a scene is named here.
const themeArgs = (_state: LookState): ThemeSetArgs => ({ colors: colorsOf(), backdrop: { color: 'surface-0' } })

// Percent geometry, no `slice`: a finished still frame. The words are the Svg's `alt`.
const backdrop = (state: LookState, _surface: BackdropSurface) => ({
  type: 'Svg' as const,
  props: {
    source: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="${palette(state.mode).ground}"/></svg>`,
    alt: altText(state),
  },
})

export const thermal: LookTheme = {
  id: 'thermal',
  title: 'Thermal',
  blurb: 'A thermal camera by night, thermal paper by day: heat shows the cache cooling.',
  palette,
  themeArgs,
  backdrop,
}

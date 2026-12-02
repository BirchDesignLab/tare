// Thermal's colors: the palette Tare's own trees draw in, and the same colors through `makeColors` (round-3/thermal/theme.md).
// Night is the camera (violet-black, a heat ramp), day is thermal paper (warm paper, ink, one red).
//
// Run through `makeColors` and `checkColors`, the theme has no "Desktop won't paint" line. What was changed from the
// designer's sheet, which was never run: nothing needed nudging for that check. One thing was added on purpose: by
// day the accent and pro roles take a dark fill shade, so `fill-accent` is a sepia ink and `fill-pro` an ink instead of
// the light, washed tones the default fill shade gives (the message stripe in `style.ts` names those fills).

import type { ThemeSetArgs } from 'claude-code'

import { makeColors } from '../../make-colors.js'
import type { Mode, Palette } from '../../types'

const DAY: Palette = {
  ground: '#e4ddcf',
  card: '#f6f2ea',
  ink: '#1b1916',
  inkSoft: '#46413a',
  inkMuted: '#625b50',
  hair: '#c3b8a4',
  // due action: red ink, the one color on the page
  accent: '#c4321c',
  // print density: dark when warm, fading as the cache cools and goes cold
  warm: '#1b1916',
  cooling: '#6f675a',
  cold: '#a39a88',
  danger: '#c4321c',
  good: '#2f7a4f',
}

const NIGHT: Palette = {
  ground: '#0b0912',
  card: '#1a1624',
  ink: '#f3eef8',
  inkSoft: '#c6bdd4',
  inkMuted: '#9a91ad',
  hair: '#3a3152',
  accent: '#ff7a3c',
  warm: '#ffb02e',
  cooling: '#c0707c',
  cold: '#5f8fb0',
  danger: '#ff4d6d',
  good: '#4fd8a4',
}

export const paletteOf = (mode: Mode): Palette => (mode === 'light' ? DAY : NIGHT)

/** The theme's colors for `makeColors`. */
export const DEFINITION: Parameters<typeof makeColors>[0] = {
  label: 'Thermal',
  // day roles; night overrides below
  roles: { accent: '#5a4632', danger: '#c4321c', success: '#2f7a4f', warning: '#a86a12', pro: '#5a4a7a' },
  light: {
    roles: { accent: { seed: '#5a4632', fillShade: 700 }, pro: { seed: '#1b1916', fillShade: 800 } },
    gray: {
      anchors: {
        'surface-0': '#e4ddcf',
        'surface-1': '#ece6da',
        'surface-2': '#f6f2ea',
        'surface-3': '#f6f2ea',
        'text-primary': '#1b1916',
        'text-secondary': '#46413a',
        'text-muted': '#625b50',
      },
    },
  },
  dark: {
    roles: { accent: '#ff7a3c', danger: '#ff4d6d', success: '#4fd8a4', warning: '#ffb627', pro: '#8a3cc8' },
    gray: {
      anchors: {
        'surface-0': '#0b0912',
        'surface-1': '#13101b',
        'surface-2': '#1a1624',
        'surface-3': '#1f1a2a',
        'text-primary': '#f3eef8',
        'text-secondary': '#c6bdd4',
        'text-muted': '#9a91ad',
      },
    },
  },
}

let colors: ThemeSetArgs['colors']

/** Built once: the same two modes the palette describes. */
export const colorsOf = (): ThemeSetArgs['colors'] => (colors ??= makeColors(DEFINITION).theme)

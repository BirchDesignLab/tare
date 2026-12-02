// Balance's colors: brass on black lacquer by night, blued steel on white enamel by day, one red for the line.
// One source for makeColors (the app's own surfaces), the scene's inks, and the hex Tare's own trees take.

import type { Mode, Palette } from '../../types'

/** The definition `makeColors` is given: no "Desktop won't paint" lines (checked in tests/look/balance.test.ts). */
export const DEFINITION = {
  label: 'Balance',
  roles: { accent: '#b8893a', danger: '#c0392e', success: '#5f8a4a', warning: '#c98a1e', pro: '#7d64b0' },
  light: {
    // white enamel, black engraving, blued steel
    gray: {
      anchors: {
        'surface-0': '#e9e5dc',
        'surface-1': '#f3f0e9',
        'surface-2': '#fbf9f4',
        'surface-3': '#fbf9f4',
        'text-primary': '#16130e',
        'text-secondary': '#3d372d',
        'text-muted': '#5c5548',
      },
    },
    roles: { accent: '#2b4f8e', danger: '#a3261d', success: '#2f6b3d', warning: '#8f5c0c', pro: '#5b4a96' },
  },
  dark: {
    // black lacquer and brass
    gray: {
      anchors: {
        'surface-0': '#0b0a08',
        'surface-1': '#13110d',
        'surface-2': '#1a1712',
        'surface-3': '#211d17',
        'text-primary': '#f0e7d3',
        'text-secondary': '#cbbfa5',
        'text-muted': '#a3967d',
      },
    },
    roles: { accent: '#d4ac62', danger: '#e0574a', success: '#8fbf7a', warning: '#e0a24a', pro: '#a98bd6' },
  },
}

/** The instrument inks the scene draws with (it follows the app's mode through CSS, so it carries both). */
export type Ink = { bg: string; bg2: string; eng: string; fine: string; ndl: string; red: string; lamp: string; cold: string; text: string; mut: string; line: string }

export const INK: Record<Mode, Ink> = {
  dark: { bg: '#0b0a08', bg2: '#16120c', eng: '#a68a55', fine: '#6d5a38', ndl: '#e2c27f', red: '#d64a3d', lamp: '#e8a94a', cold: '#5f86a8', text: '#f0e7d3', mut: '#a3967d', line: '#2e281e' },
  light: { bg: '#e9e5dc', bg2: '#f6f3ec', eng: '#2a2620', fine: '#9a9284', ndl: '#2b4f8e', red: '#a3261d', lamp: '#f2cf7e', cold: '#7f9cb8', text: '#16130e', mut: '#5c5548', line: '#d3ccbd' },
}

const LIGHT: Palette = {
  ground: '#e9e5dc',
  card: '#f3f0e9',
  ink: '#16130e',
  inkSoft: '#3d372d',
  inkMuted: '#5c5548',
  hair: '#d3ccbd',
  accent: '#2b4f8e',
  warm: '#8f5c0c',
  cooling: '#5d6f82',
  cold: '#4a6a8a',
  danger: '#a3261d',
  good: '#2f6b3d',
}

const DARK: Palette = {
  ground: '#0b0a08',
  card: '#13110d',
  ink: '#f0e7d3',
  inkSoft: '#cbbfa5',
  inkMuted: '#a3967d',
  hair: '#2e281e',
  accent: '#d4ac62',
  warm: '#e0a24a',
  cooling: '#8d9aa0',
  cold: '#5f86a8',
  danger: '#e0574a',
  good: '#8fbf7a',
}

/** Hex for Tare's own trees while Balance shows. */
export const palette = (mode: Mode): Palette => (mode === 'light' ? LIGHT : DARK)

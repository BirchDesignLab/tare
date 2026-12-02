// Meniscus's colors: the window is the glass, Viridian the liquid. Cool mineral grounds, one green that belongs to the
// liquid alone, red for the 300k line. One source for makeColors (the app's own surfaces), the scene's inks, and the
// hex Tare's own trees take. The liquid is round-3/meniscus-colors option 1, Viridian (it replaced the amber).

import type { Mode, Palette } from '../../types'

/** The definition `makeColors` is given: no "Desktop won't paint" lines (checked in tests/look/meniscus.test.ts). */
export const DEFINITION = {
  label: 'Meniscus',
  // Viridian belongs to the liquid alone: the accent is a steel blue and success a yellower leaf green.
  roles: { accent: '#3a679e', danger: '#c4433a', success: '#4c8a3a', warning: '#b7780f', pro: '#7556b8' },
  light: {
    gray: {
      anchors: {
        'surface-0': '#e4eae8',
        'surface-1': '#ecf1ef',
        'surface-2': '#f5f8f7',
        'surface-3': '#f5f8f7',
        'text-primary': '#13201d',
        'text-secondary': '#34433f',
        'text-muted': '#52615c',
      },
    },
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#0b1315',
        'surface-1': '#111b1e',
        'surface-2': '#162225',
        'surface-3': '#1b292c',
        'text-primary': '#e6efed',
        'text-secondary': '#b9c7c4',
        'text-muted': '#8d9d99',
      },
    },
  },
}

/** Message colors makeColors does not take: added to `colors.inputs` after it (look.md, "Style"). */
export const MESSAGE_COLORS = {
  light: { 'bg-user-message': '#f5fbf8', 'bg-assistant-message': '#f7faf9' },
  dark: { 'bg-user-message': '#1b2a27', 'bg-assistant-message': '#142023' },
} as const

/** One liquid state: three gradient stops with their opacities, the meniscus line and bubble ink, the bright rim, the caustic glow. */
export type Liquid = { l0: string; l1: string; l2: string; o0: number; o1: number; o2: number; men: string; hl: string; ca: string }

export type Ink = {
  bg: string
  base: string
  glint: string
  glintOp: number
  tick: string
  red: string
  over: string
  overOp: number
  hatch: string
  frost: string
  frostOp: number
  crystal: string
  crystalOp: number
  warm: Liquid
  cooling: Liquid
  cold: Liquid
}

/**
 * The scene's inks (it follows the app's mode through CSS, so it carries both). The liquid is Viridian: mineral green
 * while warm, sage-grey while cooling, ice blue when cold. The red layer above the line is heavier than the amber
 * design had (.8 and .66 for .62 and .5) so red over green stays red, not brown.
 */
export const INK: Record<Mode, Ink> = {
  light: {
    bg: '#e4eae8',
    base: '#a9b7b3',
    glint: '#ffffff',
    glintOp: 0.55,
    tick: '#55645f',
    red: '#c4433a',
    over: '#c9463c',
    overOp: 0.8,
    hatch: '#9c2f27',
    frost: '#ffffff',
    frostOp: 0.92,
    crystal: '#6fa3c0',
    crystalOp: 0.7,
    warm: { l0: '#58cfa8', l1: '#26ad86', l2: '#0f8566', o0: 0.78, o1: 0.66, o2: 0.8, men: '#08573f', hl: '#e3fbf2', ca: '#effdf8' },
    cooling: { l0: '#b2c9c0', l1: '#98b2a9', l2: '#79938a', o0: 0.78, o1: 0.66, o2: 0.8, men: '#42574f', hl: '#f2f7f5', ca: '#fbfdfc' },
    cold: { l0: '#bcdaea', l1: '#a0c8df', l2: '#7fb0cd', o0: 0.75, o1: 0.62, o2: 0.78, men: '#346f96', hl: '#f3fbff', ca: '#ffffff' },
  },
  dark: {
    bg: '#0b1315',
    base: '#2a3a3e',
    glint: '#cfe3e0',
    glintOp: 0.09,
    tick: '#7c8d89',
    red: '#e2584c',
    over: '#e2584c',
    overOp: 0.66,
    hatch: '#ff9d92',
    frost: '#d4ebf7',
    frostOp: 0.3,
    crystal: '#bfe2f3',
    crystalOp: 0.45,
    warm: { l0: '#4fdcae', l1: '#1fb487', l2: '#0a5c45', o0: 0.7, o1: 0.56, o2: 0.72, men: '#9ff0d2', hl: '#9ff0d2', ca: '#b3f5dd' },
    cooling: { l0: '#a7bdb5', l1: '#829891', l2: '#435550', o0: 0.66, o1: 0.52, o2: 0.68, men: '#d2e0db', hl: '#d2e0db', ca: '#dde8e4' },
    cold: { l0: '#93c2dc', l1: '#6c9dbd', l2: '#3c6079', o0: 0.66, o1: 0.52, o2: 0.7, men: '#d2ecf9', hl: '#d2ecf9', ca: '#e2f3fb' },
  },
}

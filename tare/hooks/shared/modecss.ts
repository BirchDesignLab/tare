// Mode-correct colors for a drawn tree. A hook cannot read the app's light or dark mode, so an Svg carries both: the
// palette of each mode goes into the Svg's own <style>, the dark one under `@media (prefers-color-scheme: dark)`, and
// the elements take classes (`f-ink`, `s-hair`, ...). Box and Text take ThemeKeys instead, which follow the app.
//
//   const css = paletteCss(look.modes ?? NEUTRAL)     // `activeLook($).modes`, null when no look of Tare's shows
//   `<svg ...><style>${css}</style><rect class="f-accent"/><line class="s-hair"/></svg>`
//
// `f-<key>` sets fill, `s-<key>` stroke, for every key of a Palette.

import type { Palette } from '../features/look/types'

export type PalettePair = { readonly light: Palette; readonly dark: Palette }

const KEYS: readonly (keyof Palette)[] = ['ground', 'card', 'ink', 'inkSoft', 'inkMuted', 'hair', 'accent', 'warm', 'cooling', 'cold', 'danger', 'good']

const rules = (p: Palette): string =>
  [...KEYS, ...(p.free === undefined ? [] : (['free'] as const))].map(key => `.f-${key}{fill:${p[key]}}.s-${key}{stroke:${p[key]}}`).join('')

/** The style text for an Svg: the light palette, then the dark one under the media query. */
export const paletteCss = (pair: PalettePair): string => `${rules(pair.light)}@media (prefers-color-scheme: dark){${rules(pair.dark)}}`

/** What an Svg of Tare's uses while no look of Tare's shows: neutral grays and a red that stays red. */
export const NEUTRAL: PalettePair = {
  light: {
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
  },
  dark: {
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
  },
}

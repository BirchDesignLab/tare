// The one way other features read the look: which look Tare is showing, its palette for Tare's own drawn trees, the
// state the themes draw from, and the look's own resting gauge. Import from here; never read the `lookState` or
// `lookShowing` keys yourself.
//
//   import { activeLook, lookState, themeGauge } from '../look/active'
//
//   const { id, modes } = await activeLook($)           // in a ui.render hook, so it redraws when the look changes
//   const gauge = await themeGauge($, { ...(await lookState($)), ctx, calls })   // the look's gauge Svg, or null
//
// Box and Text always take ThemeKeys ('text', 'subtle', 'warning', ...): they follow the app's mode and, under a look,
// the look's own colors. A hook cannot read the mode, so a palette hex in a Box or Text is one mode's color and can be
// near-invisible in the other; do not put `palette` there. `palette` and `modes` are for a drawn Svg alone: an Svg
// carries both modes in its own style (`paletteCss(modes ?? NEUTRAL)`, shared/modecss.ts).
//
// `id` is 'none' when no look of Tare's is showing: the person chose the app's own, another plugin's look stands (Tare
// never sets over it), or the surface draws no look (the terminal, editors). Then `palette` is null. A Look pane
// preview counts as showing.
//
// `themeGauge($, state)` is the band's resting gauge in the showing look's idiom (a theme's optional `gauge`, see
// themes/README.md): one Svg element with its width, height and alt set, to be placed where the shared ruler would go.
// It is null when no look shows, the look has no gauge of its own, or the look carries no modes: then draw the shared
// ruler (shared/gauge.ts). The caller passes the state with the exact `ctx` and `calls` (the published state lags the
// real figure by under 5k).
//
// All of these read `$.state`, so a render hook that calls them is redrawn when the value changes. They do not
// depend on the look feature's options: with usage-meter off the state is calm (nothing used, cache warm).

import { atom, read } from 'claude-code'
import type { EngineInterface, RenderElement } from 'claude-code'

import type { State } from './state'
import { themeOf } from './themes/index'
import { EMPTY_STATE } from './types'
import type { LookId, LookState, Mode, Palette } from './types'

const stateAtom = atom({ plugin: 'tare', key: 'lookState' } as const, null as State['lookState'])
const showingAtom = atom({ plugin: 'tare', key: 'lookShowing' } as const, { id: 'none', mode: 'dark' } as State['lookShowing'])

export type ActiveLook = {
  /** The look Tare is showing now: `balance`, `meniscus`, `thermal`, or `none`. */
  id: LookId
  mode: Mode
  /** Hex colors for Tare's own trees in `mode` (a guess: a hook cannot read the app's mode); null while `id` is `none`. */
  palette: Palette | null
  /**
   * The palette of both modes, null while `id` is `none`. A drawn tree that must be right in either mode (an Svg)
   * carries both: `paletteCss(look.modes ?? NEUTRAL)` (shared/modecss.ts) puts the dark one under
   * `@media (prefers-color-scheme: dark)`. See README.md, "Mode-correct colors".
   */
  modes: { light: Palette; dark: Palette } | null
}

/** The palette of a look in a mode; null for `none`. Pure. */
export const paletteOf = (id: LookId, mode: Mode): Palette | null => themeOf(id)?.palette(mode) ?? null

export async function activeLook($: EngineInterface): Promise<ActiveLook> {
  const { id, mode } = await read($, showingAtom)
  const light = paletteOf(id, 'light')
  const dark = paletteOf(id, 'dark')

  return { id, mode, palette: mode === 'light' ? light : dark, modes: light === null || dark === null ? null : { light, dark } }
}

/** The state every theme draws from: context, the 300k line, cache warmth. Published on steps; calm before the first. */
export async function lookState($: EngineInterface): Promise<LookState> {
  return (await read($, stateAtom)) ?? EMPTY_STATE
}

/** The gauge a look draws for `state` (both modes of its palette), or null for `none` or a look with no gauge of its own. Pure. */
export const gaugeOf = (id: LookId, state: LookState): RenderElement | null => {
  const theme = themeOf(id)
  const light = paletteOf(id, 'light')
  const dark = paletteOf(id, 'dark')
  if (theme?.gauge === undefined || light === null || dark === null) return null

  return theme.gauge(state, { light, dark })
}

/**
 * The showing look's own resting gauge for `state`, or null (no look of Tare's showing, or the look draws none of its own).
 * Pass the exact `ctx` and `calls`: `{ ...(await lookState($)), ctx, calls }`. Desktop and mobile only (an Svg).
 */
export async function themeGauge($: EngineInterface, state: LookState): Promise<RenderElement | null> {
  return gaugeOf((await read($, showingAtom)).id, state)
}

// The one way other features read the look: which look Tare is showing, its palette for Tare's own drawn trees, and
// the state the themes draw from. Import from here; never read the `lookState` or `lookShowing` keys yourself.
//
//   import { activeLook, lookState } from '../look/active'
//
//   const { id, palette } = await activeLook($)          // in a ui.render hook, so it redraws when the look changes
//   <Text color={palette?.ink ?? 'text'}>                // hex while a look shows, a ThemeKey ('text', 'subtle', ...) otherwise
//
// `id` is 'none' when no look of Tare's is showing: the person chose the app's own, another plugin's look stands (Tare
// never sets over it), or the surface draws no look (the terminal, editors). Then `palette` is null and a tree uses
// ThemeKeys, which follow whatever theme stands. A Look pane preview counts as showing.
//
// Both functions read `$.state`, so a render hook that calls them is redrawn when the value changes. They do not
// depend on the look feature's options: with usage-meter off the state is calm (nothing used, cache warm).

import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'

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

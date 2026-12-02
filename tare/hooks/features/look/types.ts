// The look feature's vocabulary: what the three themes and every surface that draws in a look share. Pure data and
// pure functions; nothing here takes `$`.

import type { RenderElement, ThemeSetArgs } from 'claude-code'

import type { PalettePair } from '../../shared/modecss'
import { LINE } from '../../shared/scale'

/** The looks a person can choose: `none` is the app's own. */
export type LookId = 'none' | 'balance' | 'meniscus' | 'thermal'
/** The looks Tare ships. */
export type ThemeId = Exclude<LookId, 'none'>

export const THEME_IDS: readonly ThemeId[] = ['balance', 'meniscus', 'thermal']
export const LOOK_IDS: readonly LookId[] = ['none', ...THEME_IDS]

export const isLookId = (value: unknown): value is LookId => typeof value === 'string' && (LOOK_IDS as readonly string[]).includes(value)
export const isThemeId = (value: unknown): value is ThemeId => typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value)

/** The one config row, as `/config` and `$.config.set` name it: `<plugin>.<field>`, the field is prefixed by the generator. */
export const LOOK_KEY = 'tare.lookTheme'

/** The mode a palette is asked for. A hook cannot read the app's own mode; see `LookState.mode`. */
export type Mode = 'light' | 'dark'

/** The shared scale: 0 to 400k tokens, the 300k line at 75%, an overflow mark beyond it (`shared/scale.ts` holds it). */
export { LINE, SCALE, coolingMs, fractionOf } from '../../shared/scale'
/** Context is published in steps of this many tokens: a backdrop redraws on a step, never on a timer. */
export const STEP = 5_000
/**
 * The cooling window of a 1h cache: its last 10 minutes. A 5m cache cools for its last 2 only: ask `coolingMs(ttl)`
 * (shared/scale.ts), which the band, BesidePrompt and `deriveState` all use. Thermal's cooling stage and the cold
 * price turn on there too.
 */
export const COOLING_MS = 10 * 60_000

export type Warmth = 'warm' | 'cooling' | 'cold'

/**
 * What every theme draws from. Built by `deriveState` from what usage-meter publishes in `$.state` (its `ledger`),
 * and republished in `$.state` as `lookState` when a step changes: a 5k step of context, a warmth change, the line
 * crossed. Nothing in it moves on a timer.
 */
export type LookState = {
  /** The main thread's context in tokens, as of the last step: it can lag the real figure by under 5k. 0 before a first call. */
  ctx: number
  /** The line: always 300k, on the shared 0-400k scale (`SCALE`). */
  line: typeof LINE
  /** Past the line (`ctx > LINE`). */
  over: boolean
  /** `warm` until the cache's last 10 minutes, `cooling` then, `cold` once its TTL has run out. `warm` while nothing is known. */
  warmth: Warmth
  /** Whole minutes until the cache is cold, rounded up, as of the last step; null while the TTL or the last call is unknown. */
  minutesToCold: number | null
  /** When the cache goes cold (ms since the epoch); null as above. Exact while `cooling`; while `warm` it can lag a call. */
  coldAt: number | null
  /**
   * The cooling window of this cache's TTL in ms (`coolingMs(ttl)`: 10 minutes of a 1h cache, 2 of a 5m one); absent while
   * the TTL is unknown. A scene animates its cooling stage from it, falling back to 10 minutes.
   */
  coolingMs?: number
  /** The last main-thread calls' contexts in tokens, newest last, up to 9: a backdrop's pips (their spacing is the pace). Absent before the meter has them. */
  calls?: number[]
  /** The mode to draw trees in. Hooks cannot read the app's mode, so this is `dark` unless the look's own `overrideColorScheme` says otherwise. */
  mode: Mode
}

/** A calm state: nothing used yet. */
export const EMPTY_STATE: LookState = { ctx: 0, line: LINE, over: false, warmth: 'warm', minutesToCold: null, coldAt: null, mode: 'dark' }

/**
 * The colors Tare's own drawn trees take from a look (hex, six digits): the same palette the theme gave `makeColors`,
 * so a Box, Text or Svg of Tare's matches the app around it. With no look showing a tree uses ThemeKeys instead.
 */
export type Palette = {
  /** The page. */
  ground: string
  /** Cards and chips on the page. */
  card: string
  /** Body text: 7:1 or better on `ground` and `card`. */
  ink: string
  inkSoft: string
  /** Quiet text: 4.5:1 on `ground`. */
  inkMuted: string
  /** Hairlines, tracks, gauge rails. */
  hair: string
  /** The look's one accent: the thing that is live. */
  accent: string
  /** Cache warm, cooling, cold. */
  warm: string
  cooling: string
  cold: string
  /** Optional: the mark of a call the cache served for free (a read), where a surface shows per-call heat. Absent, use `good`. Thermal: cyan by night, hollow by day. */
  free?: string
  /** The 300k line and an alarm: red stays red. */
  danger: string
  /** An action that is done or safe. */
  good: string
}

/** What a theme's backdrop renderer is drawn into: the surfaces that draw a Backdrop. */
export type BackdropSurface = 'desktop' | 'mobile'

/**
 * One look. `themes/<id>/index.ts` exports exactly one of these, and `themes/index.ts` lists it. The contract, with
 * its limits, is in `themes/README.md`; `tests/look/themes.test.ts` runs it against every theme.
 */
export type LookTheme = {
  id: ThemeId
  /** The card's title: `Balance`. */
  title: string
  /** One line for the card. */
  blurb: string
  /** Hex colors for Tare's own trees in the given mode (the same colors `themeArgs` gives `makeColors`). */
  palette: (mode: Mode) => Palette
  /**
   * What `$.theme.set` is given: colors from `makeColors`, a backdrop (a scene named `id`, or a still ground),
   * sound, style. Called at session start and again when sound or colors must change (warm to cold, the line
   * crossed), so it may answer differently by `state.warmth` and `state.over`. Pure: no `$`, no clock.
   */
  themeArgs: (state: LookState) => ThemeSetArgs
  /**
   * The Backdrop renderer: what `ui.render` answers for `Backdrop` when `e.props.scene` is this theme's `id`.
   * Called again whenever the published `LookState` changes. Pure. Returns one `Svg` element (plain data, no `$`).
   */
  backdrop: (state: LookState, surface: BackdropSurface) => RenderElement
  /**
   * Optional: the band's resting gauge in this look's idiom (desktop and mobile). One plain-data `Svg` element with its
   * `width` and `height` set (30 CSS pixels high at most, so the band stays one row) and the number in `alt`. `pair` is
   * this look's palette in both modes: write it with `paletteCss(pair)` and draw with the `f-<key>` / `s-<key>` classes,
   * so the app's mode picks. `state.ctx` and `state.calls` are exact (the caller passes the live figures, not a 5k step).
   * The normal level is never red or accent colored; red is the 300k line and what is past it. Absent, the band draws the
   * shared ruler (`shared/gauge.ts`). Pure. Other features call `themeGauge($, state)` (`./active.ts`), not this.
   */
  gauge?: (state: LookState, pair: PalettePair) => RenderElement
}

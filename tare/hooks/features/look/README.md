# look

Optional looks for the desktop and mobile apps: Balance, Meniscus, Thermal. The default is `none`, the app's own look; Tare's surfaces still draw, plainly. The choice is the plugin option `lookTheme` (the generator puts the feature id in front of the option's bare name `theme`; the `/config` row is "Look: Theme", and the code reads `options.theme`). `look` alone is the feature's `auto|on|off` override.

| File | What it holds |
|---|---|
| `index.tsx` | `register` (hooks), `band` (the one-time ask), `answerTheme` (`/tare theme`, called by the entry module) |
| `actions.ts` | setting, clearing, owner tracking, Try / Keep / Back, following another session |
| `pane.tsx` | the Look pane |
| `derive.ts` | the state themes draw from, from usage-meter's published `ledger` |
| `sync.ts` | which look a session keeps; the store records |
| `active.ts` | **what other features import** |
| `types.ts`, `text.ts` | the vocabulary, the words for an Svg's `alt` |
| `themes/` | one folder per look, and the contract: [themes/README.md](themes/README.md) |
| `make-colors.js` / `.d.ts` | copied from the engine's look guide; leave as they are |

## For other features: read the look from `active.ts`

```ts
import { activeLook, lookState, themeGauge } from '../look/active'

const { id, mode, palette, modes } = await activeLook($) // in a ui.render hook: it redraws when the look changes
// palette is hex while a look of Tare's is showing, null otherwise; for an Svg only: Box and Text use ThemeKeys always
// modes is { light, dark }, both palettes, for a drawn tree that must be right in either mode (below)
const gauge = await themeGauge($, { ...(await lookState($)), ctx, calls }) // the look's own band gauge, or null (below)
const state = await lookState($) // ctx, line, over, warmth, minutesToCold, coldAt, mode
```

`id` is `none` when the person chose the app's own look, when another plugin's look stands (Tare never sets over it), or where nothing draws a look (the terminal, editors). A Look pane preview counts as showing. `paletteOf(id, mode)` is the pure form. The functions that take `$` (`activeLook`, `lookState`, `themeGauge`) are `export async function` declarations, so `$` may be passed to them across files.

Where the state comes from: `$.state` key `ledger`, published by usage-meter (`engine.ctxTokens`, else `last.mainCtx`; `keeper.cacheAt`, else `last.mainAt`; `keeper.ttl`). look republishes a derived `lookState` only when a step changes (5k of context, warmth, the line, and each minute while the cache cools). With usage-meter off the state is calm (nothing used, cache warm).

## The look's own gauge: `themeGauge($, state)`

```ts
export async function themeGauge($: EngineInterface, state: LookState): Promise<RenderElement | null>
```

The band at rest draws a gauge beside its words. Where a look of Tare's is showing and that look has one (a theme's optional `gauge(state, pair)`, [themes/README.md](themes/README.md)), `themeGauge` returns it: one `Svg` element with `width`, `height` and `alt` set, ready to place where the shared ruler would go. It returns `null` when no look shows (none, another plugin's look, the terminal) or the look draws none of its own: then the band draws the shared ruler (`shared/gauge.ts`), as before. Meniscus draws one hairline in the cache's color with the red etch, Thermal eight posterized 50k bands (dots by day), Balance a small engraved dial.

Pass the state with the **exact** `ctx` and `calls` the band already has (`{ ...(await lookState($)), ctx, calls: pips }`): the published state moves in 5k steps. Call it in a `ui.render` hook, so it redraws when the look changes. `gaugeOf(id, state)` is the pure part (no `$`). In a look's gauge the normal level is never red or accent colored; red is the 300k line and what is past it.

## Mode-correct colors

A hook cannot read the app's light or dark mode. `activeLook().mode` is a guess (`dark` unless the look's own `overrideColorScheme` says otherwise), so a tree must not rely on it.

- **Box and Text** take ThemeKeys (`text`, `subtle`, `warning`, `error`, ...). The app resolves them in whatever mode it shows, and under a look they are the look's own colors, because `makeColors` painted them. A hex in a Text or a Box border is one mode's color (the dark one, since no look overrides the scheme), and near-invisible in the other: never put `palette` there. The Look pane uses ThemeKeys only.
- **Svg** (a desktop band's gauge, a pane's chart, a theme's backdrop) carries both modes in its own `<style>`. `activeLook().modes` gives `{ light, dark }`; `paletteCss(modes ?? NEUTRAL)` (`shared/modecss.ts`) writes the light palette and the dark one under `@media (prefers-color-scheme: dark)`, as one class per palette key: `f-<key>` sets fill, `s-<key>` stroke.

```ts
import { NEUTRAL, paletteCss } from '../../shared/modecss'
const { modes } = await activeLook($)
const source = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 10"><style>${paletteCss(modes ?? NEUTRAL)}</style><rect class="f-accent" width="40" height="4"/><line class="s-hair" x2="100"/></svg>`
```

On desktop an Svg reads the mode the app shows, a look's own included (look.md, "A moving scene"), so the media query is right in light and dark with no redraw. A theme's `backdrop(state, surface)` has no `$`: it builds the same style from its own two palettes, `paletteCss({ light: palette('light'), dark: palette('dark') })`, and never colors by `state.mode` alone.

## The cooling window

`warmth` is `cooling` for the last 10 minutes of a 1h cache and the last 2 minutes of a 5m one, so a 5m cache can be warm (`coolingMs(ttl)` and `warmthOf(left, ttl)` in `shared/scale.ts`). The band's cooling row, BesidePrompt's switch to the cold price and `deriveState` all use that one helper; `COOLING_MS` (types.ts) is the 1h value only.

## What a theme reads, added with the shared skeleton

- `LookState.coolingMs`: the cooling window of the cache's TTL in ms (10 minutes of a 1h cache, 2 of a 5m one; absent while the TTL is unknown, then fall back to 10 minutes). A scene animates its cooling stage from it.
- `LookState.calls`: the last main-thread calls' contexts, newest last, up to 9 (absent before the meter has them): one pip each.
- `setKey`: the theme is set again at each step of the cache (warm to cooling, cooling to cold) and on a mode change, so a theme's cooling sound applies. Crossing the line sets nothing: no look's colors, sound or style depend on it (the scene draws it). Still throttled, and only while Tare owns the look.
- `stepKey`: while cooling, the published state also moves each minute (at most 10 redraws an hour of a 1h cache), so a scene that grows with the cooling (Meniscus's frost, Thermal's front) steps with it. The `Backdrop` hook also recomputes `minutesToCold` from `coldAt` and the clock before it calls a theme (`freshen`, `derive.ts`), so a redraw for a resize or a remount never restarts a live animation from stale minutes.
- `Palette.free` (optional): the mark of a call the cache served for free, where a surface shows per-call heat. Thermal: cyan by night, hollow by day. A palette without one falls back to `good`. `paletteCss` writes `f-free` and `s-free` when it is set.

## Judging a look: `/tare theme demo`

`/tare theme demo <warm|cooling|cold|over|off>` forces the state the showing look draws, so it can be judged without a real 300k session: `warm` (214k, cache 38 min), `cooling` (250k, 2 minutes left), `cold` (120k), `over` (332k, cache warm). It holds until `off`, which returns to the real state, and it sets the theme again where the sound changes (past the minute's throttle). It needs a look showing and a surface that draws one (the desktop or mobile app). `/tare check` has a `look` group that walks through it (docs/desktop-check-steps.md).

## The one-time ask

Shown (a low-priority band row) until it is answered. Any answer ends it for good: a name pressed, "Keep the app's look", or a look kept by `/tare theme <name>` or the pane's Keep (the first answer stands). To see it again: with the app closed, delete the `lookAsked` entry from this plugin's file under `<config folder>/plugins/store/`, and set the look to none.

## $.state and $.store

`$.state` (see `state.d.ts`): `lookState`, `lookOwner` (who set the standing theme, from the `theme.set` hook's `next.origin`), `lookPane` (the try in progress; survives the reload Keep causes), `lookShowing`, `lookAsked`. `$.store`: `look` (`{ look, at, via }`: the mirrored choice other live sessions follow; `via: 'store'` when the engine refused the option), `lookAsked` (`{ answer, at }`: the one-time ask's answer).

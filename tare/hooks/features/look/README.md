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
import { activeLook, lookState } from '../look/active'

const { id, mode, palette, modes } = await activeLook($) // in a ui.render hook: it redraws when the look changes
// palette is hex while a look of Tare's is showing, null otherwise: then use ThemeKeys
// modes is { light, dark }, both palettes, for a drawn tree that must be right in either mode (below)
const state = await lookState($) // ctx, line, over, warmth, minutesToCold, coldAt, mode
```

`id` is `none` when the person chose the app's own look, when another plugin's look stands (Tare never sets over it), or where nothing draws a look (the terminal, editors). A Look pane preview counts as showing. `paletteOf(id, mode)` is the pure form. Both functions are `export async function` declarations, so `$` may be passed to them across files.

Where the state comes from: `$.state` key `ledger`, published by usage-meter (`engine.ctxTokens`, else `last.mainCtx`; `keeper.cacheAt`, else `last.mainAt`; `keeper.ttl`). look republishes a derived `lookState` only when a step changes (5k of context, warmth, the line). With usage-meter off the state is calm (nothing used, cache warm).

## Mode-correct colors

A hook cannot read the app's light or dark mode. `activeLook().mode` is a guess (`dark` unless the look's own `overrideColorScheme` says otherwise), so a tree must not rely on it.

- **Box and Text** take ThemeKeys (`text`, `subtle`, `warning`, `error`, ...). The app resolves them in whatever mode it shows, and under a look they are the look's own colors, because `makeColors` painted them. A hex in a Text is one mode's color: use it only where the mode is known.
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
- `setKey`: the theme is set again at each step of the cache (warm to cooling, cooling to cold), at the line, and on a mode change, so a theme's cooling sound applies. Still throttled, and only while Tare owns the look.
- `Palette.free` (optional): the mark of a call the cache served for free, where a surface shows per-call heat. Thermal: cyan by night, hollow by day. A palette without one falls back to `good`. `paletteCss` writes `f-free` and `s-free` when it is set.

## $.state and $.store

`$.state` (see `state.d.ts`): `lookState`, `lookOwner` (who set the standing theme, from the `theme.set` hook's `next.origin`), `lookPane` (the try in progress; survives the reload Keep causes), `lookShowing`, `lookAsked`. `$.store`: `look` (`{ look, at, via }`: the mirrored choice other live sessions follow; `via: 'store'` when the engine refused the option), `lookAsked` (`{ answer, at }`: the one-time ask's answer).

# look

Optional looks for the desktop and mobile apps: Balance, Meniscus, Thermal. The default is `none`, the app's own look; Tare's surfaces still draw, plainly. The choice is the plugin option `lookLook` (the generator puts the feature id in front of the option's bare name `look`; the `/config` row is "Look: Theme", and the code reads `options.look`).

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

const { id, mode, palette } = await activeLook($) // in a ui.render hook: it redraws when the look changes
// palette is hex while a look of Tare's is showing, null otherwise: then use ThemeKeys
const state = await lookState($) // ctx, line, over, warmth, minutesToCold, coldAt, mode
```

`id` is `none` when the person chose the app's own look, when another plugin's look stands (Tare never sets over it), or where nothing draws a look (the terminal, editors). A Look pane preview counts as showing. `paletteOf(id, mode)` is the pure form. Both functions are `export async function` declarations, so `$` may be passed to them across files.

Where the state comes from: `$.state` key `ledger`, published by usage-meter (`engine.ctxTokens`, else `last.mainCtx`; `keeper.cacheAt`, else `last.mainAt`; `keeper.ttl`). look republishes a derived `lookState` only when a step changes (5k of context, warmth, the line). With usage-meter off the state is calm (nothing used, cache warm).

## $.state and $.store

`$.state` (see `state.d.ts`): `lookState`, `lookOwner` (who set the standing theme, from the `theme.set` hook's `next.origin`), `lookPane` (the try in progress; survives the reload Keep causes), `lookShowing`, `lookAsked`. `$.store`: `look` (`{ look, at, via }`: the mirrored choice other live sessions follow; `via: 'store'` when the engine refused the option), `lookAsked` (`{ answer, at }`: the one-time ask's answer).

# Writing a look

A look is one folder here, `themes/<id>/index.ts`, exporting one `LookTheme` (the type is in `../types.ts`). `themes/index.ts` lists it. Balance, Meniscus and Thermal start as stubs: a neutral palette, a still color ground, no sound, no style. Replace the stub in your own folder and touch nothing else (the registry, the pane, the hooks and the other themes are the feature's).

```ts
export const balance: LookTheme = {
  id: 'balance',                 // the folder name; also the scene name
  title: 'Balance',              // the card's title
  blurb: '...',                  // one line for the card
  palette: mode => Palette,      // hex, for Tare's own drawn trees
  themeArgs: state => ThemeSetArgs,
  backdrop: (state, surface) => RenderNode,
}
```

## What you draw from: `LookState`

Passed to `themeArgs` and `backdrop`. It is built from what usage-meter publishes, and it changes on steps, never on a timer.

| Field | Meaning |
|---|---|
| `ctx` | main-thread context in tokens, to within 5k (the step) |
| `line` | 300 000, always. The shared scale is 0 to 400k (`SCALE`) with the line at 75%; `fractionOf(ctx)` gives the position |
| `over` | `ctx > line` |
| `warmth` | `warm`, `cooling` (the cache's last 10 minutes), `cold` |
| `coolingMs` | the cooling window of the cache's TTL in ms (10 minutes of a 1h cache, 2 of a 5m one); absent while the TTL is unknown, then fall back to 10 minutes. Animate the cooling stage from it |
| `calls` | optional: the last main-thread calls' context sizes in tokens, newest last, up to 9; absent before the meter has them. One pip each; their spacing is the pace |
| `minutesToCold`, `coldAt` | whole minutes (rounded up) and the moment the cache goes cold; null while the cache TTL or a first call is unknown. Exact while `cooling`: animate from them with a CSS delay, not a redraw |
| `mode` | `dark` unless your `themeArgs` sets `overrideColorScheme`. A hook cannot read the app's own mode; a scene gets it from `@media (prefers-color-scheme)` |

`altText(state)` (`../text.ts`) gives the words for the Svg's `alt`.

## palette(mode)

Hex colors (six digits) for Tare's own drawn trees (the band gauge, the cache clock, a pane's chart) while your look is showing. Give `makeColors` the same colors so a Tare tree sits on the app around it. The palette is for Svg only: Box and Text in Tare's trees use ThemeKeys, which the app resolves in the look's own colors. An Svg must be right in light and dark, so it is given both modes (`modes`, `{ light, dark }`; `paletteCss` writes both). `Palette.free` is optional: the mark of a call the cache served for free, where a surface shows per-call heat; a palette without one falls back to `good`. Text 7:1 on `ground` and `card`; `danger` stays red and is used only where action is due.

## themeArgs(state)

Returns `ThemeSetArgs` for `$.theme.set`. Colors come from `makeColors` (copied beside this feature as `../make-colors.js`): work until `checkColors(colors)` has no line starting `Desktop won't paint`. Backdrop is either a still ground (`{ color }`, `{ gradient }`, `{ vector }`) or a scene named by your id: `backdrop: { scene: '<id>', glass? }`. The scene is drawn by `backdrop()` below. Optionally `sound` and `style` (see the engine's look guide; sound is numbers only, and `$.theme.set` refuses one out of range, and the feature then sets the look again without it).

It is called at session start and again when `state.warmth` steps (warm to cooling, cooling to cold), the line is crossed, or the mode changes (throttled; `setKey` in `derive.ts`), so those are what sound and colors may depend on. Level and cooling reach the scene through `backdrop`, not through a new theme. Pure: no `$`, no clock.

## backdrop(state, surface)

Called from the `Backdrop` hook for your scene, on `desktop` and `mobile` only; returns one plain-data `Svg` element: `{ type: 'Svg', props: { source, alt } }`. It is called again whenever the published state changes.

The rules (from the design lock): it carries the context against the 300k line and the cache's warmth, never as a picture alone (the number is also in `alt`); percentage coordinates or pinned nested `<svg>`s, never `preserveAspectRatio="slice"`, so the level is never cropped; the middle and the foot quiet; motion slow (periods of 20 s or more) with nothing near the flash limit; a finished still frame when motion is off; pure vector, under 55 000 characters, no `<image>`, no `href`, no embedded fonts. A scene with no `viewBox` fills its box; with none, use `viewBox="0 0 100 100" preserveAspectRatio="none"`.

## Tests

`tests/look/themes.test.ts` runs every registered theme through the contract: valid palettes in both modes, no "won't paint" line, a backdrop that is an Svg with the number in `alt`, under the size limit, no `slice`/`<image>`/`href`, across warm, cooling, cold and over the line. Add your own tests beside it under `tests/look/`.

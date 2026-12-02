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
  gauge: (state, pair) => RenderNode,   // optional: the band's resting gauge in your idiom (below)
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

It is called at session start and again when `state.warmth` steps (warm to cooling, cooling to cold), or the mode changes (throttled; `setKey` in `derive.ts`), so those are what sound and colors may depend on. Crossing the line does not call it again: draw that in the scene. Level and cooling reach the scene through `backdrop`, not through a new theme. Pure: no `$`, no clock.

## backdrop(state, surface)

Called from the `Backdrop` hook for your scene, on `desktop` and `mobile` only; returns one plain-data `Svg` element: `{ type: 'Svg', props: { source, alt } }` (the hook adds `isInteractive`). It is called again whenever the published state changes (while cooling, every minute) and for a resize or a remount; the hook hands it `minutesToCold` counted from `coldAt` and the clock (`freshen`), so the state is never older than the redraw. Pure still.

The rules (from the design lock): it carries the context against the 300k line and the cache's warmth, never as a picture alone (the number is also in `alt`); percentage coordinates or pinned nested `<svg>`s, never `preserveAspectRatio="slice"`, so the level is never cropped; the middle and the foot quiet; motion slow (periods of 20 s or more) with nothing near the flash limit; a finished still frame when motion is off; pure vector, under 55 000 characters, no `<image>`, no `href`, no embedded fonts. A scene with no `viewBox` fills its box; with none, use `viewBox="0 0 100 100" preserveAspectRatio="none"`.

## gauge(state, pair) (optional)

The band at rest draws a gauge beside its words. Without a `gauge` your look gets the shared ruler (`shared/gauge.ts`) in your colors; with one it draws its own, reached through `themeGauge($, state)` in `../active.ts` (other features call that, never your function). Return one plain-data `Svg` element with `width`, `height` (30 CSS pixels high at most: the band is one row) and `alt` set: `{ type: 'Svg', props: { source, alt, width, height } }`. `gaugekit.ts` holds what the three looks share (the 420 x 30 viewBox on the 0-400k scale, `gaugeSource`, `gaugeElement`).

- `state.ctx` and `state.calls` are exact (the caller passes the live figures). Pure: no `$`, no clock.
- `pair` is your palette in both modes. Write it with `paletteCss(pair)` (`gaugeSource` does) and draw with the `f-<key>` / `s-<key>` classes, so the app's mode picks. Your own extras (Thermal's night ramp) go in the style after it, under the same media query.
- **The normal level is never red or accent colored.** Draw it in `ink`, `inkSoft` or the cache's own tone (`warm`, `cooling`, `cold`). Red (`danger`) is the 300k line and what is past it; give the static line marks the class `ln` (the contract test allows `danger` under the line only on an `ln` element).
- The numbers stay in the band's words and in `alt`.

Balance draws a small engraved dial (a 270 degree scale, a red arc and ticks from the line, an ink needle, pace pips on an inner track, a lamp in the cache's color). Meniscus draws one hairline in the cache's color with the red etch (the words beside it are the one text line). Thermal draws eight posterized 50k bands, a flat ramp by night and halftone dots by day, with the red isotherm at 300k.

## Tests

`tests/look/themes.test.ts` runs every registered theme through the contract: valid palettes in both modes, no "won't paint" line, a backdrop that is an Svg with the number in `alt`, under the size limit, no `slice`/`<image>`/`href`, across warm, cooling, cold and over the line. Where a theme has a `gauge` it runs the gauge contract too: one Svg, the number in `alt`, small, finished, both modes in its style, the normal level never red or accent colored. Add your own tests beside it under `tests/look/`.

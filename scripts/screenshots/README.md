# Screenshots and demo casts

Terminal pictures for the READMEs, drawn as SVG from text so they stay in step with the code. Dependency-free Node.

| File | Does |
|---|---|
| `term-to-svg.mjs` | Renders a capture (`.txt`) as a static SVG, or a cast (`.cast.txt`) as one animated SVG. |
| `build-casts.mjs` | Regenerates every demo asset from `casts/`: `assets/demo/hero-cast.svg`, `without-with.svg` and `levels-cast.svg` (each + `-light`), `docs/features/assets/<feature>/demo.svg` for each feature page and for `check-and-doctor`, and `preview.html`. |
| `casts/*.cast.txt` | The sources. Every figure in them is invented demo data. |
| `preview.html` | Written by the build: every asset as an `<img>` (as GitHub draws it) on GitHub's light and dark page colours. Click an image to restart it. |

```
node scripts/screenshots/build-casts.mjs
node scripts/screenshots/term-to-svg.mjs <capture.txt|x.cast.txt> <out.svg> [--theme dark|light] [--cols N] [--rows N]
     [--title T] [--width 1040] [--once | --loop] [--hold ms] [--no-chrome] [--frames]
```

## Line markup (captures and casts)

- A leading tag colours the line: `{dim} {bold} {warn} {info} {on} {off} {accent} {err} {see} {trim} {unblock} {fleet}`.
- `{tag}text{/}` colours a span. `{btn}Hand off{/}` draws a button chip (accent), `{key}Hide{/}` a quiet one.
- Macros, expanded at the cast's width: `{rule}` a full-width rule; `{pane-top}`, `{pane-bottom}` and `{pane}text` a pane's frame and rows; `left{right}rest` pushes `rest` to the right edge (a band's buttons).
- `{type}` (at the start or mid-line) types the rest of the line in when its frame starts, with a cursor.

## Cast format

Settings first, one `key: value` per line: `title`, `label` (the image's alt text), `cols` (default 108), `rows`, `typeMs` (24 per character), `hold` (ms the last frame holds, 4000), `loop: once`, `theme`, `width`, `chrome: none`.
Then frames: a line `--- 900ms` (or `--- 1.2s`) starts a frame shown that long, followed by its screen lines.

Flags after the time: `fade` (lines new in this frame fade in, for the one moment that matters) and `patch` (start from the previous frame; body lines are `N| text`, N the 1-based row, one space after the bar is dropped, `N|` alone blanks the row).

```
title: Claude Code · acme/app
cols: 100
rows: 15

--- 2700ms
{rule}
❯ {type}Find where the session loader reads its config.
{rule}
{warn}  ⚠ usage-meter: 141k ctx · $0.06/call · session $1.02

--- 1500ms patch fade
4| {warn}  ⚠ usage-meter: 144k ctx · $0.06/call · session $1.08
```

## What the renderer does

- Fixed width 1040, the font size set by `cols`; each line is held to the character grid (`textLength`), so box glyphs and fallback fonts do not drift.
- A row's run of identical lines across frames is one element shown from its first frame to its last; CSS `@keyframes` step the visibility. No script, no external font: GitHub draws SVGs through `<img>`, where CSS animation runs.
- The cast plays once, holds the last frame `hold` ms, fades and loops (`--once` / `loop: once`: plays once and stays).
- `prefers-reduced-motion: reduce` shows only the last frame, which is also what a viewer without CSS animation sees.
- Palette: dark `#0E1116` / `#E6E6E1`, light `#FAFAF7` / `#0E1116`, accent amber; the build checks every text colour at 4.5:1 or better on its background.

## Rules for new casts

- Real UI wording only: copy band, status entry, pane and dialog text from tare's code (`tare/hooks/`) or its tests, not from memory.
- tare has one status entry: the engine draws `⚠ tare: ` in front, then the segments joined with ` | ` in the order of `STATUS_RANK` (`tare/hooks/shared/status.ts`). The engine also puts `tare: ` in front of a command's output and a toast; a band row carries its feature's own prefix (`usage-meter: `).
- Where the terminal's own chrome is not in the code (how a toast, a hook refusal or a Workflow row is drawn), keep it plain: a toast is one line under the status entry.
- Invented numbers only, round and modest. Never a figure from a real capture or ledger, no user names, no paths under a home folder, no repo but `acme/app`.
- One authored moment per asset (the band arriving, the refusal, the pane opening); the rest is plain terminal pacing.

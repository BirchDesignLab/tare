# Screenshots and demo casts

Terminal pictures for the READMEs, drawn as SVG from text so they stay in step with the code. Dependency-free Node.

| File | Does |
|---|---|
| `term-to-svg.mjs` | Renders a capture (`.txt`) as a static SVG, or a cast (`.cast.txt`) as one animated SVG. |
| `build-casts.mjs` | Regenerates every demo asset from `casts/`, dark only, one file each with no `-light` or `-dark` suffix: `assets/demo/hero-cast.svg`, `without-with.svg` and `levels-cast.svg`, `docs/features/assets/<feature>/demo.svg` for each feature page and for `check-and-doctor`, and `preview.html`. |
| `casts/*.cast.txt` | The sources. Every figure in them is invented demo data. |
| `preview.html` | Written by the build: every asset as an `<img>` (as GitHub draws it) on GitHub's white and dark page colours. Click an image to restart it. |

```
node scripts/screenshots/build-casts.mjs
node scripts/screenshots/term-to-svg.mjs <capture.txt|x.cast.txt> <out.svg> [--cols N] [--rows N]
     [--title T] [--width 1040] [--once | --loop] [--hold ms] [--no-chrome] [--frames]
```

## Line markup (captures and casts)

- A leading tag colours the line: `{dim} {bold} {warn} {info} {on} {off} {accent} {err} {see} {trim} {unblock} {fleet}`.
- `{tag}text{/}` colours a span. `{btn}Hand off{/}` draws a button chip (accent), `{key}Hide{/}` a quiet one.
- Macros, expanded at the cast's width: `{rule}` a full-width rule; `{pane-top}`, `{pane-bottom}` and `{pane}text` a pane's frame and rows; `left{right}rest` pushes `rest` to the right edge (a band's buttons).
- `{type}` (at the start or mid-line) types the rest of the line in when its frame starts, with a cursor.

## Cast format

Settings first, one `key: value` per line: `title`, `label` (the image's alt text), `cols` (default 108), `rows`, `typeMs` (24 per character), `hold` (ms the last frame holds, 4000), `loop: once`, `width`, `chrome: none`.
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
{dim}  141k ctx · $0.06/call · session $1.02 · cache 52m

--- 1500ms patch fade
4| {dim}  144k ctx · $0.06/call · session $1.08 · cache 52m
```

## What the renderer does

- Fixed width 1040, the font size set by `cols`; each line is held to the character grid (`textLength`), so box glyphs and fallback fonts do not drift.
- A row's run of identical lines across frames is one element shown from its first frame to its last; CSS `@keyframes` step the visibility. No script, no external font: GitHub draws SVGs through `<img>`, where CSS animation runs.
- The cast plays once, holds the last frame `hold` ms, fades and loops (`--once` / `loop: once`: plays once and stays).
- `prefers-reduced-motion: reduce` shows only the last frame, which is also what a viewer without CSS animation sees.
- Dark only: the docs are dark whatever the reader's page. The frame is the brand kit's dark plate (`scripts/brand/lib/palette.mjs`: `#0b0906`, text `#efe6d2`, brass accent) with a 1px border, so a cast reads as a dark card on GitHub's white page; the build checks every text colour at 4.5:1 or better on it.
- `node scripts/brand/check-docs.mjs` (CI runs it) fails if a page points at a cast that is missing, and if any `*-light.svg` exists under `assets/` or `docs/`. Run the build first.

## Rules for new casts

- Real UI wording only: copy band, status entry, pane and dialog text from tare's code (`tare/hooks/`) or its tests, not from memory.
- A cast shows what Tare prints with no look (the terminal's own colours). tare has one status entry: the segments joined with ` · ` in the order of `STATUS_RANK` (`tare/hooks/shared/status.ts`); the limits (`5h 41% · 7d 19%`), radar's state (`clean`, `1 dirty`, `PR #41 checks 6/6`, `CI passed`), the branch, `session $3.80`, the month, inbox-batcher, the agent mix (`sonnet×2 · 3 routed`), then lean-gate (`6 off · 4.1k kept`). The context is the band's (the gauge, or the over-the-line row) and `cache` and `/call` belong to the cell beside the prompt while it is drawn: `cache 52m` over `next $0.11` at the right end of the two rules around the prompt, blank while a turn runs. Draw the footer as the row under the prompt, no prefix, kept to the cast's width (a terminal cuts a longer line). The engine puts `tare: ` in front of a command's output and a toast.
- The band at rest is the gauge in text (`textGauge` in `tare/hooks/shared/gauge.ts`: 40 cells, the 300k line at cell 30) then `restText`'s words and `Meter`. One alarm row takes its place (`tare/hooks/features/usage-meter/band.tsx`; inbox-batcher's row is the last): `332k · 32k past the line · Hand off · $0.15  Compact  Hide`. Button words: Hand off · $, Keep warm · $, Let it cool, Compact, Deliver now, Meter. A tool row carries a weight chip at 5k tokens and up (`7.8k`), an agent row `report 1.6k`, never a price; the spinner reads `Pondering… · 3 calls · $0.36 this turn`.
- Where the terminal's own chrome is not in the code (how a toast, a hook refusal or a Workflow row is drawn), keep it plain: a toast is one line under the status entry.
- Invented numbers only, round and modest. Never a figure from a real capture or ledger, no user names, no paths under a home folder, no repo but `acme/app`.
- One authored moment per asset (the band arriving, the refusal, the pane opening); the rest is plain terminal pacing.

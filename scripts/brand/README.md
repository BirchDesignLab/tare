# Brand generators

Every image in the README and the docs is drawn by these scripts: node only, no packages, nothing downloaded. Balance is the docs look: lacquer and brass, one red for the 300k line. The docs are dark only, whatever the reader's GitHub theme: each image is one dark file with its own dark plate, shown with a plain `<img>`.

## Regenerate

```sh
node scripts/brand/build-all.mjs
```

It runs the contrast check, then writes every file below (dark only), then checks each file is safe for GitHub's `<img>` (no script, no live text, no external reference, under 150 KB) and lists any file left in the asset folders that it did not write.

| Writes | From |
| --- | --- |
| `assets/brand/hero.svg` | `lib/hero.mjs`: the three-theme hero (below) |
| `assets/brand/levels.svg` | `lib/diagrams.mjs`: the levels as nested dimension lines on the 17-feature scale |
| `assets/brand/status-line.svg` | `lib/diagrams.mjs`: "Read the status line", six numbered parts of the real string |
| `assets/brand/measured.svg` | `lib/diagrams.mjs`: the README's measured numbers, no new claims |
| `assets/brand/looks.svg` | `lib/looks.mjs`: "Pick a look", a tile each for Balance, Meniscus, Thermal and the app's own look |
| `docs/features/assets/<page>/banner.svg` | `lib/diagrams.mjs`: one plate template for all 18 pages |
| `docs/features/assets/<page>/icon.svg` | `lib/glyphs.mjs`: 18 icons in one bezel |

Last, `check-docs.mjs` (also runnable alone) checks the README and every docs page against the kit: each image and link resolves, no page uses a `<picture>` or names a light file (and none remains on disk), every `<img>` has alt text, an `<img>` inside a table row is on one line, and each `#anchor` finds its heading.

One-off scripts that put the docs into their current shape (`migrations/docs-skeleton.mjs`, `migrations/docs-catalogue.mjs`) are kept for the record; they are not part of the build.

It does not touch `docs/features/assets/<page>/demo.svg` or `assets/demo/`: those are the casts, drawn by `scripts/screenshots/` (see its README).

The hero runs through three themes on one 14.4 s clock: six calls land on Balance's zeroed scale, the level rises to the 300k line in Meniscus, crossing it lights "Hand off" in Thermal, then it fades back to Balance's end frame. It plays once and holds there; under `prefers-reduced-motion` it shows that end frame. Generator: `lib/hero.mjs` stacks the three legs (`lib/hero-balance.mjs`, `hero-meniscus.mjs`, `hero-thermal.mjs`) on the shared clock in `lib/hero-timeline.mjs`; `lib/hero-compact.mjs` shrinks the markup to stay under 150 KB. `heroStill` is the end frame alone.

## Where to change things

- Colours: `lib/palette.mjs` (`PAL`). `check-contrast.mjs` (run by the build and by CI) fails under 4.5:1 for words and 3:1 for marks.
- The catalogue: `lib/palette.mjs` (`FEATURES`, `PAGES`). It numbers the pages 01-17 along one scale, with 00 for check-and-doctor, and sets each plate's level and needle; the level breaks (`BREAKS`) follow from the features' levels, so adding a feature moves them and the plates, the levels diagram and every icon follow. Adding or reordering a feature renumbers the plates: rerun the build. The docs never cite a number in prose.
- Glyphs: `lib/glyphs.mjs`. Diagrams and the plate: `lib/diagrams.mjs`. Type: `lib/outline.mjs`.
- The three theme tiles come from `art/<theme>.scene.svg`, copies of each theme's backdrop at its default state (214k, cache warm). To refresh a tile, copy the theme's newer `scene.svg` over its file and rebuild.

## Rules every image keeps

- **No body text in an image.** Only display type, one engraved line and readouts, at least 16 px at 960 wide. The facts are repeated in the Markdown beside it, and the file's `aria-label` says what it shows.
- **No live text.** Every word is outlined to paths, so a page looks the same on every machine. `lib/outline.mjs` reads the unmodified WOFF files in `fonts/` and draws the glyph outlines: Spectral (display serif, italic and roman) and IBM Plex Mono (numbers and readouts). Both are SIL Open Font License 1.1; the licence texts are `fonts/OFL-Spectral.txt` and `fonts/OFL-IBM-Plex-Mono.txt`. The Latin subset has no arrow, triangle or approximately-equal sign, so those three are drawn as vectors (`lib/outline.mjs`, `VECTOR`).
- **Dark only, one file per image**, shown with a plain `<img>`: no `<picture>`, no light file, no in-SVG `prefers-color-scheme`. (The theme tiles start from scenes that have a dark block; it is unwrapped and applied unconditionally.)
- **Its own dark plate**, with a 1 px border, on every image (icons included), so each reads as a dark card on GitHub's white page and is never a transparent dark drawing.
- **Red means one thing**: the 300k line, or a cache about to go cold.
- **Motion plays once and holds.** The plate's needle slides to its page once (2.4 s); `prefers-reduced-motion` shows it already in place. The theme tiles and the other diagrams are still.
- Mono for every number; serif italic for names. One accent: brass.

## Palette

| Role | Colour |
| --- | --- |
| Plate | `#0b0906` |
| Lit corner | `#1b160f` |
| Engraving ink | `#c9a25a` |
| Text | `#efe6d2` |
| Secondary text | `#978b74` |
| Accent | `#e2c27f` |
| Red (the line) | `#d24a3c` |
| Hairline | `#2e281e` |

## The plugin icon

`tare/.claude-plugin/icon.svg` and `icon.png` are not drawn here any more: the old generator is gone and the plugin's own folder is outside the docs. They stay as they were until a Balance mark replaces them.

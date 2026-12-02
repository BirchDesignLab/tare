# Brand generators

Every image in the README and the docs is drawn by these scripts: node only, no packages, nothing downloaded. Balance is the docs look: enamel and blued steel by day, lacquer and brass by night, one red for the 300k line.

## Regenerate

```sh
node scripts/brand/build-all.mjs
```

It runs the contrast check, then writes every file below in a light and a dark version, then checks each file is safe for GitHub's `<img>` (no script, no live text, no external reference, under 150 KB) and lists any file left in the asset folders that it did not write.

| Writes | From |
| --- | --- |
| `assets/brand/hero-{light,dark}.svg` | `lib/hero.mjs`: the cycling three-theme hero (below) |
| `assets/brand/levels-{light,dark}.svg` | `lib/diagrams.mjs`: the levels as nested dimension lines on the 16-feature scale |
| `assets/brand/status-line-{light,dark}.svg` | `lib/diagrams.mjs`: "Read the status line", six numbered parts of the real string |
| `assets/brand/measured-{light,dark}.svg` | `lib/diagrams.mjs`: the README's measured numbers, no new claims |
| `assets/brand/looks-{light,dark}.svg` | `lib/looks.mjs`: "Pick a look", a tile each for Balance, Meniscus, Thermal and the app's own look |
| `docs/features/assets/<page>/banner-{light,dark}.svg` | `lib/diagrams.mjs`: one plate template for all 17 pages |
| `docs/features/assets/<page>/icon-{light,dark}.svg` | `lib/glyphs.mjs`: 17 icons in one bezel |

Last, `check-docs.mjs` (also runnable alone) checks the README and every docs page against the kit: each image and link resolves, each `<picture>` has both its `-dark` and `-light` file, a `<picture>` inside a table row is on one line, and each `#anchor` finds its heading.

One-off scripts that put the docs into their current shape (`migrations/docs-skeleton.mjs`, `migrations/docs-catalogue.mjs`) are kept for the record; they are not part of the build.

It does not touch `docs/features/assets/<page>/demo.svg` or `assets/demo/`: those are the casts, drawn by `scripts/screenshots/` (see its README).

The hero cycles through three themes on one 14.4 s clock: six calls land on Balance's zeroed scale, the level rises to the 300k line in Meniscus, crossing it lights "Hand off" in Thermal, then it fades back to Balance's end frame. It plays once and holds there; under `prefers-reduced-motion` it shows that end frame. Generator: `lib/hero.mjs` stacks the three legs (`lib/hero-balance.mjs`, `hero-meniscus.mjs`, `hero-thermal.mjs`) on the shared clock in `lib/hero-timeline.mjs`; `lib/hero-compact.mjs` shrinks the markup to stay under 150 KB. `heroStill` is the end frame alone.

## Where to change things

- Colours: `lib/palette.mjs` (`PAL`). `check-contrast.mjs` (run by the build and by CI) fails under 4.5:1 for words and 3:1 for marks.
- The catalogue: `lib/palette.mjs` (`FEATURES`, `PAGES`). It numbers the pages 01-16 along one scale, with 00 for check-and-doctor, and sets each plate's level and needle. Adding or reordering a feature renumbers the plates: rerun the build. The docs never cite a number in prose.
- Glyphs: `lib/glyphs.mjs`. Diagrams and the plate: `lib/diagrams.mjs`. Type: `lib/outline.mjs`.
- The three theme tiles come from `art/<theme>.scene.svg`, copies of each theme's backdrop at its default state (214k, cache warm). To refresh a tile, copy the theme's newer `scene.svg` over its file and rebuild.

## Rules every image keeps

- **No body text in an image.** Only display type, one engraved line and readouts, at least 16 px at 960 wide. The facts are repeated in the Markdown beside it, and the file's `aria-label` says what it shows.
- **No live text.** Every word is outlined to paths, so a page looks the same on every machine. `lib/outline.mjs` reads the unmodified WOFF files in `fonts/` and draws the glyph outlines: Spectral (display serif, italic and roman) and IBM Plex Mono (numbers and readouts). Both are SIL Open Font License 1.1; the licence texts are `fonts/OFL-Spectral.txt` and `fonts/OFL-IBM-Plex-Mono.txt`. The Latin subset has no arrow, triangle or approximately-equal sign, so those three are drawn as vectors (`lib/outline.mjs`, `VECTOR`).
- **A file per mode**, picked by `<picture>`. Never an in-SVG `prefers-color-scheme`: it follows the operating system, not GitHub's own theme. (The theme tiles start from scenes that do; each scene's dark block is unwrapped for the dark file and dropped for the light one.)
- **Its own plate**, with a 1 px border, so an image holds on GitHub's light, dark, dimmed and high-contrast pages.
- **Red means one thing**: the 300k line, or a cache about to go cold.
- **Motion plays once and holds.** The plate's needle slides to its page once (2.4 s); `prefers-reduced-motion` shows it already in place. The theme tiles and the other diagrams are still.
- Mono for every number; serif italic for names. One accent: blued steel by day, brass by night.

## Palette

| Role | Light | Dark |
| --- | --- | --- |
| Plate | `#fbf9f4` | `#0b0906` |
| Lit corner | `#efeadf` | `#1b160f` |
| Engraving ink | `#1d1b17` | `#c9a25a` |
| Text | `#15130f` | `#efe6d2` |
| Secondary text | `#6a6356` | `#978b74` |
| Accent | `#2b4f8e` | `#e2c27f` |
| Red (the line) | `#a8281f` | `#d24a3c` |
| Hairline | `#d8d1c2` | `#2e281e` |

## The plugin icon

`tare/.claude-plugin/icon.svg` and `icon.png` are not drawn here any more: the old generator is gone and the plugin's own folder is outside the docs. They stay as they were until a Balance mark replaces them.

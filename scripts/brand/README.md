# Brand generators

Every Tare visual is drawn by these scripts: node only, no packages, no fonts downloaded. Shapes are polygons (`lib/geom.mjs`). The same polygons go to the SVG writer and to a small PNG rasteriser (`lib/raster.mjs`, node:zlib), so a PNG never drifts from its SVG.

## Regenerate

```sh
node scripts/brand/build-all.mjs
```

It runs these in order and stops at the first failure:

| Script | Writes |
| --- | --- |
| `check-contrast.mjs` | nothing; exits 1 if a text pair is under 4.5:1, or a tile under 3:1 on GitHub's pages |
| `make-icons.mjs [--only feature]` | `docs/features/assets/<feature>/icon.svg`, `icon.png` (512 px); the mark as `tare/.claude-plugin/icon.svg`, `icon.png` and `assets/brand/mark.svg` |
| `make-brand.mjs` | `assets/brand/wordmark-{light,dark}.svg`, `hero-{light,dark}.svg`, `social-card.svg`, `social-card.png` |
| `make-levels.mjs` | `assets/brand/levels-{light,dark}.svg` |
| `make-banners.mjs [--only feature]` | `docs/features/assets/<feature>/banner-{light,dark}.svg` |

`-light` files are for light pages (dark ink); `-dark` files are for dark pages. To proof the icons by eye, `node scripts/brand/make-contact-sheet.mjs out.png` draws the ten features and the mark at 128 px and 40 px (the mark also at 32 and 28) on `#ffffff` and `#0d1117`.

Edit colours, levels, the feature table and the banner promise lines in `lib/palette.mjs`. Edit glyphs in `lib/icons.mjs`, the mark in `lib/mark.mjs` and the wordmark in `lib/wordmark.mjs`. The levels picture's caption and notes are at the top of `make-levels.mjs`.

## Palette

| Role | Light pages | Dark pages |
| --- | --- | --- |
| Ink | `#0E1116` | `#E6E6E1` |
| Secondary ink | `#3D434C` | `#AEB2B8` |
| Background | `#FAFAF7` | `#0E1116` |
| Hairline | `#DEDED6` | `#2A2F37` |
| Status strip | `#F3F3ED` | `#161B22` |
| Accent (meter amber) | `#B45309` | `#E8A33D` |

Colour says the level. Each level holds the one before it.

| Level | Features | Light | Dark | Icon tile |
| --- | --- | --- | --- | --- |
| core (default) | usage-meter, lean-gate, tiering-guard | `#0F766E` | `#2DD4BF` | `#0F766E` |
| flow | + radar, papercut, shadow-undo, handoff | `#7C3AED` | `#A78BFA` | `#7C3AED` |
| fleet | + inbox-batcher, fleet-skills, sdd | `#2563EB` | `#60A5FA` | `#2563EB` |

The icon tile is one mid tone per level that works on both page themes: the tinted-white glyph (`#FAFAF7`) clears 4.5:1 on it, and the tile clears 3:1 on GitHub's light and dark pages. The light value doubles as the level name's text colour on light pages; the dark value on dark pages.

The mark sits on the ink tile (`#0E1116`): the letter in dark-page ink (`#E6E6E1`), the bar in dark-page amber (`#E8A33D`). The tile is GitHub's dark page colour within a hair, so a 2.5-unit line at its edge (`MARK_EDGE`, `#6B7280`, 3.9:1 against both) says where the tile ends there; on a light page it reads as a bezel.

## Wordmark

Lowercase `tare`, drawn as paths. GitHub shows SVG through `<img>`, so a font can't be relied on. It is a condensed semi-bold: on a 100-unit x-height, stems are 19 units and horizontals 15.5. Round letters are 70 wide with a 1.6 overshoot. Bowls are superellipses (n 2.6) and counters are squarer (n 3.1). The `a` is double-storey so it can't read as a `q`. The tare tick is a short horizontal amber rule centred under the word, one stem's width below the baseline: the scale's zero mark. Any other text in an SVG uses the system stack, and the status line uses the system monospace stack. In the social card PNG, the tagline is set from a system font already on the machine (Segoe UI, Arial or DejaVu Sans, read by `lib/ttf.mjs`). If none is found, the PNG carries the wordmark and icons only.

## The mark

The plugin icon: the wordmark's `t`, a step heavier (stem 22, horizontals 17 against the wordmark's 19 and 15.5) so it holds at 28 px, standing on the amber tare bar, the wordmark's tick widened to 64 units. Same tile and corner radius as the feature icons.

## Icon rules

- 512 px tile, corner radius 18%, filled with the feature's level tile colour.
- Glyph on a 100-unit grid, kept inside 20-80: 2 to 6 rounded rectangles, arcs or rounded polygons, in `#FAFAF7`. A part may be faded (`opacity`), cut through in the tile colour (`knock`), or rotated (`rotate` in `lib/geom.mjs`).
- One metaphor per feature. Within a level the colour is shared, so the shapes must differ.
- It must read at 40 px; check it on the contact sheet.
- No emoji or Unicode glyphs, no gradients, no outlines.

| Feature | Level | Metaphor |
| --- | --- | --- |
| usage-meter | core | three rising meter bars |
| lean-gate | core | a gate: two posts, two rails |
| tiering-guard | core | stacked tiers |
| radar | flow | a ring open at one corner, a blip in the gap, the centre dot |
| papercut | flow | a bandage at 45 degrees, its pad faded: small fixes for small hurts |
| shadow-undo | flow | a solid square over its faded offset copy |
| handoff | flow | the old session faded, a forward arrow, the new session solid |
| inbox-batcher | fleet | three stacked trays |
| fleet-skills | fleet | three lanes, each with a session at its own point |
| sdd | fleet | a step ladder of four treads |

## The levels picture

One row of the ten icons, grouped by level, and under it one bar per level spanning every feature that level turns on: three, seven, all ten. The bars step out to the right, so the shape says each level adds to the last. Level names are plain sentence-case text in the level colour, never tracked caps.

## Rules every asset keeps

- Contrast is at least 4.5:1 for text, checked by `check-contrast.mjs`.
- No gradient text, no eyebrow or tracked-caps labels, and no single coloured word in a headline.
- Monospace is for real terminal data only: the hero's status line, with invented round figures labelled "demo figures".
- One idea per asset.

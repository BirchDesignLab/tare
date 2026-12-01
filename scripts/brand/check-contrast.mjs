// Prints the WCAG contrast ratio of every text and glyph colour on the background it sits on, and fails
// (exit 1) if text drops under 4.5:1 or an icon tile under 3:1 against either GitHub page theme.
// Usage: node scripts/brand/check-contrast.mjs
import { contrast, GLYPH, LEVELS, MARK_EDGE, THEME } from './lib/palette.mjs'

const rows = []
const check = (what, fg, bg, min) => rows.push({ what, fg, bg, ratio: contrast(fg, bg), min })
for (const [name, T] of Object.entries(THEME)) {
  const page = name === 'light' ? '#ffffff' : '#0d1117'
  for (const k of ['ink', 'ink2', 'accent']) {
    check(`${name} ${k} on panel`, T[k], T.bg, 4.5)
    check(`${name} ${k} on GitHub page`, T[k], page, 4.5)
    check(`${name} ${k} on status strip`, T[k], T.strip, 4.5)
  }
  // level names are text on banners and the levels picture
  for (const L of Object.values(LEVELS)) check(`${name} level ${L.name} on panel`, L[name], T.bg, 4.5)
}
for (const L of Object.values(LEVELS)) {
  check(`glyph on ${L.name} tile`, GLYPH, L.tile, 4.5)
  check(`${L.name} tile on GitHub dark page`, L.tile, '#0d1117', 3)
  check(`${L.name} tile on GitHub light page`, L.tile, '#ffffff', 3)
}
// the mark: dark-theme ink and amber on the ink tile
check('mark letter on ink tile', THEME.dark.ink, THEME.dark.bg, 4.5)
check('mark bar on ink tile', THEME.dark.accent, THEME.dark.bg, 3)
// the ink tile is the dark page's colour within a hair, so its edge line carries the tile's outline there
check('mark edge on GitHub dark page', MARK_EDGE, '#0d1117', 3)
check('mark edge on ink tile', MARK_EDGE, THEME.dark.bg, 3)
let failed = 0
for (const r of rows) {
  const ok = r.ratio >= r.min
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${r.ratio.toFixed(2).padStart(5)}:1  (min ${r.min})  ${r.what}  ${r.fg} on ${r.bg}`)
}
if (failed > 0) {
  console.error(`${failed} pair(s) under their minimum`)
  process.exit(1)
}

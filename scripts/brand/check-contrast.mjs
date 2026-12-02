// Prints the WCAG contrast ratio of every colour the brand images draw words and marks in, on the plate it sits on,
// and fails (exit 1) if text drops under 4.5:1 or a meaningful mark under 3:1. CI runs it.
// Usage: node scripts/brand/check-contrast.mjs
import { contrast, PAL } from './lib/palette.mjs'

const rows = []
const check = (what, fg, bg, min) => rows.push({ what, fg, bg, ratio: contrast(fg, bg), min })
for (const [mode, P] of Object.entries(PAL)) {
  // words and readouts, on the plate and in its lit corner
  for (const k of ['text', 'mut', 'acc', 'red']) check(`${mode} ${k} text on plate`, P[k], P.bg, 4.5)
  for (const k of ['text', 'mut']) check(`${mode} ${k} text on the lit corner`, P[k], P.bg2, 4.5)
  // engraving: the scale, the ticks and the glyph strokes carry meaning, so they hold 3:1
  for (const k of ['ink', 'acc', 'red']) check(`${mode} ${k} mark on plate`, P[k], P.bg, 3)
  check(`${mode} ink mark on the lit corner`, P.ink, P.bg2, 3)
}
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

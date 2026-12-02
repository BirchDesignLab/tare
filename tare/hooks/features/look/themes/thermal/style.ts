// Thermal's message style (round-3/thermal/theme.md): slabs, mono headings, and one ornament, the person's bubble: a
// stepped heat edge down its left side, drawn as a sliced vector so it fits a bubble of any height.
//
// The stripe names roles (fill-warning, fill-accent, fill-warning, fill-pro), so it follows the mode: amber, orange,
// amber and purple by night. By day the same names come out as ink because `colors.ts` gives the day roles' accent and
// pro ramps a dark fill shade (a sepia and an ink); warning keeps its meaning (amber). There is no red step: the
// person's own bubble is not a warning, and red stays for due action (the third step is the warning tone again, where
// the designer's sheet had fill-danger).

import type { ThemeStyle } from 'claude-code'

const SIZE = 32
/** Insets in points: top, right, bottom, left. The left column is the stripe, 5 points wide. */
const SLICE = [4, 4, 4, 5] as const
/**
 * Where the heat steps change, in viewBox units from the top. The middle rows (4 to 28) are what stretches, so a step at
 * 20, 40 and 60 percent of the stretched middle sits at 4 + 0.2, 0.4, 0.6 of its 24 units; a bubble of several lines
 * shows them at about 20, 40 and 60 percent of its height (a one-line bubble, whose corners are a larger share, a little
 * lower). Placing them at 20, 40 and 60 percent of the 32 box instead would show them near 10, 37 and 63.
 */
const STEPS = [8.8, 13.6, 18.4] as const

/** The bubble body (4-point corners) and the four stripe steps over its left edge. */
const bubble = {
  viewBox: SIZE,
  slice: SLICE,
  paths: [
    { d: `M4 0H28Q32 0 32 4V28Q32 32 28 32H4Q0 32 0 28V4Q0 0 4 0Z`, color: 'surface-2' },
    { d: `M5 0H4Q0 0 0 4V${STEPS[0]}H5Z`, color: 'fill-warning' },
    { d: `M0 ${STEPS[0]}H5V${STEPS[1]}H0Z`, color: 'fill-accent' },
    { d: `M0 ${STEPS[1]}H5V${STEPS[2]}H0Z`, color: 'fill-warning' },
    { d: `M0 ${STEPS[2]}H5V32H4Q0 32 0 28Z`, color: 'fill-pro' },
  ],
} as const

export const styleOf = (): ThemeStyle => ({
  Text: { fontFamily: ['sans'], fontSize: 15, lineHeight: 23 },
  Heading: { fontFamily: ['mono'], fontWeight: 'semibold' },
  UserMessage: {
    color: 'text-primary',
    backgroundColor: 'surface-2',
    fill: { vector: bubble },
    radius: 4,
    paddingTop: 11,
    paddingBottom: 11,
    paddingRight: 16,
    paddingLeft: 22,
    shadow: { x: 0, y: 1, blur: 0, color: 'border' },
  },
  AssistantMessage: { color: 'text-primary', backgroundColor: 'surface-1', radius: 4, paddingY: 12, paddingX: 16 },
  ToolUse: { color: 'text-secondary', fontFamily: ['code'], backgroundColor: 'surface-1', radius: 4, borderColor: 'border', borderWidth: 1, paddingX: 10 },
})

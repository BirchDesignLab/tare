// Meniscus's message style (round-3/meniscus/theme.md): sans 15/24; the person's bubble a specimen label (a viridian band
// down the left edge and graduation ticks at the top right); Claude's runs opaque glass slides; tool rows in the code
// font on a near-opaque card. The message colors (`bg-user-message`, `bg-assistant-message`) are added to the palette by
// `index.ts`, per mode, since makeColors does not take them.

import type { ThemeStyle } from 'claude-code'

/**
 * The label: a 96 point square cut in nine. Insets (top, right, bottom, left) hold the ornaments in their corners: the
 * 6 point band down the left edge (corners 14 wide), and the ticks (24 wide, 8 from the right edge) at the top right.
 * The right column is 34 wide and the left 14, so the middle column is 48 wide: a middle with no width (a 48 point box
 * with those insets) may draw hollow or be refused. The body's corners are 4 on the left and 14 on the right, as the
 * mockup's. The band is Viridian itself, one mid tone (a little deeper than the dark palette's, `#26a482`) that reads on
 * both modes, since a drawing's raw color does not follow light and dark.
 */
const label = {
  viewBox: 96,
  slice: [14, 34, 14, 14] as const,
  paths: [
    { d: 'M4 0H82Q96 0 96 14V82Q96 96 82 96H4Q0 96 0 92V4Q0 0 4 0Z', color: 'bg-user-message' },
    { d: 'M4 0H6V96H4Q0 96 0 92V4Q0 0 4 0Z', color: '#26a482' },
    { d: 'M64.5 6V11M70.5 6V11M76.5 6V11M82.5 6V11M88.5 6V11', strokeWidth: 1, color: 'border-stronger' },
  ],
} as const

export const styleOf = (): ThemeStyle => ({
  Text: { fontFamily: ['sans'], fontSize: 15, lineHeight: 24 },
  UserMessage: {
    color: 'text-primary',
    backgroundColor: 'bg-user-message',
    fill: { vector: label },
    paddingTop: 11,
    paddingBottom: 11,
    paddingLeft: 22,
    paddingRight: 18,
    shadow: { x: 0, y: 2, blur: 8, color: '#00000022' },
  },
  AssistantMessage: {
    color: 'text-primary',
    backgroundColor: 'bg-assistant-message',
    radius: 14,
    borderColor: 'border',
    borderWidth: 1,
    paddingX: 18,
    paddingY: 13,
    shadow: { x: 0, y: 2, blur: 10, color: '#00000022' },
  },
  ToolUse: { color: 'text-secondary', fontFamily: ['code'], backgroundColor: 'bg-assistant-message', radius: 9, borderColor: 'border', borderWidth: 1, paddingX: 10 },
})

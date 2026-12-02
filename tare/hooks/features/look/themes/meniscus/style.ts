// Meniscus's message style (round-3/meniscus/theme.md): sans 15/24; the person's bubble a specimen label (a viridian band
// down the left edge and graduation ticks at the top right); Claude's runs opaque glass slides; tool rows in the code
// font on a near-opaque card. The message colors (`bg-user-message`, `bg-assistant-message`) are added to the palette by
// `index.ts`, per mode, since makeColors does not take them.

import type { ThemeStyle } from 'claude-code'

/**
 * The label: a 48 point square cut in nine. Insets (top, right, bottom, left) hold the ornaments in their corners: the
 * 6 point band down the left edge (corners 14 wide), and the ticks (24 wide, 8 from the right edge) at the top right.
 * The body's corners are 4 on the left and 14 on the right, as the mockup's. The band is Viridian itself: one mid tone
 * that reads on both modes, since a drawing's raw color does not follow light and dark.
 */
const label = {
  viewBox: 48,
  slice: [14, 34, 14, 14] as const,
  paths: [
    { d: 'M4 0H34Q48 0 48 14V34Q48 48 34 48H4Q0 48 0 44V4Q0 0 4 0Z', color: 'bg-user-message' },
    { d: 'M4 0H6V48H4Q0 48 0 44V4Q0 0 4 0Z', color: '#2fb48b' },
    { d: 'M16.5 6V11M22.5 6V11M28.5 6V11M34.5 6V11M40.5 6V11', strokeWidth: 1, color: 'border-stronger' },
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

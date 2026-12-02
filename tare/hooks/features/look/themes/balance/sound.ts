// Balance's sound and message style, as the numbers `$.theme.set` takes (ThemeSound, ThemeStyle).

import type { ThemeSound, ThemeStyle } from 'claude-code'

/** A room of clocks while the cache is warm. The set made once it is cold leaves `ambience` out. */
const AMBIENCE: NonNullable<ThemeSound['ambience']> = {
  reverb: 0.25,
  layers: [
    // room tone under the bench lamp
    { wave: 'brown', drone: true, gain: 0.1, filter: { type: 'lowpass', hz: 180, to: 260 } },
    // escapements: many small clocks, out of step
    { wave: 'white', scatter: 2.2, gain: 0.07, attack: 0.002, release: 0.02, filter: { type: 'bandpass', hz: 3400 } },
    // a slower case clock, now and then
    { wave: 'triangle', notes: [1180, 940], scatter: 0.12, gain: 0.04, attack: 0.002, release: 0.08 },
  ],
}

const CUES: NonNullable<ThemeSound['cues']> = {
  // tick, tock
  send: { layers: [{ wave: 'triangle', notes: [2600, 2050], step: 0.16, gain: 0.12, attack: 0.002, release: 0.035 }] },
  // one escapement tick
  tool: { layers: [{ wave: 'white', gain: 0.06, attack: 0.002, release: 0.016, filter: { type: 'bandpass', hz: 3800 } }] },
  // the pan lands, then one small bell
  done: {
    reverb: 0.3,
    layers: [
      { wave: 'sine', notes: [170], glide: -2, gain: 0.22, attack: 0.002, release: 0.14 },
      { wave: 'brown', gain: 0.08, attack: 0.002, release: 0.05 },
      { wave: 'bell', notes: [0, 'C6'], step: 0.32, gain: 0.07, release: 1.2 },
    ],
  },
  // two small bells
  ask: { reverb: 0.3, layers: [{ wave: 'bell', notes: ['D6', 'G6'], step: 0.18, gain: 0.07, release: 0.9 }] },
  // a low wooden knock, sliding down
  error: {
    layers: [
      { wave: 'sine', notes: [150], glide: -6, gain: 0.24, attack: 0.002, release: 0.22 },
      { wave: 'brown', gain: 0.08, attack: 0.002, release: 0.06 },
    ],
  },
  // the crown wound: the scale is zeroed again
  compact: {
    layers: [
      { wave: 'square', notes: [2600, 2650, 2700, 2750, 2800, 2850, 2900, 2950, 3000, 3050, 3100, 3150], step: 0.04, gain: 0.035, attack: 0.002, release: 0.012, filter: { type: 'bandpass', hz: 3000 } },
    ],
  },
  // a click on the bare backdrop: a bell, pitched left to right
  click: { layers: [{ wave: 'bell', notes: ['C6', 'D6', 'E6', 'G6', 'A6'], gain: 0.05, release: 0.6 }] },
}

/** Ambience while the cache is warm or cooling, none once it is cold; the cues are the same in both. */
export const soundFor = (cold: boolean): ThemeSound => (cold ? { cues: CUES } : { ambience: AMBIENCE, cues: CUES })

// The person's bubble is an engraved plaque: a double rule and four screw heads in the corners.
const screw = (x: number, y: number): string => `M${x - 1.8} ${y}a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0Z`

export const STYLE: ThemeStyle = {
  Text: { fontFamily: ['sans'], fontSize: 15, lineHeight: 24 },
  Heading: { fontFamily: ['serif'], italic: true, fontWeight: 'semibold', color: 'text-primary' },
  UserMessage: {
    color: 'text-primary',
    backgroundColor: 'surface-2',
    paddingX: 18,
    paddingY: 13,
    shadow: 'none',
    fill: {
      vector: {
        viewBox: 48,
        slice: 12,
        paths: [
          { d: 'M0 0H48V48H0Z', color: 'surface-2' },
          { d: 'M.5 .5H47.5V47.5H.5Z', strokeWidth: 1, color: 'border-strong' },
          { d: 'M4 4H44V44H4Z', strokeWidth: 0.75, color: 'border' },
          { d: screw(8, 8) + screw(40, 8) + screw(8, 40) + screw(40, 40), color: 'text-muted' },
          { d: 'M6.9 6.9L9.1 9.1M38.9 6.9L41.1 9.1M6.9 38.9L9.1 41.1M38.9 38.9L41.1 41.1', strokeWidth: 0.8, color: 'surface-2' },
        ],
      },
    },
  },
  AssistantMessage: { backgroundColor: 'surface-1', radius: 2, paddingX: 16, paddingY: 11, borderColor: 'border', borderWidth: 1 },
  ToolUse: { color: 'text-secondary', fontFamily: ['code'], backgroundColor: 'surface-1', borderColor: 'border', borderWidth: 1, radius: 2, paddingX: 10 },
}

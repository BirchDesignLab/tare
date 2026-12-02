// Meniscus's sound, as the numbers `$.theme.set` takes (ThemeSound): a low glass hum with a fizz while the cache is warm,
// silence once it is cold, bell cues. No drone past the line (LOCKED): the line crossed is told by the scene, not the room.

import type { ThemeSound } from 'claude-code'

/** The hum of a glass of something alive: a low fifth, pink air, a fizz, and now and then a bell. */
const AMBIENCE: NonNullable<ThemeSound['ambience']> = {
  reverb: 0.3,
  layers: [
    // the hum: A1 and E2
    { wave: 'sine', notes: ['A1', 'E2'], drone: true, gain: 0.16, filter: { type: 'lowpass', hz: 320 } },
    // air
    { wave: 'pink', drone: true, gain: 0.05 },
    // the fizz
    { wave: 'crackle', scatter: 0.7, gain: 0.03 },
    // a bell on the rim, E minor pentatonic from E6 to D7
    { wave: 'bell', notes: ['E6', 'G6', 'A6', 'B6', 'D7'], scatter: 0.05, gain: 0.05, release: 1.6 },
  ],
}

const CUES: NonNullable<ThemeSound['cues']> = {
  // a bell that falls
  send: { layers: [{ wave: 'bell', notes: ['A5'], glide: -3, gain: 0.08, release: 0.8 }] },
  // a small bell
  tool: { layers: [{ wave: 'bell', notes: ['E7'], gain: 0.04, release: 0.4 }] },
  // a pink sweep
  compact: { layers: [{ wave: 'pink', gain: 0.1, attack: 0.3, release: 1, filter: { type: 'bandpass', hz: 300, to: 3200 } }] },
  // two bells, up
  done: { reverb: 0.3, layers: [{ wave: 'bell', notes: ['E5', 'B5'], step: 0.16, gain: 0.08, release: 1.2 }] },
  // G5 twice
  ask: { reverb: 0.3, layers: [{ wave: 'bell', notes: ['G5', 'G5'], step: 0.2, gain: 0.08, release: 0.9 }] },
  // a low triangle
  error: { layers: [{ wave: 'triangle', notes: ['G3'], gain: 0.2, attack: 0.005, release: 0.4 }] },
  // a pentatonic bell, left to right
  click: { layers: [{ wave: 'bell', notes: ['C6', 'D6', 'E6', 'G6', 'A6'], gain: 0.05, release: 0.6 }] },
}

/** Ambience while the cache is warm or cooling, none once it is cold; the cues are the same in both. */
export const soundFor = (cold: boolean): ThemeSound => (cold ? { cues: CUES } : { ambience: AMBIENCE, cues: CUES })

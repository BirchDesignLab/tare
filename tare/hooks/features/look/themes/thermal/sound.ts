// Thermal's ThemeSound (round-3/thermal/theme.md): a warm hum while the cache is warm, thinner with a few high ticks while
// it cools, silence once it is cold; the cues are a thermal printer's (a head sweep, a row of ticks, a bell at the end).

import type { ThemeSound } from 'claude-code'

import type { LookState } from '../../types'

/** The hum: brown noise through a low filter and two low sine notes (A1, E2), quieter by `scale`. */
const hum = (scale: number) =>
  [
    { wave: 'brown', drone: true, gain: 0.22 * scale, filter: { type: 'lowpass', hz: 280, to: 420 } },
    { wave: 'sine', drone: true, notes: ['A1', 'E2'], gain: 0.08 * scale, tremolo: { hz: 0.12, depth: 0.3 } },
  ] as const

const CUES: NonNullable<ThemeSound['cues']> = {
  send: {
    layers: [
      { wave: 'pink', gain: 0.25, release: 0.35, filter: { type: 'bandpass', hz: 400, to: 1600 } },
      { wave: 'sine', notes: ['G2'], gain: 0.12 },
    ],
  },
  tool: { layers: [{ wave: 'white', gain: 0.1, release: 0.03, filter: { type: 'bandpass', hz: 1900 } }] },
  done: {
    layers: [
      { wave: 'square', notes: [2600, 2600, 2600, 2600, 2600], step: 0.05, gain: 0.05 },
      { wave: 'bell', notes: [0, 0, 0, 0, 0, 0, 'E4'], step: 0.05, gain: 0.18, release: 1.2 },
    ],
  },
  ask: { layers: [{ wave: 'bell', notes: ['C5', 'G5'], step: 0.22, gain: 0.15 }] },
  error: { layers: [{ wave: 'triangle', notes: ['A3'], glide: -5, gain: 0.2 }] },
  compact: { layers: [{ wave: 'white', gain: 0.2, release: 0.6, filter: { type: 'bandpass', hz: 4000, to: 600 } }] },
  click: { layers: [{ wave: 'bell', notes: ['C4', 'E4', 'G4', 'B4', 'D5'], gain: 0.08 }] },
}

/** Ambience by warmth: the warm hum; the same at 0.45 with a sparse bell scatter while cooling; none when cold. Cues always. */
export const soundOf = (state: Pick<LookState, 'warmth'>): ThemeSound => {
  if (state.warmth === 'cold') return { cues: CUES }
  if (state.warmth === 'warm') return { ambience: { layers: hum(1), reverb: 0.2 }, cues: CUES }

  return {
    ambience: {
      layers: [...hum(0.45), { wave: 'bell', scatter: 0.5, notes: ['C7', 'D7', 'E7', 'G7'], gain: 0.04, release: 0.5 }],
      reverb: 0.2,
    },
    cues: CUES,
  }
}

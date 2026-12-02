// Balance: a watchmaker's balance. Brass on black lacquer by night, blued steel on white enamel by day, one red for the
// line. The backdrop is a great dial (context against the 300k line), a balance wheel and a power reserve (the cache),
// and a lamp. Its words, sound and message style are in this folder; the contract is ../README.md.

import type { ThemeSetArgs } from 'claude-code'

import { makeColors } from '../../make-colors.js'
import { altText } from '../../text'
import type { BackdropSurface, LookState, LookTheme } from '../../types'
import { DEFINITION, palette } from './palette'
import { gauge } from './gauge'
import { buildScene } from './scene'
import { STYLE, soundFor } from './sound'

let colors: ThemeSetArgs['colors']

/** Both modes through `makeColors`, once. */
const colorsOf = (): ThemeSetArgs['colors'] => {
  colors ??= makeColors(DEFINITION).theme

  return colors
}

const themeArgs = (state: LookState): ThemeSetArgs => ({
  colors: colorsOf(),
  backdrop: { scene: 'balance', glass: false },
  sound: soundFor(state.warmth === 'cold'),
  style: STYLE,
})

/**
 * The context after each of the last calls, in thousands, when the state carries them (an optional `calls` list of
 * tokens, newest last). The contract's `LookState` has no such list yet, so until it does the scene shows the one pip
 * it has: the current call.
 */
const callsOf = (state: LookState): readonly number[] => {
  const calls = (state as LookState & { calls?: readonly number[] }).calls

  if (!Array.isArray(calls) || calls.length === 0) return [state.ctx / 1000]

  return calls.slice(-9).map(v => v / 1000)
}

const backdrop = (state: LookState, _surface: BackdropSurface) => ({
  type: 'Svg' as const,
  props: {
    source: buildScene({
      ctxK: state.ctx / 1000,
      over: state.over,
      warmth: state.warmth,
      minutes: state.warmth === 'cold' ? 0 : state.minutesToCold,
      calls: callsOf(state),
    }),
    alt: altText(state),
  },
})

export const balance: LookTheme = {
  id: 'balance',
  title: 'Balance',
  blurb: "A watchmaker's balance: a needle on the context scale, the line in red.",
  palette,
  themeArgs,
  backdrop,
  gauge,
}

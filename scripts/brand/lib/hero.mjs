// The README hero: one weighing of about 14 s told across the three looks, then a hold.
//
//   Balance   six calls land on the zeroed scale; the needle steps up to 214k of the 300k line
//   Meniscus  the level rises from 214k to the 300k line (Viridian liquid) and rests on it
//   Thermal   it crosses the line; the band turns and "Hand off · $0.15" lights
//   Balance   it fades back to Balance's end frame, calm, and holds there
//
// Three layers on one clock (hero-timeline.mjs), crossfaded in CSS: Balance underneath, always there, with its end
// frame as its static markup; Meniscus and Thermal above it, each fading in over the last and out at its turn. The
// legs share the scale geometry (400k y72, 300k y184, 0k y520) and Balance's plate (rect at .5, rx 14, inner
// hairline). The colours are the dark palette's, whatever the reader's theme; nothing follows prefers-color-scheme. Under
// prefers-reduced-motion (motion only) every animation stops and the markup is Balance's end frame. No script, no
// live text, no external reference. `heroStill` is that end frame alone, for anything that wants a still.
import { balanceLeg, H, W } from './hero-balance.mjs'
import { compact } from './hero-compact.mjs'
import { meniscusLeg } from './hero-meniscus.mjs'
import { thermalLeg } from './hero-thermal.mjs'
import { anim, LEG } from './hero-timeline.mjs'
import { SV } from './svg.mjs'

const LABEL =
  'Tare. One weighing told across three looks: six calls land on a zeroed scale in Balance, the level rises to the 300k line in Meniscus, Hand off lights up in Thermal, and it settles back on Balance at 214k of 300k, 86k to the line.'
const STILL_LABEL = 'Tare. A zeroed scale: six calls have landed on the pan and the needle stands at 214k of the 300k line, 86k to go.'

/** Balance's end frame: six calls on the pan, the needle at 214k of 300k. */
export const heroStill = P => SV(W, H, compact(balanceLeg(P, { animated: false }).body), STILL_LABEL)

export const hero = P => {
  const b = balanceLeg(P)
  const m = meniscusLeg(P)
  const t = thermalLeg(P)
  const fades = [
    anim('lm', [[LEG.meniscusIn[0], 'opacity:0'], [LEG.meniscusIn[1], 'opacity:1'], [LEG.meniscusOut, 'opacity:1'], [LEG.meniscusOut + 0.01, 'opacity:0']], 'ease-in-out'),
    anim('lt', [[LEG.thermalIn[0], 'opacity:0'], [LEG.thermalIn[1], 'opacity:1'], [LEG.thermalOut[0], 'opacity:1'], [LEG.thermalOut[1], 'opacity:0']], 'ease-in-out'),
  ].join('')
  const css = `${b.css}${m.css}${t.css}${fades}@media (prefers-reduced-motion:reduce){*{animation:none!important}}`

  return SV(W, H, compact(`<style>${css}</style>${b.body}<g class="lm" opacity="0">${m.body}</g><g class="lt" opacity="0">${t.body}</g>`), LABEL)
}

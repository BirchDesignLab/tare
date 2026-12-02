// The cycling hero's clock. One weighing told across three themes, on one timeline in seconds. Every animation in the
// file runs for TOTAL seconds from the moment the image loads, plays once, and ends on its last keyframe (`both`), so
// the legs stay in step without a script and the hold after the last crossfade is just the end of the clock.
//
//   0.0 -  4.7   Balance: six calls land on the zeroed scale, the needle steps to 214k
//   4.7 - 10.7   Meniscus: the level rises from 214k to the 300k line and rests on it (fades in 4.7-5.3)
//  10.1 - 13.5   Thermal: the level crosses the line, the band turns, Hand off lights (fades in 10.1-10.7)
//  13.5 - 14.1   Thermal fades out onto Balance's end frame, which waited underneath; the clock then holds
export const TOTAL = 14.4

export const LEG = {
  meniscusIn: [4.7, 5.3],
  meniscusOut: 10.8, // the instant Thermal has fully covered it
  thermalIn: [10.1, 10.7],
  thermalOut: [13.5, 14.1],
}

const r3 = n => +n.toFixed(3)
/** A time in seconds as a keyframe percentage of the whole clock. */
export const pc = t => `${r3((t / TOTAL) * 100)}%`

/**
 * One animation. `frames` is [[seconds, 'declarations'], ...] in time order. The clock is padded at both ends with the
 * first and last frame so the element holds its first state before its turn and its last state after it (a CSS
 * animation only holds an end state that is written at 100%).
 */
export const anim = (cls, frames, timing = 'linear') => {
  const f = frames.slice()
  if (f[0][0] > 0) f.unshift([0, f[0][1]])
  if (f[f.length - 1][0] < TOTAL) f.push([TOTAL, f[f.length - 1][1]])
  // frames that share a declaration and touch each other collapse into one rule: 0%,12%{...}
  const out = []
  for (const [t, d] of f) {
    const last = out[out.length - 1]
    if (last && last.d === d) last.t.push(pc(t))
    else out.push({ t: [pc(t)], d })
  }
  // a repeated declaration inside a hold keeps only its two ends (the first and the last), never the middle
  const rules = out.map(({ t, d }) => `${t.length > 2 ? `${t[0]},${t[t.length - 1]}` : t.join(',')}{${d}}`).join('')

  return `.${cls}{animation:${cls} ${TOTAL}s ${timing} both}@keyframes ${cls}{${rules}}`
}

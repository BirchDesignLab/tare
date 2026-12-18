// The cache clock: a surface module (a `Client`), so it ticks by itself on the drawing thread with no redraw from the
// hooks. Two views of one clock:
//   view 'beside'    BesidePrompt's cell, two rows of a steady width: `cache 52m` over `next $0.11`; within the cooling
//                    window of the TTL (10 minutes of a 1h cache, 2 of a 5m one) `cache 3:39` over `cold $2.60`; cold,
//                    `cache cold` over `cold $2.60`.
//                    A kept cache says `kept 52m` in place of `cache 52m`.
//   view 'countdown' one run of text for an alarm row: `cools in 3:39`; at zero `cold now`.
// Self-contained: it runs on the drawing thread, with no `$` and none of the plugin's other files.

type Props = {
  view: 'beside' | 'countdown'
  /** When the cache goes cold (ms since the epoch). */
  coldAt: number
  /** The cooling window of this TTL in ms: the last 10 minutes of a 1h cache, the last 2 of a 5m one. */
  cooling: number
  /** The next call's price on a warm cache and on a cold one, as drawn (`$0.11`). */
  next: string
  cold: string
  /** A Keep warm (or a planned ping) holds the cache: the label says `kept`, not `cache`, until it is cold. */
  isKept?: boolean
}

type Clock = { at: number }

/** The width of the cell: `cache 1h 59m` and `cold $12.40` fit. */
export const WIDTH = 12

const pad = (text: string): string => text.padEnd(WIDTH)

const mmss = (ms: number): string => {
  const seconds = Math.max(0, Math.ceil(ms / 1000))

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const minutes = (ms: number): string => {
  const total = Math.max(1, Math.floor(ms / 60_000))

  return total < 60 ? `${total}m` : total % 60 === 0 ? `${total / 60}h` : `${Math.floor(total / 60)}h ${total % 60}m`
}

export type ClockLines = { top: string; bottom: string; stage: 'warm' | 'cooling' | 'cold' }

/** What the cell says at `now`. Exported for the tests. */
export const linesAt = (now: number, p: Props): ClockLines => {
  const left = p.coldAt - now
  if (left <= 0) return { top: pad('cache cold'), bottom: pad(`cold ${p.cold}`), stage: 'cold' }
  const word = p.isKept === true ? 'kept' : 'cache'
  if (left <= p.cooling) return { top: pad(`${word} ${mmss(left)}`), bottom: pad(`cold ${p.cold}`), stage: 'cooling' }

  return { top: pad(`${word} ${minutes(left)}`), bottom: pad(`next ${p.next}`), stage: 'warm' }
}

/** `cools in 3:39` (a minute-resolution `cools in 52m` before the cooling window); `cold now` once it is (the row says `Cache` before it). */
export const countdownAt = (now: number, p: Props): string => {
  const left = p.coldAt - now

  return left <= 0 ? 'cold now' : `cools in ${left <= p.cooling ? mmss(left) : minutes(left)}`
}

type Surface = {
  elements: { Box: (props: Record<string, unknown>) => unknown; Text: (props: Record<string, unknown>) => unknown }
  state: Clock | undefined
  setState: (next: Clock) => void
  every: (ms: number, fn: () => void) => () => void
  isMotionReduced?: boolean
}

const COLORS = { warm: undefined, cooling: 'warning', cold: 'subtle' } as const

export default function CacheClock(p: Props, surface: Surface): unknown {
  // Start the tick once, while there is no state yet; a tick sets the time and the function draws again.
  if (surface.state === undefined) surface.every(1000, () => surface.setState({ at: Date.now() }))
  const now = surface.state?.at ?? Date.now()
  const { Box, Text } = surface.elements
  if (p.view === 'countdown') return Text({ children: countdownAt(now, p), color: p.coldAt - now <= p.cooling ? 'warning' : undefined })
  const lines = linesAt(now, p)

  return Box({
    flexDirection: 'column',
    children: [Text({ key: 'clock', children: lines.top, color: COLORS[lines.stage] }), Text({ key: 'price', children: lines.bottom, dimColor: true })],
  })
}

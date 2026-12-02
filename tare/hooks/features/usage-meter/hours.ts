// The Meter's hour-of-week map: when in the week the month's spend falls, from the ledgers' hourly spend. Text rows for
// the terminal, an Svg for the desktop, and the busiest hour in words for both (every chart has its number in text).

import { paletteCss } from '../../shared/modecss'
import type { PalettePair } from '../../shared/modecss'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
const BARS = '▁▂▃▄▅▆▇█'
const usd = (n: number): string => (n >= 100 ? `$${Math.round(n)}` : n >= 10 ? `$${n.toFixed(1)}` : `$${n.toFixed(2)}`)

/** Spend by weekday (Mon first) and local hour, summed over the month's `YYYY-MM-DDTHH` keys. */
export const weekGrid = (byHour: Readonly<Record<string, number>> | undefined): number[][] => {
  const grid = DAYS.map(() => Array.from({ length: 24 }, () => 0))
  for (const [key, cost] of Object.entries(byHour ?? {})) {
    const [y, m, d, h] = [Number(key.slice(0, 4)), Number(key.slice(5, 7)), Number(key.slice(8, 10)), Number(key.slice(11, 13))]
    if ([y, m, d, h].some(n => !Number.isFinite(n))) continue
    const day = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
    const row = grid[day]
    if (row !== undefined && h >= 0 && h < 24) row[h] = (row[h] ?? 0) + cost
  }

  return grid
}

export type Busiest = { day: string; hour: number; cost: number }

/** The costliest weekday-hour, or undefined when nothing was spent. */
export const busiest = (grid: readonly (readonly number[])[]): Busiest | undefined => {
  let best: Busiest | undefined
  grid.forEach((row, d) =>
    row.forEach((cost, hour) => {
      if (cost > 0 && (best === undefined || cost > best.cost)) best = { day: DAYS[d] ?? '', hour, cost }
    }),
  )

  return best
}

const hh = (n: number): string => `${String(n).padStart(2, '0')}:00`

/** `busiest: Tue 10:00-11:00 · $3.10 that hour`, or why there is none. */
export const busiestText = (grid: readonly (readonly number[])[]): string => {
  const top = busiest(grid)

  return top === undefined ? 'no spend by the hour yet (ledgers from before 1.6.0 and backfilled ones keep no hours)' : `busiest: ${top.day} ${hh(top.hour)}-${hh((top.hour + 1) % 24)} · ${usd(top.cost)} that hour`
}

/** One text row per weekday: `Mon ▁▁▁▂▅▇█▆...` over the 24 hours, scaled to the month's busiest hour. */
export const hourRows = (grid: readonly (readonly number[])[]): string[] => {
  const top = Math.max(0, ...grid.flat())

  return grid.map((row, d) => `${DAYS[d]} ${row.map(v => (v <= 0 || top <= 0 ? '·' : (BARS[Math.min(7, Math.floor((v / top) * 7.999))] ?? '·'))).join('')}`)
}

/** The map as Svg: a cell per weekday-hour, the strongest the month's busiest; both modes' colors in its own style. */
export const hourMapSvg = (grid: readonly (readonly number[])[], colors: PalettePair): string => {
  const top = Math.max(0, ...grid.flat())
  const cw = 12
  const ch = 10
  const x0 = 26
  const cells: string[] = []
  grid.forEach((row, d) => {
    cells.push(`<text x="0" y="${d * (ch + 1) + 8}" font-size="8" font-family="sans-serif" class="f-inkMuted">${DAYS[d]}</text>`)
    row.forEach((v, h) => {
      const opacity = v <= 0 || top <= 0 ? 0.25 : Math.round((0.15 + 0.85 * (v / top)) * 100) / 100
      cells.push(`<rect x="${x0 + h * (cw + 1)}" y="${d * (ch + 1)}" width="${cw}" height="${ch}" rx="1.5" class="${v > 0 ? 'f-inkSoft' : 'f-hair'}" opacity="${opacity}"/>`)
    })
  })
  const w = x0 + 24 * (cw + 1)
  const hours = [0, 6, 12, 18].map(h => `<text x="${x0 + h * (cw + 1)}" y="${7 * (ch + 1) + 8}" font-size="8" font-family="sans-serif" class="f-inkMuted">${String(h).padStart(2, '0')}</text>`)

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${7 * (ch + 1) + 12}" preserveAspectRatio="xMinYMid meet"><style>${paletteCss(colors)}</style>${cells.join('')}${hours.join('')}</svg>`
}

/** The map's `alt`: the busiest hour is in the words too. */
export const hourMapAlt = (grid: readonly (readonly number[])[]): string => `When you spend, by weekday and hour; ${busiestText(grid)}`

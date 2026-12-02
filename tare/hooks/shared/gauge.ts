// The context gauge on the shared 0-400k scale with the 300k line at 75%: an Svg on the desktop, text in the terminal,
// and the words both carry. Pure; the colors arrive as a pair of palettes (modecss.ts).

import { paletteCss } from './modecss'
import type { PalettePair } from './modecss'
import { LINE, SCALE } from './scale'

const kilo = (n: number): string => (n >= 999_500 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)))

/** `214k of 300k · 86k to the line · ≈ 9 calls to the line`; past the line `332k of 300k · 32k past the line`. */
export const restText = (ctx: number, calls?: number): string =>
  ctx > LINE
    ? `${kilo(ctx)} of ${kilo(LINE)} · ${kilo(ctx - LINE)} past the line`
    : `${kilo(ctx)} of ${kilo(LINE)} · ${kilo(LINE - ctx)} to the line${calls === undefined ? '' : ` · ≈ ${calls} call${calls === 1 ? '' : 's'} to the line`}`

/** The Svg's `alt`: the number is never only a picture. */
export const gaugeAlt = (ctx: number): string =>
  ctx > LINE ? `Context ${kilo(ctx)}, ${kilo(ctx - LINE)} past the ${kilo(LINE)} line` : `Context ${kilo(ctx)} of ${kilo(LINE)}, ${kilo(LINE - ctx)} to the line`

const W = 420
const H = 30
const BASE = 20
/** The scale's x in the viewBox: 1 unit a thousand tokens, 6 in from the left. */
const X = (tokens: number): number => 6 + Math.min(Math.max(tokens, 0), SCALE) / 1000
const f1 = (n: number): string => String(Math.round(n * 10) / 10)

export type GaugeInput = {
  ctx: number
  /** The last calls' contexts, oldest first: pips on the inner track, their spacing the pace. */
  pips?: readonly number[]
  colors: PalettePair
}

/**
 * The band's gauge as Svg source: a ruled scale, the red zone past the line and the overflow mark, a fill and a needle
 * at the context, a pip for each recent call. Geometry is in viewBox units (no `slice`); both modes' colors are in
 * its own style. The normal level is ink (a look's `accent` may itself be red, as Thermal's is by day): red, `danger`,
 * is the line, what is past it, and nothing else.
 */
export const gaugeSvg = (g: GaugeInput): string => {
  const over = g.ctx > LINE
  const parts: string[] = []
  parts.push(`<rect x="${X(0)}" y="${BASE - 1}" width="${X(SCALE) - X(0)}" height="2" class="f-hair"/>`)
  parts.push(`<rect x="${X(LINE)}" y="${BASE - 1.5}" width="${X(SCALE) - X(LINE)}" height="3" class="f-danger"/>`)
  for (let v = 0; v <= 400; v += 10) {
    const major = v % 100 === 0
    const len = major ? 8 : v % 50 === 0 ? 5 : 2.5
    parts.push(
      `<line x1="${f1(X(v * 1000))}" x2="${f1(X(v * 1000))}" y1="${BASE}" y2="${BASE - len}" class="${v >= 300 ? 's-danger' : 's-inkMuted'}" stroke-width="${major ? 1.3 : 0.7}"/>`,
    )
  }
  parts.push(`<path d="M${X(SCALE) + 5} ${BASE}l6 -3.5v7z" class="f-danger" opacity=".75"/>`)
  const reach = Math.min(g.ctx, LINE)
  if (reach > 0) parts.push(`<rect x="${X(0)}" y="${BASE - 3}" width="${f1(X(reach) - X(0))}" height="6" class="f-inkSoft" opacity=".35"/>`)
  if (over) parts.push(`<rect x="${X(LINE)}" y="${BASE - 3}" width="${f1(X(g.ctx) - X(LINE))}" height="6" class="f-danger" opacity=".5"/>`)
  const pips = g.pips ?? []
  pips.forEach((v, i) => {
    parts.push(
      `<circle cx="${f1(X(v))}" cy="${BASE + 6}" r="1.6" class="${v > LINE ? 'f-danger' : 'f-inkSoft'}" opacity="${f1(0.3 + (0.7 * (i + 1)) / pips.length)}"/>`,
    )
  })
  parts.push(`<line x1="${f1(X(g.ctx))}" x2="${f1(X(g.ctx))}" y1="${BASE - 14}" y2="${BASE + 4}" class="${over ? 's-danger' : 's-ink'}" stroke-width="2"/>`)

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMinYMid meet"><style>${paletteCss(g.colors)}</style>${parts.join('')}</svg>`
}

export type TextCell = { text: string; kind: 'fill' | 'over' | 'empty' | 'line' }

/**
 * The terminal's gauge: one cell per 1/`width` of the scale, filled up to the context, the line a bar at 75%, what
 * is past it marked `over`. Runs of one kind are joined, so a row is a few Texts.
 */
export const textGauge = (ctx: number, width = 40): TextCell[] => {
  const lineAt = Math.round(0.75 * width)
  const cells: TextCell[] = []
  for (let i = 0; i < width; i++) {
    const at = ((i + 0.5) / width) * SCALE
    const isFilled = at <= ctx
    const kind: TextCell['kind'] = i === lineAt ? 'line' : isFilled ? (i > lineAt ? 'over' : 'fill') : 'empty'
    const text = kind === 'line' ? '┃' : isFilled ? '█' : '░'
    const last = cells[cells.length - 1]
    if (last !== undefined && last.kind === kind && kind !== 'line') last.text += text
    else cells.push({ text, kind })
  }

  return cells
}

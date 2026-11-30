import type { ModelUsage } from 'claude-code'

import { FALLBACK, FALLBACK_NAME, LIST_PRICES } from '../../shared/prices'
import type { Price } from '../../shared/prices'

// For the review pane's one line and the cold-resume toast; usage-meter's ledger stays the record. The table is
// tare's shared one (shared/prices.ts); these helpers are handoff's own, as the mod built them on its copy.

/** A price and whether it is a guess: a model no row matches is priced as FALLBACK. */
export type Priced = { usd: number; isEstimate: boolean }

const priceOf = (model: string, ctx: number): { p: Price; isEstimate: boolean } => {
  const listed = LIST_PRICES.find(([re]) => re.test(model))?.[1]
  const p = listed ?? FALLBACK

  return { p: ctx > 100_000 && p.over100k !== undefined ? p.over100k : p, isEstimate: listed === undefined }
}

const writeX = (ttl: '5m' | '1h'): number => (ttl === '1h' ? 2 : 1.25)

export const costOf = (model: string, u: ModelUsage, ttl: '5m' | '1h'): Priced => {
  const { p, isEstimate } = priceOf(model, u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens)
  const usd =
    (u.input_tokens * p.in +
      u.output_tokens * p.out +
      u.cache_read_input_tokens * p.read +
      u.cache_creation_input_tokens * p.in * writeX(ttl)) /
    1e6

  return { usd, isEstimate }
}

/** What writing `tokens` of context into the cache costs: a cold rebuild's price. */
export const rebuildOf = (model: string, tokens: number, ttl: '5m' | '1h'): Priced => {
  const { p, isEstimate } = priceOf(model, tokens)

  return { usd: (tokens * p.in * writeX(ttl)) / 1e6, isEstimate }
}

/** ` est. (priced as Opus 5.5)` after a guessed price; nothing after a listed one. */
export const estMark = (isEstimate: boolean | undefined): string => (isEstimate === true ? ` est. (priced as ${FALLBACK_NAME})` : '')

export const usd = (n: number): string => (n >= 10 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`)

export const tok = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

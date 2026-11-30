import type { ModelUsage } from 'claude-code'

import { FALLBACK } from '../../shared/prices'
import type { Price, PriceRow } from '../../shared/prices'

export type CacheTtl = '5m' | '1h'

// The price table is tare's one copy (shared/prices.ts, generated from scripts/pricing/prices.json); re-exported here
// so the meter's files and the backfill script import it from where they always did.
export { ALIASES, FALLBACK, FALLBACK_NAME, LIST_PRICES, modelFamily } from '../../shared/prices'
export type { Family, Price, PriceRow } from '../../shared/prices'

const isPrice = (value: unknown): value is Price => {
  if (typeof value !== 'object' || value === null) return false
  const fields = value as Record<string, unknown>

  return ['in', 'out', 'read'].every(key => typeof fields[key] === 'number')
}

/** `{"opus-5-5": {"in": 4, "out": 20, "read": 0.2}}`: each key a model regex, put ahead of the list prices. */
export const parseOverrides = (json: string): PriceRow[] => {
  if (json.trim() === '') return []
  try {
    const parsed: unknown = JSON.parse(json)
    if (typeof parsed !== 'object' || parsed === null) return []

    return Object.entries(parsed).flatMap(([pattern, price]) =>
      isPrice(price) ? [[new RegExp(pattern), price] as const] : [],
    )
  } catch {
    return []
  }
}

/** Whether a row (an override or a list price) prices the model; else it is priced as FALLBACK, an estimate. */
export const isPriced = (table: readonly PriceRow[], model: string): boolean => table.some(([pattern]) => pattern.test(model))

export const contextOf = (u: ModelUsage): number =>
  u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens

export const priceOf = (table: readonly PriceRow[], model: string, ctx: number): Price => {
  const price = table.find(([pattern]) => pattern.test(model))?.[1] ?? FALLBACK

  return ctx > 100_000 && price.over100k !== undefined ? price.over100k : price
}

export const writeMultiplier = (ttl: CacheTtl | undefined): number => (ttl === '1h' ? 2 : 1.25)

/** `cw1h`: the part of the cache write a transcript says went to the 1h cache; the rest is priced at `ttl`. */
export const callCost = (
  table: readonly PriceRow[],
  model: string,
  u: ModelUsage,
  ttl: CacheTtl | undefined,
  cw1h = 0,
): number => {
  const p = priceOf(table, model, contextOf(u))

  return (
    (u.input_tokens * p.in +
      (u.cache_creation_input_tokens - cw1h) * p.in * writeMultiplier(ttl) +
      cw1h * p.in * 2 +
      u.cache_read_input_tokens * p.read +
      u.output_tokens * p.out) /
    1e6
  )
}

/** What writing `ctx` tokens to the cache again costs over reading them: the price of a cold cache. */
export const rebuildCost = (
  table: readonly PriceRow[],
  model: string,
  ctx: number,
  ttl: CacheTtl | undefined,
): number => {
  const p = priceOf(table, model, ctx)

  return (ctx * (p.in * writeMultiplier(ttl) - p.read)) / 1e6
}

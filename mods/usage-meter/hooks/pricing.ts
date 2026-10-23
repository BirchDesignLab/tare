import type { ModelUsage } from 'claude-code'

export type CacheTtl = '5m' | '1h'
export type Price = { in: number; out: number; read: number; over100k?: Price }
export type PriceRow = readonly [RegExp, Price]

// Per million tokens: input, output, cache read. A cache write costs 1.25x input (5m TTL) or 2x (1h TTL).
// First match wins. List prices from platform.claude.com pricing (10-22-26), the table
// scripts/analysis/session-costs.mjs uses, so the mod and the backfill agree.
export const LIST_PRICES: readonly PriceRow[] = [
  [/fable-5-1|mythos-5-1/, { in: 10, out: 50, read: 0.25 }],
  [/fable|mythos/, { in: 10, out: 50, read: 1 }],
  [/opus-5-5/, { in: 4, out: 20, read: 0.2 }],
  [/opus/, { in: 5, out: 25, read: 0.5 }],
  [/sonnet-5-5/, { in: 2, out: 10, read: 0.1 }],
  [/sonnet-5\b/, { in: 2, out: 10, read: 0.2 }],
  [/sonnet/, { in: 3, out: 15, read: 0.3 }],
  [/haiku-5-5/, { in: 0.1, out: 0.5, read: 0.01, over100k: { in: 0.5, out: 2.5, read: 0.05 } }],
  [/haiku/, { in: 1, out: 5, read: 0.1 }],
]

// An unknown model is priced as Opus 5.5, as session-costs.mjs does.
const FALLBACK: Price = { in: 4, out: 20, read: 0.2 }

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

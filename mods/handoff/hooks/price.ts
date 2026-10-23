import type { ModelUsage } from 'claude-code'

type Price = { in: number; out: number; read: number }

// Per million tokens: input, output, cache read; a cache write costs 2x input (1h TTL) or 1.25x (5m). usage-meter's
// list prices (hooks/pricing.ts there), for the review pane's one line; usage-meter's ledger stays the record.
const PRICES: readonly (readonly [RegExp, Price])[] = [
  [/fable-5-1|mythos-5-1/, { in: 10, out: 50, read: 0.25 }],
  [/fable|mythos/, { in: 10, out: 50, read: 1 }],
  [/opus-5-5/, { in: 4, out: 20, read: 0.2 }],
  [/opus/, { in: 5, out: 25, read: 0.5 }],
  [/sonnet-5-5/, { in: 2, out: 10, read: 0.1 }],
  [/sonnet/, { in: 3, out: 15, read: 0.3 }],
  [/haiku/, { in: 1, out: 5, read: 0.1 }],
]

const priceOf = (model: string): Price => PRICES.find(([re]) => re.test(model))?.[1] ?? { in: 4, out: 20, read: 0.2 }

export const costOf = (model: string, u: ModelUsage, ttl: '5m' | '1h'): number => {
  const p = priceOf(model)

  return (
    (u.input_tokens * p.in +
      u.output_tokens * p.out +
      u.cache_read_input_tokens * p.read +
      u.cache_creation_input_tokens * p.in * (ttl === '1h' ? 2 : 1.25)) /
    1e6
  )
}

/** What writing `tokens` of context into the cache costs: a cold rebuild's price. */
export const rebuildOf = (model: string, tokens: number, ttl: '5m' | '1h'): number =>
  (tokens * priceOf(model).in * (ttl === '1h' ? 2 : 1.25)) / 1e6

export const usd = (n: number): string => (n >= 10 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`)

export const tok = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

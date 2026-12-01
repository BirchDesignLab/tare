// The price table for Node scripts, read from prices.json: the one source (sync.mjs writes tare's copy from the
// same file). Import this in a script that prices calls; never copy the table into the script.
//
//   import { priceOf, costOf } from '../pricing/load.mjs'
//
// No dependencies; Node 24.22.1 or later.
import { readFileSync } from 'node:fs'

const table = JSON.parse(readFileSync(new URL('./prices.json', import.meta.url), 'utf8'))

/** A cache write costs this many times input: 5m TTL, 1h TTL. */
export const WRITE_5M = 1.25
export const WRITE_1H = 2

/** List prices per million tokens, first match wins: `[RegExp, { in, out, read, over100k? }]`. */
export const PRICES = table.rows.map(({ match, ...price }) => [new RegExp(match), price])

/** What a model no row matches is priced as. */
export const FALLBACK = { in: table.fallback.in, out: table.fallback.out, read: table.fallback.read }

/** The price of a model at a context size (all input tokens of the request): `over100k` replaces it past 100k. */
export const priceOf = (model, ctx = 0) => {
  const p = PRICES.find(([re]) => re.test(model))?.[1] ?? FALLBACK
  return ctx > 100000 && p.over100k ? p.over100k : p
}

/** All input tokens of a request: fresh, cache writes and cache reads. */
export const ctxOf = u => (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)

/** A usage block's cost in dollars, by part. Cache writes not marked 1h are priced at the 5m rate. */
export const costParts = (model, u) => {
  const p = priceOf(model, ctxOf(u))
  const cw1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const cw5 = (u.cache_creation_input_tokens || 0) - cw1h
  return {
    costIn: ((u.input_tokens || 0) * p.in) / 1e6,
    costWrite: (cw5 * p.in * WRITE_5M + cw1h * p.in * WRITE_1H) / 1e6,
    costRead: ((u.cache_read_input_tokens || 0) * p.read) / 1e6,
    costOut: ((u.output_tokens || 0) * p.out) / 1e6,
  }
}

/** A usage block's cost in dollars. */
export const costOf = (model, u) => {
  const c = costParts(model, u)
  return c.costIn + c.costWrite + c.costRead + c.costOut
}

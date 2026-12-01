#!/usr/bin/env node
// One-off, run on 11-30-26: replaced the hand-copied price table in four scripts with an import of load.mjs.
// Kept as the record of what was replaced; running it again finds no table and exits 1.
//
//   node scripts/pricing/use-loader.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../../', import.meta.url)

/** Replaces from the line starting `from` through the line starting `through` (inclusive) with `lines`. */
const swap = (text, from, through, lines) => {
  const all = text.split('\n')
  const a = all.findIndex(l => l.startsWith(from))
  const b = all.findIndex((l, i) => i >= a && l.startsWith(through))
  if (a < 0 || b < 0) throw new Error(`no block ${from} .. ${through}`)
  // The block ends at the first line that is exactly `}` or `]` at or after `through`.
  const end = all.findIndex((l, i) => i >= b && /^[}\]]\r?$/.test(l))
  return [...all.slice(0, a), ...lines, ...all.slice(end + 1)].join('\n')
}

const edit = (file, change) => {
  const url = new URL(file, root)
  const before = readFileSync(url, 'utf8')
  const eol = before.includes('\r\n') ? '\r\n' : '\n'
  const after = change(before.replace(/\r\n/g, '\n')).replace(/\n/g, eol)
  if (after === before) throw new Error(`${file}: nothing changed`)
  writeFileSync(url, after)
  console.log(`rewrote ${file}`)
}

const sub = (text, a, b) => {
  if (!text.includes(a)) throw new Error(`miss: ${a}`)
  return text.replace(a, b)
}

edit('scripts/analysis/session-costs.mjs', t => {
  t = swap(t, 'const PRICES = [', 'const priceOf', [])
  t = sub(t, "import readline from 'node:readline'\n", "import readline from 'node:readline'\n\nimport { costParts, ctxOf } from '../pricing/load.mjs'\n")
  t = sub(t, '// Prices are per million tokens; edit PRICES when list prices change.', '// Prices are list prices per million tokens, from scripts/pricing/prices.json (scripts/pricing/load.mjs).')
  t = sub(
    t,
    '// Per MTok: input, output, cache read. Cache writes cost 1.25x input (5m TTL) or 2x input (1h TTL).\n// First match wins; list prices from platform.claude.com/docs/en/about-claude/pricing (10-22-26).\n// Haiku 5.5 is priced higher for prompts over 100k tokens.\n',
    '',
  )
  const a = t.indexOf('  const p = priceOf(model, (u.input_tokens')
  const b = t.indexOf('  const cost = parts.costIn', a)
  if (a < 0 || b < 0) throw new Error('session-costs: add()')
  t = `${t.slice(0, a)}  const cw1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0\n  const cw5 = (u.cache_creation_input_tokens || 0) - cw1h\n  const parts = costParts(model, u)\n${t.slice(b)}`
  return sub(t, '  const ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)\n', '  const ctx = ctxOf(u)\n')
})

edit('scripts/analysis/tool-mix.mjs', t => {
  t = swap(t, 'const PRICES = [', 'function costOf', [])
  t = sub(t, "import readline from 'node:readline'\n", "import readline from 'node:readline'\n\nimport { costOf } from '../pricing/load.mjs'\n")
  return sub(t, '(see PRICES, same table as session-costs.mjs)', '(list prices from scripts/pricing/prices.json)')
})

edit('scripts/analysis/waste-census.mjs', t => {
  t = swap(t, 'const PRICES = [', 'function costOf', [])
  t = sub(t, 'const ctxOf = (u) => (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)\n', '')
  t = sub(t, "import readline from 'node:readline'\n", "import readline from 'node:readline'\n\nimport { costOf, ctxOf, priceOf, WRITE_1H, WRITE_5M } from '../pricing/load.mjs'\n")
  t = sub(t, '(prev?.ttl1h ?? call.ttl1h) ? 2 : 1.25', '(prev?.ttl1h ?? call.ttl1h) ? WRITE_1H : WRITE_5M')
  return sub(t, 'Prices: same table as session-costs.mjs (list prices, 10-22-26).', 'Prices: list prices from scripts/pricing/prices.json.')
})

edit('scripts/probes/handoff-fork/context-bands.mjs', t => {
  t = swap(t, 'const PRICES = [', 'const PRICES = [', [])
  t = sub(t, '// Per million: input, output, cache read; a 1h write is 2x input. The table usage-meter uses.\n', '// List prices from scripts/pricing/prices.json. A cache write with no TTL breakdown is priced as a 1h write.\n')
  t = sub(t, "import { join } from 'node:path'\n", "import { join } from 'node:path'\n\nimport { ctxOf, priceOf, WRITE_1H, WRITE_5M } from '../../pricing/load.mjs'\n")
  t = sub(t, '  const [i, o, r] = PRICES.find(([re]) => re.test(model))?.[1] ?? [4, 20, 0.2]\n', '  const { in: i, out: o, read: r } = priceOf(model, ctxOf(u))\n')
  return sub(t, 'w1h * i * 2 + w5m * i * 1.25', 'w1h * i * WRITE_1H + w5m * i * WRITE_5M')
})

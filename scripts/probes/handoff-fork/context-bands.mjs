// Baseline for handoff autopilot (idea 2): main-thread calls and their list-price cost by context size, per week.
// Why: the handoff mod's claim is fewer calls at 300k+. Run it before and some weeks after install and compare
// the 300k+ share; waste-census.mjs has no context bands.
// Usage: node scripts/probes/handoff-fork/context-bands.mjs [--since YYYY-MM-DD] [--root <projects dir>]
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const arg = (name, fallback) => {
  const at = process.argv.indexOf(name)

  return at > 0 ? process.argv[at + 1] : fallback
}
const since = Date.parse(arg('--since', '2026-10-01'))
const root = arg('--root', join(homedir(), '.claude', 'projects'))

// Per million: input, output, cache read; a 1h write is 2x input. The table usage-meter uses.
const PRICES = [
  [/fable-5-1|mythos-5-1/, [10, 50, 0.25]],
  [/fable|mythos/, [10, 50, 1]],
  [/opus-5-5/, [4, 20, 0.2]],
  [/opus/, [5, 25, 0.5]],
  [/sonnet-5-5/, [2, 10, 0.1]],
  [/sonnet/, [3, 15, 0.3]],
  [/haiku/, [1, 5, 0.1]],
]
const cost = (model, u) => {
  const [i, o, r] = PRICES.find(([re]) => re.test(model))?.[1] ?? [4, 20, 0.2]
  const c = u.cache_creation ?? {}
  const w1h = c.ephemeral_1h_input_tokens ?? u.cache_creation_input_tokens ?? 0
  const w5m = c.ephemeral_5m_input_tokens ?? 0

  return ((u.input_tokens ?? 0) * i + (u.output_tokens ?? 0) * o + (u.cache_read_input_tokens ?? 0) * r + w1h * i * 2 + w5m * i * 1.25) / 1e6
}

const BANDS = [[0, '<100k'], [100_000, '100-200k'], [200_000, '200-300k'], [300_000, '300k+']]
const bandOf = (ctx) => BANDS.filter(([floor]) => ctx >= floor).at(-1)[1]
const weekOf = (ms) => {
  const d = new Date(ms)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))

  return d.toISOString().slice(0, 10)
}

const table = new Map()
const seen = new Set()
for (const project of readdirSync(root)) {
  const dir = join(root, project)
  if (!statSync(dir).isDirectory()) continue
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.jsonl'))) {
    if (statSync(join(dir, f)).mtimeMs < since) continue
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
      let row
      try { row = JSON.parse(line) } catch { continue }
      const u = row.message?.usage
      if (row.type !== 'assistant' || row.isSidechain || u === undefined) continue
      const at = Date.parse(row.timestamp)
      // One API response spans several rows (thinking, text, tool use): count it once.
      const id = row.message.id ?? row.requestId
      if (!(at >= since) || seen.has(id)) continue
      seen.add(id)
      const ctx = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
      const key = `${weekOf(at)} ${bandOf(ctx)}`
      const t = table.get(key) ?? { calls: 0, cost: 0 }
      t.calls += 1
      t.cost += cost(row.message.model ?? '', u)
      table.set(key, t)
    }
  }
}

const weeks = [...new Set([...table.keys()].map((k) => k.split(' ')[0]))].sort()
console.log(`main-thread calls by context, since ${new Date(since).toISOString().slice(0, 10)} (${root})`)
console.log(['week', ...BANDS.map(([, b]) => b), '300k+ share of cost'].join('\t'))
for (const w of weeks) {
  const cells = BANDS.map(([, b]) => table.get(`${w} ${b}`) ?? { calls: 0, cost: 0 })
  const all = cells.reduce((n, c) => n + c.cost, 0)
  console.log([w, ...cells.map((c) => `${c.calls} $${c.cost.toFixed(0)}`), `${((100 * (cells[3]?.cost ?? 0)) / (all || 1)).toFixed(1)}%`].join('\t'))
}

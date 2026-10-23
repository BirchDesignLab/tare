#!/usr/bin/env node
// Which tools a session's main thread calls, and what those API calls cost.
// Built 10-22-26 to measure how much of a manager session goes to monitoring other sessions
// (get_usage, list_events, list_sessions, send_message) versus everything else.
//
// Usage:
//   node scripts/analysis/tool-mix.mjs [--root <projectsDir>] [--match <dir regex>] [--title <title regex>] [--top N] [--shell]
// Each API call is priced once (see PRICES, same table as session-costs.mjs) and its cost is
// split evenly across the tools it called; a call with no tool use counts as "(text only)".

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

const PRICES = [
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
const priceOf = (model, ctx = 0) => {
  const p = (PRICES.find(([re]) => re.test(model)) || PRICES[2])[1]
  return ctx > 100000 && p.over100k ? p.over100k : p
}
function costOf(model, u) {
  const p = priceOf(model, (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0))
  const cw1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const cw5 = (u.cache_creation_input_tokens || 0) - cw1h
  return ((u.input_tokens || 0) * p.in + cw5 * p.in * 1.25 + cw1h * p.in * 2 + (u.cache_read_input_tokens || 0) * p.read + (u.output_tokens || 0) * p.out) / 1e6
}

const argv = process.argv.slice(2)
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt }
const ROOT = opt('--root', path.join(os.homedir(), '.claude', 'projects'))
const MATCH = new RegExp(opt('--match', '.'), 'i')
const TITLE = new RegExp(opt('--title', '.'), 'i')
const TOP = Number(opt('--top', '25'))
const SHELL = argv.includes('--shell')

// Streamed chunks of one response share message.id: usage repeats, tool_use blocks are spread out.
async function calls(file) {
  const byId = new Map()
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line.includes('"assistant"')) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    if (o.type !== 'assistant' || !o.message) continue
    const id = o.message.id || o.requestId || o.uuid
    const c = byId.get(id) || { model: o.message.model || '', usage: null, tools: [] }
    if (o.message.usage && !c.usage) c.usage = o.message.usage
    for (const b of o.message.content || []) {
      if (!b || b.type !== 'tool_use') continue
      // --shell splits Bash and PowerShell calls by their first two words (gh pr, git log, node scripts/...)
      const cmd = SHELL && /^(Bash|PowerShell)$/.test(b.name) ? String(b.input?.command || '').trim().split(/\s+/).slice(0, 2).join(' ') : ''
      c.tools.push(cmd ? `${b.name}: ${cmd}` : b.name)
    }
    byId.set(id, c)
  }
  return [...byId.values()].filter((c) => c.usage)
}

const tally = new Map()
let total = 0, nCalls = 0, sessions = 0
for (const dir of fs.readdirSync(ROOT).filter((n) => MATCH.test(n)).map((n) => path.join(ROOT, n))) {
  if (!fs.statSync(dir).isDirectory()) continue
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl'))) {
    const id = f.slice(0, -6)
    let title = '(untitled)'
    try { title = JSON.parse(fs.readFileSync(path.join(dir, id, 'custom-title.json'), 'utf8')).customTitle || title } catch {}
    if (!TITLE.test(title)) continue
    sessions++
    for (const c of await calls(path.join(dir, f))) {
      const cost = costOf(c.model, c.usage)
      total += cost; nCalls++
      const names = c.tools.length ? c.tools : ['(text only)']
      for (const n of names) {
        const t = tally.get(n) || { calls: 0, cost: 0 }
        t.calls += 1 / names.length; t.cost += cost / names.length
        tally.set(n, t)
      }
    }
  }
}

console.log(`${sessions} sessions, ${nCalls} API calls, $${total.toFixed(2)} (dirs ${MATCH}, titles ${TITLE})\n`)
console.log('share   cost      calls   tool')
for (const [n, t] of [...tally].sort((a, b) => b[1].cost - a[1].cost).slice(0, TOP)) {
  console.log(`${`${Math.round((100 * t.cost) / total)}%`.padEnd(7)} $${t.cost.toFixed(2).padEnd(8)} ${String(Math.round(t.calls)).padEnd(7)} ${n}`)
}

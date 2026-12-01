#!/usr/bin/env node
// Which tools a session's main thread calls, and what those API calls cost.
// Built 10-22-26 to measure how much of a manager session goes to monitoring other sessions
// (get_usage, list_events, list_sessions, send_message) versus everything else.
//
// Usage:
//   node scripts/analysis/tool-mix.mjs [--root <projectsDir>] [--match <dir regex>] [--title <title regex>] [--top N] [--shell]
// Each API call is priced once (list prices from scripts/pricing/prices.json) and its cost is
// split evenly across the tools it called; a call with no tool use counts as "(text only)".

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

import { costOf } from '../pricing/load.mjs'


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

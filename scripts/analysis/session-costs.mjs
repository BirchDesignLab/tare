#!/usr/bin/env node
// Session cost report from Claude Code transcripts (~/.claude/projects).
// Splits each session's spend into main thread, Agent-tool subagents and Workflow agents,
// priced at API list rates, so "where did the usage go" has numbers, not guesses.
//
// Usage:
//   node scripts/analysis/session-costs.mjs [--root <projectsDir>] [--match <regex>] [--since YYYY-MM-DD]
//                                           [--top N] [--json <out.json>]
// Defaults: root ~/.claude/projects, match ".", top 40.
// Prices are per million tokens; edit PRICES when list prices change.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

// Per MTok: input, output, cache read. Cache writes cost 1.25x input (5m TTL) or 2x input (1h TTL).
// First match wins; list prices from platform.claude.com/docs/en/about-claude/pricing (10-22-26).
// Haiku 5.5 is priced higher for prompts over 100k tokens.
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
const family = (model) => (/haiku/.test(model) ? 'haiku' : /sonnet/.test(model) ? 'sonnet' : /opus/.test(model) ? 'opus' : /fable|mythos/.test(model) ? 'fable' : 'other')

const argv = process.argv.slice(2)
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt }
const ROOT = opt('--root', path.join(os.homedir(), '.claude', 'projects'))
const MATCH = new RegExp(opt('--match', '.'), 'i')
const SINCE = opt('--since', '')
const TOP = Number(opt('--top', '40'))
const JSON_OUT = opt('--json', '')

// cost split: $read (cache reads), $write (cache writes), $out (output incl. thinking), $in (uncached input).
// A rewrite is a call that re-cached most of a context over 50k tokens: an expired cache or a compaction.
const COST_KEYS = ['costRead', 'costWrite', 'costOut', 'costIn', 'rewrites', 'costRewrites', 'ctxSum', 'firstWrite', 'firstRead', 'files', 'firstCost']
// Context-size histogram per call: [0,100k) [100k,200k) [200k,300k) [300k,400k) [400k,∞)
const BUCKETS = [100000, 200000, 300000, 400000, Infinity]
const bucket = (ctx) => BUCKETS.findIndex((b) => ctx < b)
function emptyAcc() { return { calls: 0, in: 0, cw5: 0, cw1h: 0, cr: 0, out: 0, cost: 0, peakCtx: 0, ...Object.fromEntries(COST_KEYS.map((x) => [x, 0])), hist: BUCKETS.map(() => ({ calls: 0, cost: 0 })), byModel: {} } }
function add(acc, model, u) {
  const f = family(model)
  const p = priceOf(model, (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0))
  const cw1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const cw5 = (u.cache_creation_input_tokens || 0) - cw1h
  const parts = {
    costIn: ((u.input_tokens || 0) * p.in) / 1e6,
    costWrite: (cw5 * p.in * 1.25 + cw1h * p.in * 2) / 1e6,
    costRead: ((u.cache_read_input_tokens || 0) * p.read) / 1e6,
    costOut: ((u.output_tokens || 0) * p.out) / 1e6,
  }
  const cost = parts.costIn + parts.costWrite + parts.costRead + parts.costOut
  const ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
  // The first call of a transcript always writes its floor; only later calls count as rewrites.
  if (acc.calls > 0 && ctx > 50000 && (u.cache_creation_input_tokens || 0) > 0.5 * ctx) { acc.rewrites++; acc.costRewrites += cost }
  for (const a of [acc, (acc.byModel[f] ||= { calls: 0, cost: 0, out: 0 })]) { a.calls++; a.cost += cost; a.out += u.output_tokens || 0 }
  for (const [key, v] of Object.entries(parts)) acc[key] += v
  acc.ctxSum += ctx
  const h = acc.hist[bucket(ctx)]; h.calls++; h.cost += cost
  acc.in += u.input_tokens || 0; acc.cw5 += cw5; acc.cw1h += cw1h; acc.cr += u.cache_read_input_tokens || 0
  acc.peakCtx = Math.max(acc.peakCtx, ctx)
}
function merge(into, from) {
  for (const k of ['calls', 'in', 'cw5', 'cw1h', 'cr', 'out', 'cost', ...COST_KEYS]) into[k] += from[k]
  from.hist.forEach((h, i) => { into.hist[i].calls += h.calls; into.hist[i].cost += h.cost })
  into.peakCtx = Math.max(into.peakCtx, from.peakCtx)
  for (const [m, v] of Object.entries(from.byModel)) { const t = (into.byModel[m] ||= { calls: 0, cost: 0, out: 0 }); t.calls += v.calls; t.cost += v.cost; t.out += v.out }
}

// One record per API response: streamed chunks repeat the same message id and usage.
async function sumFile(file) {
  const acc = emptyAcc()
  const seen = new Set()
  let first = '', last = ''
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line.includes('"usage"')) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    if (o.type !== 'assistant' || !o.message?.usage) continue
    const key = o.message.id || o.requestId || o.uuid
    if (seen.has(key)) continue
    seen.add(key)
    if (o.timestamp) { if (!first) first = o.timestamp; last = o.timestamp }
    const u = o.message.usage
    // The first call's context is the fixed floor every turn pays: system prompt, tools, CLAUDE.md, memory.
    if (!acc.calls) {
      acc.floorCtx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
      // How an agent's first call found its prefix: written fresh or read from a sibling's cache.
      acc.firstWrite = u.cache_creation_input_tokens || 0
      acc.firstRead = u.cache_read_input_tokens || 0
      acc.files = 1
    }
    add(acc, o.message.model || '', u)
    if (acc.calls === 1) acc.firstCost = acc.cost
  }
  return { acc, first, last }
}

const list = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)).map((n) => path.join(dir, n)) : [])
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null } }

async function session(projDir, file) {
  const id = path.basename(file, '.jsonl')
  const dir = path.join(projDir, id)
  const title = readJson(path.join(dir, 'custom-title.json'))?.customTitle || '(untitled)'
  const main = await sumFile(file)
  const agents = emptyAcc(), workflows = emptyAcc()
  let agentCount = 0, wfAgents = 0
  for (const f of list(path.join(dir, 'subagents'), /^agent-.*\.jsonl$/)) { merge(agents, (await sumFile(f)).acc); agentCount++ }
  const wfRuns = list(path.join(dir, 'subagents', 'workflows'), /^wf_/)
  for (const wf of wfRuns) for (const f of list(wf, /^agent-.*\.jsonl$/)) { merge(workflows, (await sumFile(f)).acc); wfAgents++ }
  return { project: path.basename(projDir), id, title, first: main.first, last: main.last, main: main.acc, agents, agentCount, workflows, wfRuns: wfRuns.length, wfAgents }
}

const projects = fs.readdirSync(ROOT).filter((n) => MATCH.test(n)).map((n) => path.join(ROOT, n)).filter((p) => fs.statSync(p).isDirectory())
const rows = []
for (const p of projects) for (const f of list(p, /\.jsonl$/)) {
  const s = await session(p, f)
  if (SINCE && s.last && s.last.slice(0, 10) < SINCE) continue
  if (!s.main.calls && !s.agents.calls && !s.workflows.calls) continue
  s.total = s.main.cost + s.agents.cost + s.workflows.cost
  rows.push(s)
}
rows.sort((a, b) => b.total - a.total)

// Role guess from the session title (manager, lane, plan, other).
const role = (t) => (/manager|checker/i.test(t) ? 'manager' : /lane|track|wave|\bw\d|\bp\d/i.test(t) ? 'lane' : /plan/i.test(t) ? 'plan' : 'other')
const $ = (n) => `$${n.toFixed(2)}`
const k = (n) => `${Math.round(n / 1000)}k`
const grand = rows.reduce((s, r) => s + r.total, 0)

console.log(`${rows.length} sessions, ${$(grand)} at list prices (root ${ROOT}, match ${MATCH})\n`)
console.log('total    main     agents   wflows   main%  calls  peakCtx  cacheRd%  role     title')
for (const r of rows.slice(0, TOP)) {
  const crShare = r.main.cr / Math.max(1, r.main.in + r.main.cw5 + r.main.cw1h + r.main.cr)
  console.log([$(r.total).padEnd(8), $(r.main.cost).padEnd(8), $(r.agents.cost).padEnd(8), $(r.workflows.cost).padEnd(8),
    `${Math.round((100 * r.main.cost) / Math.max(r.total, 1e-9))}%`.padEnd(6), String(r.main.calls).padEnd(6), k(r.main.peakCtx).padEnd(8),
    `${Math.round(100 * crShare)}%`.padEnd(9), role(r.title).padEnd(8), `${r.title} [${r.project.replace(/^C--git-/i, '')} ${r.id.slice(0, 8)}]`].join(' '))
}

const byRole = {}
for (const r of rows) {
  const g = (byRole[role(r.title)] ||= { sessions: 0, main: emptyAcc(), agents: 0, workflows: 0 })
  g.sessions++; merge(g.main, r.main); g.agents += r.agents.cost; g.workflows += r.workflows.cost
}
const pct = (a, b) => `${Math.round((100 * a) / Math.max(b, 1e-9))}%`
console.log('\nby role   sessions  main      agents    workflows  share   main $/call  avgCtx  main split: read/write/out  rewrites ($)')
for (const [name, g] of Object.entries(byRole).sort((a, b) => (b[1].main.cost + b[1].agents + b[1].workflows) - (a[1].main.cost + a[1].agents + a[1].workflows))) {
  const m = g.main
  const t = m.cost + g.agents + g.workflows
  console.log([name.padEnd(9), String(g.sessions).padEnd(9), $(m.cost).padEnd(9), $(g.agents).padEnd(9), $(g.workflows).padEnd(10), pct(t, grand).padEnd(7),
    $(m.cost / Math.max(1, m.calls)).padEnd(12), k(m.ctxSum / Math.max(1, m.calls)).padEnd(7),
    `${pct(m.costRead, m.cost)}/${pct(m.costWrite, m.cost)}/${pct(m.costOut, m.cost)}`.padEnd(27), `${m.rewrites} (${$(m.costRewrites)})`].join(' '))
}
// Rewrites inside subagents and workflow agents: with the 5-minute TTL they default to, any tool call
// that runs longer than 5 minutes (a full test suite) makes the agent's next call re-cache its context.
for (const part of ['agents', 'workflows']) {
  const a = emptyAcc()
  for (const r of rows) merge(a, r[part])
  console.log(`${part}: ${a.files} agents, ${a.calls} calls, ${$(a.cost)}; ${a.rewrites} mid-run rewrites (${$(a.costRewrites)}, ${pct(a.costRewrites, a.cost)} of ${part}); writes ${pct(a.costWrite, a.cost)}, reads ${pct(a.costRead, a.cost)}, output ${pct(a.costOut, a.cost)}; avg ctx ${k(a.ctxSum / Math.max(1, a.calls))}; first call per agent: writes ${k(a.firstWrite / Math.max(1, a.files))}, reads ${k(a.firstRead / Math.max(1, a.files))}, first calls cost ${$(a.firstCost)} (${pct(a.firstCost, a.cost)})`)
}
const median = (xs) => { const s = xs.filter((x) => x > 0).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0 }
console.log(`\nfixed floor (first-call context), median: ${Object.entries(byRole).map(([name]) => `${name} ${k(median(rows.filter((r) => role(r.title) === name).map((r) => r.main.floorCtx || 0)))}`).join(', ')}; all ${k(median(rows.map((r) => r.main.floorCtx || 0)))}`)
console.log('\nmain-thread calls by context size (calls, cost, $/call)   <100k | 100-200k | 200-300k | 300-400k | 400k+')
for (const [name, g] of Object.entries(byRole)) {
  console.log(`${name.padEnd(9)} ${g.main.hist.map((h) => `${h.calls} ${$(h.cost)} ${$(h.cost / Math.max(1, h.calls))}`).join(' | ')}`)
}

const models = {}
for (const r of rows) for (const part of [r.main, r.agents, r.workflows]) for (const [m, v] of Object.entries(part.byModel)) { models[m] = (models[m] || 0) + v.cost }
console.log('\nby model  ' + Object.entries(models).sort((a, b) => b[1] - a[1]).map(([m, c]) => `${m} ${$(c)} (${Math.round((100 * c) / grand)}%)`).join(', '))

if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(rows, null, 2))

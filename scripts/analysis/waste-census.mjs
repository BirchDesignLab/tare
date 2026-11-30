#!/usr/bin/env node
// Waste census over Claude Code main-thread transcripts (~/.claude/projects): the patterns a mod could cut,
// each with a price, so the ideas doc ranks on numbers. Built 10-23-26 for the working notes.
//
// What it measures (main threads only; subagents and workflow agents are left out):
//   - carry: every tool result stays in context until a compaction, read again on each later call.
//     Priced per tool and per shell-command class: first write at the session's cache TTL rate, reads after.
//   - repeat reads: a Read of a path (same offset/limit) already read since its last edit or compaction.
//     "loose" resets only on Edit/Write of that path; "strict" also resets on any Bash/PowerShell call.
//   - tool errors: results with is_error, by tool and by normalized first line; priced as the next call
//     (the one spent reacting to the error).
//   - rebuilds: a call that re-caches most of a context over 50k tokens, by the idle gap before it,
//     and what a keepalive ping (one cache read of the context before the TTL lapses) would have cost instead.
//     Rebuilds inside the TTL get a likely cause, and the row kinds seen just before them are compared with
//     the rows before every call. A keepalive policy simulation (at most N pings per idle gap, contexts of at
//     least minCtx) counts the pings wasted on gaps nobody came back from.
//   - late ToolSearch: a ToolSearch whose next call rewrote over 30k tokens at a context over 100k.
//   - polls: sleep/wait commands and repeated status reads (git fetch/status, gh pr/run checks).
//   - "calls $": each API call's cost split across the tools it asked for, per category (overlaps carry).
//
// Usage:
//   node scripts/analysis/waste-census.mjs [--root <projectsDir>] [--match <dir regex>] [--since YYYY-MM-DD] [--until YYYY-MM-DD]
//                                          [--top N] [--detail <category regex>]   (the commands behind shell categories)
//   --root   transcripts dir (default: <os.homedir()>/.claude/projects)
//   --since  keep only rows whose own timestamp is >= this date (UTC midnight, inclusive)
//   --until  keep only rows whose own timestamp is <  this date (UTC midnight, exclusive)
//   Windowing is per row timestamp; file mtime is only a cheap pre-filter (files last written before --since are skipped).
//   Adjacent windows (--until D, --since D) partition the calls. "Rates per 1,000 calls" normalizes the waste
//   counts so windows of different size can be compared.
// Tokens are estimated as characters / 4. Prices: same table as session-costs.mjs (list prices, 10-22-26).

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
  const p = priceOf(model, ctxOf(u))
  const cw1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const cw5 = (u.cache_creation_input_tokens || 0) - cw1h
  return ((u.input_tokens || 0) * p.in + cw5 * p.in * 1.25 + cw1h * p.in * 2 + (u.cache_read_input_tokens || 0) * p.read + (u.output_tokens || 0) * p.out) / 1e6
}
const ctxOf = (u) => (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)

const argv = process.argv.slice(2)
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt }
const ROOT = opt('--root', path.join(os.homedir(), '.claude', 'projects'))
const MATCH = new RegExp(opt('--match', '.'), 'i')
const SINCE = opt('--since', '')
const UNTIL = opt('--until', '')
const parseDay = (name, v) => {
  if (!v) return null
  const t = /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN
  if (Number.isNaN(t)) { console.error(`${name} needs YYYY-MM-DD, got "${v}"`); process.exit(2) }
  return t
}
const SINCE_MS = parseDay('--since', SINCE), UNTIL_MS = parseDay('--until', UNTIL)
const WINDOWED = SINCE_MS !== null || UNTIL_MS !== null
const inWindow = (ts) => !WINDOWED || (Number.isFinite(ts) && (SINCE_MS === null || ts >= SINCE_MS) && (UNTIL_MS === null || ts < UNTIL_MS))
const TOP = Number(opt('--top', '12'))

const tokensOf = (chars) => chars / 4
const SHELL = new Set(['Bash', 'PowerShell'])
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

// Shell command classes, first match wins: what an output filter or a status mod would target.
const SHELL_CLASSES = [
  ['test', /\b(vitest|jest|pytest|mocha|playwright|go test|cargo test|dotnet test|(npm|pnpm|yarn|bun)( run)? test|claude(\.exe)? plugin test)\b/],
  ['build/lint', /\b(tsc|eslint|biome|prettier|dotnet build|msbuild|webpack|vite build|next build|cargo build|gradle|mvn|(npm|pnpm|yarn|bun)( run)? (build|lint|typecheck|check)|plugin validate)\b/],
  ['sleep/wait', /\b(sleep \d|Start-Sleep|timeout \/t|Wait-Process|until .*; do)/],
  ['status poll', /\b(git fetch|git status|gh (pr|run) (checks|view|list|watch)|gh api)\b/],
  ['git', /\bgit\b/],
  ['gh', /\bgh\b/],
  ['read/search', /\b(cat|head|tail|sed -n|grep|rg|find|ls|Get-Content|Select-String|Get-ChildItem|wc)\b/],
  ['script', /\b(node|python|python3|py|npx|pwsh|powershell)\b/],
]
const shellClass = (cmd) => (SHELL_CLASSES.find(([, re]) => re.test(cmd)) || ['other'])[0]

// The command's first words, after cd and environment prefixes, for --detail: `git diff`, `gh pr checks`.
function commandHead(cmd) {
  const c = cmd
    .replace(/^\s*((cd|Set-Location)\s+("[^"]*"|'[^']*'|\S+)\s*(&&|;)\s*|export\s+\S+\s*(&&|;)\s*|\$env:\w+\s*=\s*\S+\s*;\s*|\w+=\S+\s+)+/, '')
    .replace(/\bgit\s+(-C\s+("[^"]*"|'[^']*'|\S+)\s+|--no-pager\s+|-c\s+\S+\s+)+/, 'git ')
  const words = c.trim().split(/\s+/)
  return words.slice(0, words[0] === 'gh' ? 3 : 2).join(' ').slice(0, 40)
}

function category(use) {
  if (!use) return 'unknown'
  if (SHELL.has(use.name)) return `${use.name === 'Bash' ? 'Bash' : 'PS'}:${shellClass(String(use.input?.command || ''))}`
  if (use.name.startsWith('mcp__')) return `mcp:${use.name.split('__')[1] || '?'}`
  return use.name
}

function resultText(content) {
  if (typeof content === 'string') return { text: content, images: 0 }
  let text = '', images = 0
  for (const b of content || []) {
    if (b?.type === 'text') text += b.text || ''
    else if (b?.type === 'image') images++
  }
  return { text, images }
}

// Normalized first line of an error, so similar errors group: numbers, paths and quoted names folded.
function errorKey(name, text) {
  let t = text.replace(/<\/?tool_use_error>/g, '').trim()
  if (SHELL.has(name)) {
    const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    const exit = lines[0]?.match(/^Exit code (\d+)/)
    t = exit ? `exit ${exit[1]}: ${lines.find((l, i) => i > 0 && /error|not recognized|not found|cannot|unexpected|invalid|denied|ParserError|No such/i.test(l)) || lines[1] || ''}` : lines[0] || ''
  } else t = t.split(/\r?\n/)[0]
  return `${name}: ${t
    .replace(/[A-Za-z]:[\\/][^\s'"`]+|\/[\w.~-]+(\/[\w.@~-]+)+/g, '<path>')
    .replace(/'[^']{1,80}'|"[^"]{1,80}"|`[^`]{1,80}`/g, '<q>')
    .replace(/\d+/g, '#')
    .slice(0, 110)}`
}

const totals = {
  sessions: 0, calls: 0, cost: 0,
  carry: {}, // category -> { results, tokens, cost, calls }: calls is the API-call cost split across the tools each call used
  heads: {}, // shell category -> command head -> { n, cost }
  breaks: {}, // cause -> { n, cost }: rebuilds inside the TTL
  breakRows: { n: 0, kinds: {}, entry: {} }, // row kinds seen just before an unexplained in-TTL rebuild
  baseRows: { n: 0, kinds: {}, entry: {} }, // the same over every call, for comparison
  gaps: [], // every idle gap between main-thread calls, plus each session's trailing one (Infinity)
  images: 0,
  reads: 0, repeatLoose: { n: 0, tokens: 0, cost: 0 }, repeatStrict: { n: 0, tokens: 0, cost: 0 },
  errors: {}, errorKeys: {}, errorCount: 0, errorCost: 0, denied: 0,
  rebuilds: {}, // gap bucket -> { n, cost, pingCost }
  toolSearch: { n: 0, late: 0, lateCost: 0, lateTokens: 0 },
  tails: { n: 0, pingCost2: 0 }, // trailing idle at session end: what two wasted keepalive pings would cost
}
const GAP_BUCKETS = [['<5m', 5], ['5-60m', 60], ['1-2h', 120], ['2-4h', 240], ['4-12h', 720], ['>12h', Infinity]]
const gapBucket = (min) => GAP_BUCKETS.find(([, max]) => min < max)[0]

async function census(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  const uses = new Map() // tool_use_id -> { name, input, call }
  const seenCalls = new Set()
  let calls = [] // { ts, model, ctx, cw, cost, ttl1h, tools: [] }
  let pending = {} // category -> tokens added since the previous call
  let carried = {} // category -> tokens in context since the last compaction
  const readsLoose = new Map(), readsStrict = new Map() // key -> true
  let compactedSinceCall = false
  let lastErrorAt = -1, pendingErrors = 0
  let lastToolSearchAt = -1

  const gaps = []
  let between = new Set() // row kinds seen since the previous call: what came before a rebuild
  let entry = ''
  const addCarry = (cat, tokens) => { pending[cat] = (pending[cat] || 0) + tokens }
  const bump = (cat, field, v) => { const c = (totals.carry[cat] ||= { results: 0, tokens: 0, cost: 0, calls: 0, waitMs: 0 }); c[field] += v }

  for await (const line of rl) {
    let o
    try { o = JSON.parse(line) } catch { continue }
    if (o.isSidechain) continue
    if (WINDOWED && !inWindow(Date.parse(o.timestamp || ''))) continue
    if (o.entrypoint) entry = `${o.entrypoint} ${String(o.version || '').replace(/\.\d+$/, '.x')}`
    if (!(o.type === 'assistant' && o.message?.usage)) {
      const content = o.message?.content
      const blocks = Array.isArray(content) ? [...new Set(content.map((b) => b?.type))].join('+') : ''
      between.add(`${o.type}${o.subtype ? `:${o.subtype}` : ''}${o.attachment?.type ? `:${o.attachment.type}` : ''}${blocks && o.type !== 'user' ? `(${blocks})` : ''}${o.type === 'user' && !blocks.includes('tool_result') ? ':prompt' : ''}`)
    }
    if ((o.type === 'system' && o.subtype === 'compact_boundary') || o.isCompactSummary) {
      carried = {}; pending = {}; readsLoose.clear(); readsStrict.clear(); compactedSinceCall = true
      continue
    }
    if (o.type === 'assistant' && o.message?.usage) {
      const id = o.message.id || o.requestId || o.uuid
      if (!seenCalls.has(id)) {
        seenCalls.add(id)
        const u = o.message.usage, model = o.message.model || ''
        const ctx = ctxOf(u), cw = u.cache_creation_input_tokens || 0
        const call = { ts: Date.parse(o.timestamp || '') || 0, model, ctx, cw, cost: costOf(model, u), ttl1h: (u.cache_creation?.ephemeral_1h_input_tokens ?? 0) > 0, compacted: compactedSinceCall, tools: [] }
        compactedSinceCall = false
        const p = priceOf(model, ctx)
        const prev = calls[calls.length - 1]
        const writeRate = (prev?.ttl1h ?? call.ttl1h) ? 2 : 1.25
        // Carry: what was already in context is read again; what arrived since the last call is written once.
        for (const [cat, t] of Object.entries(carried)) bump(cat, 'cost', (t * p.read) / 1e6)
        for (const [cat, t] of Object.entries(pending)) { bump(cat, 'cost', (t * p.in * writeRate) / 1e6); carried[cat] = (carried[cat] || 0) + t }
        pending = {}
        // An error's price: the call that reacts to it.
        if (pendingErrors) { totals.errorCost += call.cost; pendingErrors = 0 }
        // Rebuilds by the idle gap before them, and the keepalive pings that would have held the cache instead.
        if (prev && ctx > 50000 && cw > 0.5 * ctx && !call.compacted) {
          const gapMin = (call.ts - prev.ts) / 60000
          const ttlMin = prev.ttl1h ? 60 : 5
          const b = (totals.rebuilds[gapBucket(gapMin)] ||= { n: 0, cost: 0, saved: 0, pingCost: 0 })
          const pings = Math.max(1, Math.floor(gapMin / (ttlMin - 5 > 0 ? ttlMin - 5 : 4)))
          const pingCost = (pings * prev.ctx * priceOf(prev.model, prev.ctx).read) / 1e6
          const rebuildExtra = (cw * p.in * writeRate - cw * p.read) / 1e6
          b.n++; b.cost += rebuildExtra; b.pingCost += pingCost
          // What broke the cache when no TTL can have lapsed: the cause a sentinel could warn about first.
          if (gapMin < ttlMin) {
            const cause = prev.model !== model ? 'model switch' : lastToolSearchAt === calls.length - 1 ? 'ToolSearch load' : ctx < prev.ctx * 0.9 ? 'context shrank (engine cleared or dropped content)' : prev.ttl1h !== call.ttl1h ? 'TTL changed' : 'prefix changed (tools, system prompt, settings)'
            const c = (totals.breaks[cause] ||= { n: 0, cost: 0 }); c.n++; c.cost += rebuildExtra
            if (cause.startsWith('prefix')) {
              totals.breakRows.n++
              for (const kind of between) totals.breakRows.kinds[kind] = (totals.breakRows.kinds[kind] || 0) + 1
              totals.breakRows.entry[entry] = (totals.breakRows.entry[entry] || 0) + 1
            }
          }
          if (lastToolSearchAt === calls.length - 1 && prev.ctx > 100000 && cw > 30000) { totals.toolSearch.late++; totals.toolSearch.lateCost += rebuildExtra; totals.toolSearch.lateTokens += cw }
        } else if (prev && lastToolSearchAt === calls.length - 1 && prev.ctx > 100000 && cw > 30000) {
          totals.toolSearch.late++; totals.toolSearch.lateCost += (cw * p.in * writeRate - cw * p.read) / 1e6; totals.toolSearch.lateTokens += cw
        }
        totals.baseRows.n++
        for (const kind of between) totals.baseRows.kinds[kind] = (totals.baseRows.kinds[kind] || 0) + 1
        totals.baseRows.entry[entry] = (totals.baseRows.entry[entry] || 0) + 1
        between = new Set()
        if (prev && !call.compacted) {
          const gapMin = (call.ts - prev.ts) / 60000
          const rebuilt = ctx > 50000 && cw > 0.5 * ctx
          gaps.push({ gapMin, ctx: prev.ctx, model: prev.model, ttl1h: prev.ttl1h, rebuildExtra: rebuilt ? (cw * p.in * writeRate - cw * p.read) / 1e6 : 0 })
        }
        calls.push(call)
      }
      const callIndex = calls.length - 1
      for (const b of o.message.content || []) {
        if (b?.type !== 'tool_use') continue
        uses.set(b.id, { name: b.name, input: b.input || {}, call: callIndex, ts: Date.parse(o.timestamp || '') || 0 })
        calls[callIndex]?.tools.push({ cat: category({ name: b.name, input: b.input || {} }), head: SHELL.has(b.name) ? commandHead(String(b.input?.command || '')) : '' })
        if (b.name === 'ToolSearch') { totals.toolSearch.n++; lastToolSearchAt = callIndex }
        if (EDITS.has(b.name)) {
          const fp = String(b.input?.file_path || b.input?.notebook_path || '').toLowerCase()
          for (const m of [readsLoose, readsStrict]) for (const k of [...m.keys()]) if (k.startsWith(fp + '|')) m.delete(k)
        }
        if (SHELL.has(b.name)) readsStrict.clear()
      }
      continue
    }
    if (o.type === 'user' && Array.isArray(o.message?.content)) {
      for (const b of o.message.content) {
        if (b?.type !== 'tool_result') continue
        const use = uses.get(b.tool_use_id)
        const { text, images } = resultText(b.content)
        const tokens = tokensOf(text.length) + images * 1600
        totals.images += images
        let cat = category(use)
        if (use?.name === 'Read') {
          totals.reads++
          const key = `${String(use.input.file_path || '').toLowerCase()}|${use.input.offset ?? ''}|${use.input.limit ?? ''}`
          const isRepeatLoose = readsLoose.has(key), isRepeatStrict = readsStrict.has(key)
          if (isRepeatLoose) { totals.repeatLoose.n++; totals.repeatLoose.tokens += tokens; cat = 'Read (repeat)' }
          if (isRepeatStrict) { totals.repeatStrict.n++; totals.repeatStrict.tokens += tokens }
          if (!b.is_error) { readsLoose.set(key, true); readsStrict.set(key, true) }
        }
        bump(cat, 'results', 1); bump(cat, 'tokens', tokens)
        // Wall time from the call to its result: what the session sat waiting on (capped at 2h per call).
        const doneAt = Date.parse(o.timestamp || '') || 0
        if (use?.ts && doneAt >= use.ts) bump(cat, 'waitMs', Math.min(doneAt - use.ts, 2 * 3600e3))
        addCarry(cat, tokens)
        if (b.is_error) {
          if (/doesn't want to proceed|was rejected|user denied|Permission to use .* (was|has been) denied/i.test(text)) { totals.denied++; continue }
          totals.errorCount++; pendingErrors++
          const name = use?.name?.startsWith('mcp__') ? 'mcp' : use?.name || 'unknown'
          totals.errors[name] = (totals.errors[name] || 0) + 1
          const k = errorKey(name, text)
          totals.errorKeys[k] = (totals.errorKeys[k] || 0) + 1
        }
      }
    }
  }
  if (!calls.length) return false
  for (const c of calls) {
    const tools = c.tools.length ? c.tools : [{ cat: '(text only)', head: '' }]
    for (const { cat, head } of tools) {
      bump(cat, 'calls', c.cost / tools.length)
      if (head) { const h = ((totals.heads[cat] ||= {})[head] ||= { n: 0, cost: 0 }); h.n++; h.cost += c.cost / tools.length }
    }
  }
  totals.sessions++
  totals.calls += calls.length
  totals.cost += calls.reduce((s, c) => s + c.cost, 0)
  // Repeat reads carried: approximate with the session's average read price and the calls left after them.
  const last = calls[calls.length - 1]
  gaps.push({ gapMin: Infinity, ctx: last.ctx, model: last.model, ttl1h: last.ttl1h, rebuildExtra: 0 })
  totals.gaps.push(...gaps)
  if (last.ctx > 50000) { totals.tails.n++; totals.tails.pingCost2 += (2 * last.ctx * priceOf(last.model, last.ctx).read) / 1e6 }
  return true
}

const list = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)).map((n) => path.join(dir, n)) : [])
const projects = fs.readdirSync(ROOT).filter((n) => MATCH.test(n)).map((n) => path.join(ROOT, n)).filter((p) => fs.statSync(p).isDirectory())
for (const p of projects) for (const f of list(p, /\.jsonl$/)) {
  // mtime is a cheap pre-filter only: a file last written before the window has no rows in it.
  if (SINCE_MS !== null && fs.statSync(f).mtimeMs < SINCE_MS) continue
  await census(f)
}

const $ = (n) => `$${n.toFixed(2)}`
const k = (n) => `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k`
const pct = (a, b) => `${((100 * a) / Math.max(b, 1e-9)).toFixed(1)}%`
const T = totals
console.log(`${T.sessions} main threads, ${T.calls} calls, ${$(T.cost)} at list prices (root ${ROOT}, match ${MATCH}${SINCE ? `, since ${SINCE}` : ''}${UNTIL ? `, until ${UNTIL}` : ''})\n`)

const carryRows = Object.entries(T.carry).sort((a, b) => b[1].cost + b[1].calls - a[1].cost - a[1].calls)
const carryTotal = carryRows.reduce((s, [, c]) => s + c.cost, 0)
console.log(`Carry: tool results kept in context, first written then re-read on every later call: ${$(carryTotal)} (${pct(carryTotal, T.cost)} of main-thread spend)`)
console.log('"calls $" is the cost of the API calls that asked for the tool, split across the tools each call used (overlaps carry).')
console.log('"wait h" is the wall time from each call to its result, in hours (capped at 2h per call).')
console.log('category                 results   tokens     carry $   share   calls $    share   avg tok/result  wait h')
for (const [cat, c] of carryRows.slice(0, TOP * 2)) {
  console.log(`${cat.padEnd(24)} ${String(c.results).padEnd(9)} ${k(c.tokens).padEnd(10)} ${$(c.cost).padEnd(9)} ${pct(c.cost, T.cost).padEnd(7)} ${$(c.calls).padEnd(10)} ${pct(c.calls, T.cost).padEnd(7)} ${String(Math.round(c.tokens / Math.max(1, c.results))).padEnd(15)} ${(c.waitMs / 3600e3).toFixed(1)}`)
}
const waitTotal = carryRows.reduce((s, [, c]) => s + c.waitMs, 0)
console.log(`tool wall time in all: ${(waitTotal / 3600e3).toFixed(0)} h; by the biggest: ${carryRows.slice().sort((a, b) => b[1].waitMs - a[1].waitMs).slice(0, 8).map(([cat, c]) => `${cat} ${(c.waitMs / 3600e3).toFixed(1)} h`).join(', ')}`)
console.log(`images in tool results: ${T.images}`)

console.log(`\nRepeat reads: ${T.reads} Reads; repeats (loose) ${T.repeatLoose.n} (${pct(T.repeatLoose.n, T.reads)}), ${k(T.repeatLoose.tokens)} tokens, carry ${$(T.carry['Read (repeat)']?.cost || 0)}; repeats (strict, any shell call resets) ${T.repeatStrict.n}, ${k(T.repeatStrict.tokens)} tokens`)

const errTotal = T.errorCount
console.log(`\nTool errors: ${errTotal} (${pct(errTotal, T.calls)} of calls), reaction calls ${$(T.errorCost)}; user denials ${T.denied}`)
console.log('by tool: ' + Object.entries(T.errors).sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([n, c]) => `${n} ${c}`).join(', '))
for (const [key, c] of Object.entries(T.errorKeys).sort((a, b) => b[1] - a[1]).slice(0, TOP * 2)) console.log(`  ${String(c).padStart(4)}  ${key}`)

console.log('\nRebuilds by idle gap before the call (extra over a cache read; keepalive = pings that would have held it)')
console.log('gap      n     rebuild $   keepalive $')
for (const [name] of GAP_BUCKETS) { const b = T.rebuilds[name]; if (b) console.log(`${name.padEnd(8)} ${String(b.n).padEnd(5)} ${$(b.cost).padEnd(11)} ${$(b.pingCost)}`) }
console.log(`inside the TTL, by likely cause: ${Object.entries(T.breaks).sort((a, b) => b[1].cost - a[1].cost).map(([c, v]) => `${c} ${v.n} (${$(v.cost)})`).join(', ')}`)
const B = T.breakRows, A = T.baseRows
console.log(`  before the ${B.n} prefix changes, row kinds (share of those gaps vs share of all call gaps): ${Object.entries(B.kinds).map(([kind, n]) => [kind, n / B.n, (A.kinds[kind] || 0) / A.n]).filter(([, b, a]) => b >= 0.1 && b > 2 * a).sort((x, y) => y[1] / Math.max(y[2], 1e-4) - x[1] / Math.max(x[2], 1e-4)).slice(0, 12).map(([kind, b, a]) => `${kind} ${pct(b, 1)} vs ${pct(a, 1)}`).join(', ')}`)
console.log(`  by entrypoint/version (breaks vs all calls): ${Object.entries(B.entry).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([e, n]) => `${e || '?'} ${n} vs ${A.entry[e] || 0}`).join(', ')}`)
console.log(`trailing idle at session end (context over 50k): ${T.tails.n} sessions; two wasted pings each would cost ${$(T.tails.pingCost2)}`)

// Keepalive policy: ping (one cache read of the context) just before the TTL lapses, at most N times per idle gap,
// only for contexts of at least minCtx. A return before the last ping's TTL lapses saves the rebuild; pings on a gap
// the person never came back from (a session's trailing gap) are wasted.
console.log('\nKeepalive policy simulation (1h TTL: ping at 55m; 5m TTL: ping every 4m)')
console.log('TTL  maxPings  minCtx   pings   ping $    saved $    net $')
for (const ttl1h of [true, false]) for (const N of ttl1h ? [1, 2, 3] : [3, 6, 12]) for (const minCtx of [50000, 100000, 200000]) {
  const every = ttl1h ? 55 : 4, ttl = ttl1h ? 60 : 5
  let pings = 0, pingCost = 0, saved = 0
  for (const g of T.gaps) {
    if (g.ttl1h !== ttl1h || g.ctx < minCtx || g.gapMin < every) continue
    const n = Math.min(N, Math.floor(g.gapMin / every))
    pings += n; pingCost += (n * g.ctx * priceOf(g.model, g.ctx).read) / 1e6
    if (g.gapMin < n * every + ttl) saved += g.rebuildExtra
  }
  console.log(`${ttl1h ? '1h ' : '5m '}  ${String(N).padEnd(9)} ${k(minCtx).padEnd(8)} ${String(pings).padEnd(7)} ${$(pingCost).padEnd(9)} ${$(saved).padEnd(10)} ${$(saved - pingCost)}`)
}

{
  const per = (n) => (T.calls ? ((1000 * n) / T.calls).toFixed(1) : '0.0')
  const rebuilds = Object.values(T.rebuilds).reduce((s, b) => s + b.n, 0)
  const pollN = (c) => T.carry[c]?.results || 0
  const rates = [
    ['idle cache rebuilds', rebuilds], ['status polls', pollN('Bash:status poll') + pollN('PS:status poll')],
    ['sleep/wait', pollN('Bash:sleep/wait') + pollN('PS:sleep/wait')], ['tool errors', T.errorCount],
    ['repeat reads (loose)', T.repeatLoose.n], ['late ToolSearch', T.toolSearch.late],
  ]
  console.log(`\nRates per 1,000 calls (${T.calls} calls): ${rates.map(([n, v]) => `${n} ${per(v)} (${v})`).join(', ')}`)
}

console.log(`\nToolSearch: ${T.toolSearch.n} calls; ${T.toolSearch.late} followed by a rewrite over 30k at a context over 100k: ${k(T.toolSearch.lateTokens)} tokens, ${$(T.toolSearch.lateCost)} extra`)
const polls = ['Bash:sleep/wait', 'PS:sleep/wait', 'Bash:status poll', 'PS:status poll'].map((c) => [c, T.carry[c]]).filter(([, c]) => c)
console.log(`Polls: ${polls.map(([n, c]) => `${n} ${c.results} (calls ${$(c.calls)}, carry ${$(c.cost)})`).join(', ') || 'none'}`)

// --detail <category regex>: the commands behind shell categories, by call cost.
const DETAIL = opt('--detail', '')
if (DETAIL) {
  const re = new RegExp(DETAIL, 'i')
  for (const [cat, heads] of Object.entries(T.heads).filter(([cat]) => re.test(cat))) {
    console.log(`\n${cat}: ${Object.entries(heads).sort((a, b) => b[1].cost - a[1].cost).slice(0, TOP).map(([h, v]) => `${h} ${v.n} (${$(v.cost)})`).join(', ')}`)
  }
}

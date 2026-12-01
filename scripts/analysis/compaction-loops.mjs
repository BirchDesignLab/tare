#!/usr/bin/env node
// Compaction loops over Claude Code main-thread transcripts (~/.claude/projects): sessions where the main thread
// auto-compacted N times (default 3) with fewer than M API calls (default 10) between consecutive ones and no
// prompt typed by the person in between. The number behind handoff's loop breaker (handoffLoopCompactions):
// zero in a month means the breaker ships off.
//
// Usage:
//   node scripts/analysis/compaction-loops.mjs [--root <projectsDir>] [--since YYYY-MM-DD] [--until YYYY-MM-DD]
//                                              [--compactions N] [--calls M]
// Main threads only (sidechains skipped). A compact_boundary whose compactMetadata.trigger is "manual" resets the
// run, as a typed prompt does; one with no trigger counts as auto. Reads local files only.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

const argv = process.argv.slice(2)
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt }
const ROOT = opt('--root', path.join(os.homedir(), '.claude', 'projects'))
const day = (v) => (v ? Date.parse(`${v}T00:00:00Z`) : null)
const SINCE = day(opt('--since', '')), UNTIL = day(opt('--until', ''))
const N = Number(opt('--compactions', '3')), M = Number(opt('--calls', '10'))
const inWindow = (ts) => (SINCE === null || ts >= SINCE) && (UNTIL === null || ts < UNTIL)

const files = []
const walk = (dir) => {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name)
    if (d.isDirectory()) { if (d.name !== 'subagents') walk(p) } else if (d.name.endsWith('.jsonl')) {
      if (SINCE === null || fs.statSync(p).mtimeMs >= SINCE) files.push(p)
    }
  }
}
walk(ROOT)

const isPrompt = (o) => {
  if (o.type !== 'user' || o.isMeta || o.isCompactSummary || o.toolUseResult !== undefined) return false
  const c = o.message?.content
  if (typeof c === 'string') return !c.startsWith('<')
  return Array.isArray(c) && c.some((b) => b?.type === 'text') && !c.some((b) => b?.type === 'tool_result')
}

let sessions = 0, compactions = 0, autoCompactions = 0, looped = 0, longest = 0
const hits = []
for (const file of files) {
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  const seen = new Set()
  let calls = 0, run = 0, best = 0, any = false
  for await (const line of rl) {
    let o
    try { o = JSON.parse(line) } catch { continue }
    if (o.isSidechain || !inWindow(Date.parse(o.timestamp || ''))) continue
    any = true
    if (o.type === 'system' && o.subtype === 'compact_boundary') {
      compactions++
      if (o.compactMetadata?.trigger === 'manual') { run = 0; calls = 0; continue }
      autoCompactions++
      run = run > 0 && calls < M ? run + 1 : 1
      calls = 0
      best = Math.max(best, run)
      continue
    }
    if (o.type === 'assistant' && o.message?.usage) {
      const id = o.message.id || o.requestId || o.uuid
      if (!seen.has(id)) { seen.add(id); calls++ }
      continue
    }
    if (isPrompt(o)) { run = 0; calls = 0 }
  }
  if (!any) continue
  sessions++
  longest = Math.max(longest, best)
  if (best >= N) { looped++; hits.push(`${best}  ${file}`) }
}

console.log(`${sessions} main threads (root ${ROOT}${SINCE === null ? '' : `, since ${opt('--since')}`}${UNTIL === null ? '' : `, until ${opt('--until')}`})`)
console.log(`compactions ${compactions} (auto ${autoCompactions}); longest run of auto compactions under ${M} calls apart with no prompt: ${longest}`)
console.log(`sessions with ${N} or more in such a run: ${looped}`)
for (const h of hits) console.log(`  ${h}`)

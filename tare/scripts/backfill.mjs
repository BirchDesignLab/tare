#!/usr/bin/env node
// tare's usage-meter backfill (from mods/usage-meter): builds a ledger for every past session from its Claude Code transcripts, the way
// scripts/analysis/session-costs.mjs splits them: main thread (<id>.jsonl), subagents (<id>/subagents/agent-*.jsonl)
// and workflow agents (<id>/subagents/workflows/wf_*/agent-*.jsonl).
// The hooks module has no Node and reads at most 4 MiB per $.fs call, so /meter backfill runs this script.
// It imports the usage-meter feature's own ledger.ts and pricing.ts (Node 23.6+ strips their types), so a backfilled ledger
// is built and priced exactly like a live one.
//
// Usage: node backfill.mjs --ledger <ledger folder> [--projects <dir>] [--skip <session id>] [--month YYYY-MM]
//                          [--tz-offset <minutes>] [--force] [--dry-run]
// A session that already has a ledger with calls is left alone; --force rebuilds the ones an earlier backfill wrote.
// Prints one JSON object per line: {"progress":n,"of":total} while reading, then {"done":true,...}.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

// The mod's modules import each other without an extension, as its bundler allows.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\.?\//.test(specifier) && path.extname(specifier) === '' && context.parentURL?.endsWith('.ts')) {
      return nextResolve(`${specifier}.ts`, context)
    }

    return nextResolve(specifier, context)
  },
})

const { applyStep, dayKey, monthKey, newLedger, parseLedger, withAgent } = await import('../hooks/features/usage-meter/ledger.ts')
const { LIST_PRICES, callCost } = await import('../hooks/features/usage-meter/pricing.ts')

const argv = process.argv.slice(2)
const opt = (name, fallback) => {
  const at = argv.indexOf(name)

  return at >= 0 && argv[at + 1] !== undefined ? argv[at + 1] : fallback
}
const has = name => argv.includes(name)

const LEDGER = opt('--ledger', path.join(os.homedir(), '.claude', 'usage-meter'))
const PROJECTS = opt('--projects', path.join(os.homedir(), '.claude', 'projects'))
const SKIP = opt('--skip', '')
const MONTH = opt('--month', '')
const TZ = Number(opt('--tz-offset', String(new Date().getTimezoneOffset())))
const FORCE = has('--force')
const DRY = has('--dry-run')

const say = value => process.stdout.write(`${JSON.stringify(value)}\n`)
const slash = p => p.replace(/\\/g, '/').replace(/\/+$/, '')
const list = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => re.test(n)).map(n => path.join(dir, n)) : [])
const readJson = file => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

// Every ledger on disk, by session id: a live one with calls is never touched.
const held = new Map()
for (const month of list(LEDGER, /^\d{4}-\d{2}$/)) {
  for (const file of list(month, /\.json$/)) {
    if (file.endsWith('.calls.json')) continue
    const l = parseLedger(fs.readFileSync(file, 'utf8'))
    if (l !== null) held.set(l.sessionId, { file, l })
  }
}

const repoOf = new Map()
const repoFor = cwd => {
  if (!repoOf.has(cwd)) {
    let found
    try {
      const root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
      if (root !== '') found = { root: slash(root), name: null }
    } catch {
      // not a repo, or gone since
    }
    repoOf.set(cwd, found)
  }

  return repoOf.get(cwd)
}

const n = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

// One call per API response: streamed chunks repeat the same message id and usage.
const readCalls = async (file, kind, agentId) => {
  const calls = []
  const seen = new Set()
  const info = {}
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  for await (const line of rl) {
    const hasUsage = line.includes('"usage"')
    if (!hasUsage && info.cwd !== undefined) continue
    let o
    try {
      o = JSON.parse(line)
    } catch {
      continue
    }
    if (info.cwd === undefined && typeof o.cwd === 'string') {
      info.cwd = o.cwd
      if (typeof o.gitBranch === 'string' && o.gitBranch !== '') info.branch = o.gitBranch
      if (typeof o.version === 'string') info.version = o.version
    }
    if (typeof o.timestamp === 'string') {
      const at = Date.parse(o.timestamp)
      if (!Number.isNaN(at)) {
        info.first ??= at
        info.last = at
      }
    }
    if (!hasUsage || o.type !== 'assistant' || o.message?.usage === undefined) continue
    const key = o.message.id ?? o.requestId ?? o.uuid
    if (seen.has(key)) continue
    seen.add(key)
    const u = o.message.usage
    const usage = {
      input_tokens: n(u.input_tokens),
      output_tokens: n(u.output_tokens),
      cache_read_input_tokens: n(u.cache_read_input_tokens),
      cache_creation_input_tokens: n(u.cache_creation_input_tokens),
    }
    calls.push({
      at: Date.parse(o.timestamp ?? '') || info.last || 0,
      kind,
      agentId,
      model: o.message.model ?? '',
      usage,
      cw1h: Math.min(n(u.cache_creation?.ephemeral_1h_input_tokens), usage.cache_creation_input_tokens),
    })
  }

  return { calls, info }
}

const agentId = file => path.basename(file, '.jsonl').replace(/^agent-/, '')

const buildSession = async (projDir, file) => {
  const id = path.basename(file, '.jsonl')
  const dir = path.join(projDir, id)
  const main = await readCalls(file, 'main', undefined)
  const agents = []
  for (const f of list(path.join(dir, 'subagents'), /^agent-.*\.jsonl$/)) {
    const meta = readJson(f.replace(/\.jsonl$/, '.meta.json')) ?? {}
    agents.push({ id: agentId(f), kind: 'subagent', type: meta.agentType ?? 'unknown', description: meta.description, read: await readCalls(f, 'subagent', agentId(f)) })
  }
  for (const wf of list(path.join(dir, 'subagents', 'workflows'), /^wf_/)) {
    for (const f of list(wf, /^agent-.*\.jsonl$/)) {
      const meta = readJson(f.replace(/\.jsonl$/, '.meta.json')) ?? {}
      agents.push({ id: agentId(f), kind: 'workflow', type: meta.agentType ?? 'workflow-subagent', runId: path.basename(wf), description: meta.description, read: await readCalls(f, 'workflow', agentId(f)) })
    }
  }
  const calls = [...main.calls, ...agents.flatMap(a => a.read.calls)].sort((a, b) => a.at - b.at)
  if (calls.length === 0) return null
  const startedAt = Math.min(main.info.first ?? Infinity, calls[0].at)
  const endedAt = Math.max(main.info.last ?? 0, calls.at(-1).at)
  const cwd = slash(main.info.cwd ?? projDir)
  const repo = main.info.cwd === undefined ? undefined : repoFor(main.info.cwd)
  let l = newLedger({ sessionId: id, path: slash(path.join(LEDGER, monthKey(startedAt, TZ), `${id}.json`)), startedAt, cwd })
  l = {
    ...l,
    source: 'backfill',
    ...(main.info.version === undefined ? {} : { engineVersion: main.info.version }),
    ...(repo === undefined
      ? {}
      : { repo: { ...repo, name: path.basename(repo.root), ...(main.info.branch === undefined ? {} : { branch: main.info.branch }) } }),
  }
  for (const a of agents) {
    l = withAgent(l, a.id, {
      kind: a.kind,
      type: a.type,
      ...(a.runId === undefined ? {} : { runId: a.runId }),
      ...(typeof a.description === 'string' && a.description !== '' ? { description: a.description.slice(0, 80) } : {}),
    })
  }
  for (const c of calls) {
    // Without a 1h breakdown a write is priced at 5m, the default for every loop but a subscription's main thread.
    const cost = callCost(LIST_PRICES, c.model, c.usage, '5m', c.cw1h)
    l = applyStep(l, {
      at: c.at,
      day: dayKey(c.at, TZ),
      kind: c.kind,
      model: c.model,
      usage: c.usage,
      cost,
      ...(c.agentId === undefined ? {} : { agentId: c.agentId }),
    })
  }

  return { ...l, updatedAt: endedAt, endedAt, endReason: 'backfill' }
}

const files = []
for (const projDir of list(PROJECTS, /./).filter(p => fs.statSync(p).isDirectory())) {
  for (const file of list(projDir, /\.jsonl$/)) files.push([projDir, file])
}

const started = Date.now()
const tally = { written: 0, kept: 0, empty: 0, outside: 0, calls: 0, cost: 0 }
for (let i = 0; i < files.length; i++) {
  if (i % 50 === 0) say({ progress: i, of: files.length })
  const [projDir, file] = files[i]
  const id = path.basename(file, '.jsonl')
  const prior = held.get(id)
  if (id === SKIP || (prior !== undefined && prior.l.totals.calls > 0 && !(FORCE && prior.l.source === 'backfill'))) {
    tally.kept++
    continue
  }
  // A month filter skips a transcript last written before that month, without reading it.
  if (MONTH !== '' && monthKey(fs.statSync(file).mtimeMs, TZ) < MONTH) {
    tally.outside++
    continue
  }
  const l = await buildSession(projDir, file)
  if (l === null) {
    tally.empty++
    continue
  }
  if (MONTH !== '' && !Object.keys(l.byDay).some(day => day.startsWith(MONTH))) {
    tally.outside++
    continue
  }
  if (!DRY) {
    // An empty ledger the live mod left (v0.1 wrote one per session) is replaced where it lay.
    if (prior !== undefined && prior.file !== l.path) fs.rmSync(prior.file, { force: true })
    fs.mkdirSync(path.dirname(l.path), { recursive: true })
    fs.writeFileSync(l.path, JSON.stringify(l))
  }
  tally.written++
  tally.calls += l.totals.calls
  tally.cost += l.totals.cost
}
say({ done: true, transcripts: files.length, ...tally, cost: Math.round(tally.cost * 100) / 100, ms: Date.now() - started, dryRun: DRY })

// run-cost.mjs: the cost of one Workflow run, per agent, from usage-meter's call ledger. Node only.
//
// Usage: node <kit>/scripts/run-cost.mjs <run transcript dir> [--meter-home <dir>] [--json]
//   The transcript dir is the one the Workflow tool prints ("Transcript dir: ...\subagents\workflows\
//   wf_..."); nested runs (a wave's tasks) write their agents there too. The session id is the folder
//   above "subagents". The ledger is <meter home>/<YYYY-MM>/<session id>.calls.json (usage-meter;
//   default ~/.claude/usage-meter, any month). Prints one line per agent (label, model, tokens,
//   cost) and the total. Exit codes: 0 printed, 2 usage, 3 no ledger or no agent of the run in it.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const fail = (msg, exitCode) => Object.assign(new Error(msg), { exitCode })

// Agents of the run: { id, label, phase, model } from each agent-<id>.meta.json in dir.
export function runAgents(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => /^agent-.+\.meta\.json$/.test(f))
    .map((f) => {
      const m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
      return { id: f.slice(6, -10), label: m.description || '?', phase: m.workflowPhase || '', model: m.model || '?' }
    })
}

// Sums the ledger rows of each agent id. ledger: usage-meter's calls.json.
export function costOf(ledger, agents) {
  const col = Object.fromEntries(ledger.columns.map((c, i) => [c, i]))
  const byId = new Map(agents.map((a) => [a.id, Object.assign({ calls: 0, in: 0, cacheWrite: 0, cacheRead: 0, out: 0, usd: 0 }, a)]))
  for (const r of ledger.rows) {
    const a = byId.get(ledger.agents[r[col.agent]])
    if (!a) continue
    a.calls++
    for (const k of ['in', 'cacheWrite', 'cacheRead', 'out']) a[k] += r[col[k]]
    a.usd += r[col.costMicroUsd] / 1e6
  }
  const rows = [...byId.values()]
  return { rows, usd: rows.reduce((s, a) => s + a.usd, 0), tokens: rows.reduce((s, a) => s + a.in + a.cacheWrite + a.cacheRead + a.out, 0) }
}

function findLedger(meterHome, sessionId) {
  if (!fs.existsSync(meterHome)) return null
  for (const month of fs.readdirSync(meterHome).filter((d) => /^\d{4}-\d{2}$/.test(d)).sort().reverse()) {
    const f = path.join(meterHome, month, `${sessionId}.calls.json`)
    if (fs.existsSync(f)) return f
  }
  return null
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const argv = process.argv.slice(2)
    const i = argv.indexOf('--meter-home')
    const meterHome = i >= 0 ? argv.splice(i, 2)[1] : path.join(os.homedir(), '.claude', 'usage-meter')
    const json = argv.includes('--json')
    const dir = argv.filter((a) => a !== '--json')[0]
    if (!dir || !fs.existsSync(dir)) throw fail('usage: node run-cost.mjs <run transcript dir> [--meter-home <dir>] [--json]', 2)
    const parts = path.resolve(dir).split(path.sep)
    const sessionId = parts[parts.lastIndexOf('subagents') - 1]
    if (!sessionId) throw fail(`${dir} is not under <session>/subagents/`, 2)
    const file = findLedger(meterHome, sessionId)
    if (!file) throw fail(`no usage-meter ledger for session ${sessionId} under ${meterHome}`, 3)
    const r = costOf(JSON.parse(fs.readFileSync(file, 'utf8')), runAgents(dir))
    if (!r.rows.some((a) => a.calls)) throw fail(`the ledger ${file} has no calls of this run's agents yet`, 3)
    if (json) console.log(JSON.stringify(r, null, 2))
    else {
      for (const a of r.rows) console.log(`${a.label.padEnd(20)} ${a.model.padEnd(7)} ${String(a.calls).padStart(3)} calls ${String(a.in + a.cacheWrite + a.cacheRead + a.out).padStart(9)} tok  $${a.usd.toFixed(3)}`)
      console.log(`total: ${r.rows.length} agents, ${r.tokens} tokens, $${r.usd.toFixed(3)}`)
    }
  } catch (e) {
    console.error(`run-cost: ${e.message}`)
    process.exit(e.exitCode || 2)
  }
}

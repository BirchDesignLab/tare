// Live check of the prefix stagger: one headless session dispatches three sibling subagents (same type and model)
// in one message, then usage-meter's .calls.json for that session shows each subagent's first call: a follower
// that read the leader's prefix has a large cacheRead and a small cacheWrite; one written cold, the reverse.
// Why kept: the stagger's saving is a claim about the API's cache; this is how it was checked (and can be again).
//
// Usage: node scripts/stagger-probe.mjs [--plugin-dir <tiering-guard folder>] [--label <name>]
//   With --plugin-dir the installed tiering-guard is disabled for the run and that folder loaded instead;
//   without it the installed version runs (the baseline before 1.2.0).
// Needs usage-meter installed (it writes the ledgers). Costs a few cents (three tiny sonnet subagents).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const arg = name => {
  const i = process.argv.indexOf(name)
  return i < 0 ? undefined : process.argv[i + 1]
}
const pluginDir = arg('--plugin-dir')
const label = arg('--label') ?? (pluginDir === undefined ? 'installed' : 'plugin-dir')

const prompt =
  'In ONE message, make three Agent tool calls in parallel, each with subagent_type "general-purpose" and model "sonnet", ' +
  'descriptions "probe 1", "probe 2", "probe 3", and prompt "Reply with the single word OK. Use no tools." ' +
  'When all three have answered, reply DONE and nothing else.'

const args = ['-p', prompt, '--model', 'sonnet', '--output-format', 'json', '--allowedTools', 'Agent']
if (pluginDir !== undefined) {
  args.push('--plugin-dir', pluginDir, '--settings', JSON.stringify({ enabledPlugins: { 'tiering-guard@generic-build-tools': false } }))
}

// A fresh empty folder per run: the working directory is in the subagents' system prompt, so one run never reads
// another's cached prefix.
const cwd = mkdtempSync(join(tmpdir(), 'stagger-probe-'))
const started = Date.now()
const quoted = process.platform === 'win32' ? args.map(a => (/[\s"{}]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : args
const run = spawnSync('claude', quoted, { cwd, encoding: 'utf8', shell: process.platform === 'win32', timeout: 300_000 })
if (run.status !== 0) {
  console.error(run.stderr || run.stdout)
  process.exit(1)
}
const sessionId = JSON.parse(run.stdout).session_id

const month = new Date().toISOString().slice(0, 7)
const ledger = join(homedir(), '.claude', 'usage-meter', month, `${sessionId}.calls.json`)
if (!existsSync(ledger) || statSync(ledger).mtimeMs < started) {
  console.error(`no calls ledger for ${sessionId} at ${ledger}`)
  process.exit(1)
}
const l = JSON.parse(readFileSync(ledger, 'utf8'))
const col = Object.fromEntries(l.columns.map((c, i) => [c, i]))
const first = new Map()
for (const r of l.rows) if (r[col.agent] >= 0 && !first.has(r[col.agent])) first.set(r[col.agent], r)

console.log(`${label}: session ${sessionId}`)
console.log('agent  tSec  model                  cacheWrite  cacheRead')
for (const [agent, r] of [...first].sort((a, b) => a[1][col.tSec] - b[1][col.tSec])) {
  const model = l.models[r[col.model]] ?? '?'
  console.log(
    `${String(agent).padEnd(6)} ${String(r[col.tSec]).padStart(4)}  ${model.padEnd(22)} ${String(r[col.cacheWrite]).padStart(10)} ${String(r[col.cacheRead]).padStart(10)}`,
  )
}
// Siblings wrote cold the shared prefix the first one could have given them.
const rows = [...first.values()].sort((a, b) => a[col.tSec] - b[col.tSec])
const followersCold = rows.slice(1).reduce((n, r) => n + r[col.cacheWrite], 0)
const followersRead = rows.slice(1).reduce((n, r) => n + r[col.cacheRead], 0)
console.log(`followers: cacheWrite ${followersCold}, cacheRead ${followersRead}`)

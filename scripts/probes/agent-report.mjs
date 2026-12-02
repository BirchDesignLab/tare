#!/usr/bin/env node
// Runs the agent-report probe mod in one session over stream-json, asks for one foreground and one background
// agent, waits, and prints what the mod wrote. See agent-report/hooks/register.ts.
// Usage: node scripts/probes/agent-report.mjs [waitSeconds]   (default 90)
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const waitMs = Number(process.argv[2] ?? 90) * 1000
const dir = mkdtempSync(join(tmpdir(), 'agent-report-'))
const out = join(dir, 'probe.log')
const child = spawn(
  'claude',
  ['--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json', '--model', 'claude-haiku-5-5', '--plugin-dir', join(here, 'agent-report'), '--allowedTools', 'Agent'],
  { cwd: dir, stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, AGENT_REPORT_PROBE_OUT: out }, shell: process.platform === 'win32' },
)
let results = 0
let buf = ''
child.stdout.on('data', chunk => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (line === '') continue
    let m
    try { m = JSON.parse(line) } catch { continue }
    if (m.type === 'result') { results += 1; console.log('result:', String(m.result ?? '').replace(/\s+/g, ' ').slice(0, 200)) }
  }
})
const PROMPT = 'Do exactly this, in order, with the Agent tool. 1) Dispatch one general-purpose agent in the foreground (no run_in_background) with the prompt "Reply with the single word: alpha". 2) Then dispatch one general-purpose agent with run_in_background set to true and the prompt "Reply with the single word: beta". 3) Then reply "dispatched" and stop; do not wait for the second agent.'
child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: PROMPT } }) + '\n')
setTimeout(() => {
  console.log(`--- ${results} results; the mod wrote:`)
  console.log(existsSync(out) ? readFileSync(out, 'utf8') : '(nothing)')
  child.stdin.end()
  setTimeout(() => { child.kill(); process.exit(0) }, 2000)
}, waitMs)

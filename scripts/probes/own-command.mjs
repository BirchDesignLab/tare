#!/usr/bin/env node
// Runs the own-command probe mod in one session over stream-json (as the desktop app drives a session), sends one
// prompt, waits for anything the mod queued, and prints what the mod wrote. See own-command/hooks/register.ts.
// Usage: node scripts/probes/own-command.mjs [waitSeconds]   (default 20)
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const waitMs = Number(process.argv[2] ?? 20) * 1000
const out = join(mkdtempSync(join(tmpdir(), 'own-command-')), 'probe.log')
const child = spawn(
  'claude',
  ['--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json', '--model', 'claude-haiku-5-5', '--plugin-dir', join(here, 'own-command')],
  { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, OWN_COMMAND_PROBE_OUT: out }, shell: process.platform === 'win32' },
)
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
    if (m.type === 'result') console.log('result:', String(m.result ?? '').replace(/\s+/g, ' ').slice(0, 200))
    else if (/ownprobe/.test(line) && m.type !== 'system') console.log(m.type, line.replace(/\s+/g, ' ').slice(0, 300))
  }
})
child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: 'Reply with the one word: hi' } }) + '\n')
setTimeout(() => {
  console.log('--- the mod wrote:')
  console.log(existsSync(out) ? readFileSync(out, 'utf8') : '(nothing)')
  child.stdin.end()
  setTimeout(() => { child.kill(); process.exit(0) }, 2000)
}, waitMs)

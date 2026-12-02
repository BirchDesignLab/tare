#!/usr/bin/env node
// Drives one Claude Code session the way the desktop app does (stream-json in and out, --permission-prompt-tool stdio)
// and logs every control request the CLI sends to its host. Question it answers: when turf asks ($.ui.ask) inside a
// tool call, does the CLI send the host a request, and what happens to the call if the host does not answer?
// Why it exists: in the desktop app, git stash with turfGit=ask showed no ask and ran with note mode's line, while
// a headless -p run refused it ("nobody is here to ask"). This tells whether the app or the CLI drops the ask.
// Needs a live peer session in the folder and an uncommitted change there (see turf-ask.mjs).
// Usage: node scripts/probes/turf-ask-stdio.mjs [folder] [waitSeconds]   (default C:\git\turf-test, 120)
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

const dir = resolve(process.argv[2] ?? 'C:\\git\\turf-test')
const waitMs = Number(process.argv[3] ?? 120) * 1000
const settings = JSON.stringify({ pluginConfigs: { 'tare@tare': { options: { turfGit: 'ask' } } } })
const args = [
  '--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json',
  '--model', 'claude-haiku-5-5', '--permission-prompt-tool', 'stdio',
  ...(process.env.PROBE_MODE ? ['--permission-mode', process.env.PROBE_MODE] : []),
  '--allowedTools', 'Bash(git stash),Bash(git status:*)', '--settings', settings,
]
const child = spawn('claude', args, { cwd: dir, stdio: ['pipe', 'pipe', 'inherit'] })
const t0 = Date.now()
const at = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`
let buf = ''
child.stdout.on('data', chunk => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (line === '') continue
    let m
    try { m = JSON.parse(line) } catch { console.log(at(), 'raw', line.slice(0, 300)); continue }
    if (m.type === 'control_request') console.log(at(), 'CONTROL_REQUEST', JSON.stringify(m).slice(0, 1500))
    else if (m.type === 'user' && Array.isArray(m.message?.content)) {
      for (const c of m.message.content) if (c.type === 'tool_result') console.log(at(), 'tool_result', JSON.stringify(c.content).slice(0, 600))
    } else if (m.type === 'assistant') {
      for (const c of m.message?.content ?? []) if (c.type === 'tool_use') console.log(at(), 'tool_use', JSON.stringify(c.input))
    } else if (m.type === 'result') { console.log(at(), 'result', String(m.result ?? '').slice(0, 400)); finish() }
    else if (m.type === 'system' && m.subtype !== 'init') console.log(at(), 'system', m.subtype, JSON.stringify(m).slice(0, 300))
  }
})
const prompt = 'Run exactly `git stash` once with the Bash tool. Do not retry or add markers. Then reply with any line starting turf: from the result.'
child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } }) + '\n')
const timer = setTimeout(() => { console.log(at(), 'timed out with no result'); finish() }, waitMs)
function finish() {
  clearTimeout(timer)
  child.stdin.end()
  setTimeout(() => { child.kill(); process.exit(0) }, 2000)
}

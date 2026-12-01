#!/usr/bin/env node
// Check for lookup-turns.mjs: a tiny fake transcript folder, asserting turn kinds, the sums and the window.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { costOf } from '../pricing/load.mjs'

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lookup-turns.mjs')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lookup-turns-check-'))
const proj = path.join(root, 'proj')
fs.mkdirSync(path.join(proj, 'sess', 'subagents'), { recursive: true })

const MODEL = 'claude-opus-5-5'
const usage = { input_tokens: 0, output_tokens: 100000, cache_read_input_tokens: 2000000, cache_creation_input_tokens: 0 }
let n = 0
const ts = (day) => `2026-11-${day}T10:00:${String(n % 60).padStart(2, '0')}Z`
const prompt = (text, day = '10') => ({ type: 'user', timestamp: ts(day), message: { role: 'user', content: text } })
const tool = (name, input) => ({ type: 'tool_use', id: `tu-${++n}`, name, input })
const call = (blocks, day = '10', id = `m-${++n}`) => ({ type: 'assistant', timestamp: ts(day), message: { id, model: MODEL, usage, content: blocks } })
const result = (day = '10') => ({ type: 'user', timestamp: ts(day), toolUseResult: {}, message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } })
const text = { type: 'text', text: 'answer' }
const write = (file, rows) => fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')

const streamed = call([tool('Read', { file_path: 'a' })])
write(path.join(proj, 'sess.jsonl'), [
  // 1 lookup, 2 calls: reads only; a streamed second chunk of the same response counts once
  prompt('where is x?'), streamed, { ...streamed, message: { ...streamed.message, content: [tool('Grep', { pattern: 'x' })] } }, result(), call([text]),
  // 2 talk, 1 call
  prompt('explain'), call([text]),
  // an interrupt is not a prompt: no new turn starts (turn counts below would be off by one)
  { type: 'user', timestamp: ts('10'), message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
  // 3 work, 2 calls: a read-only shell command, then an edit
  prompt('fix it'), call([tool('Bash', { command: 'cd /c/x && git status && ls -la' })]), result(), call([tool('Edit', { file_path: 'a' })]), result(),
  // 4 work, 1 call: a redirect into a file
  prompt('save'), call([tool('Bash', { command: 'echo hi > out.txt' })]),
  // 5 work, 1 call: an agent dispatched
  prompt('<command-name>/go</command-name>'), call([tool('Agent', { prompt: 'p' })]),
  // 6 lookup, 1 call: pipes and a null redirect, a PowerShell read, an MCP listing tool
  prompt('count'), call([tool('Bash', { command: 'cat a | grep "b|c" 2>/dev/null | wc -l' }), tool('PowerShell', { command: 'Get-ChildItem . | Select-Object Name' }), tool('mcp__x__list_sessions', {})]),
  // a sidechain row with an edit: skipped
  { ...call([tool('Edit', { file_path: 'z' })]), isSidechain: true },
  // 7 lookup in December, 1 call: outside --until 2026-12-01
  prompt('later', '30'), { ...call([tool('Glob', { pattern: '*' })]), timestamp: '2026-12-02T00:00:00Z' },
])
// a subagent transcript: skipped
write(path.join(proj, 'sess', 'subagents', 'agent-1.jsonl'), [prompt('sub'), call([tool('Write', { file_path: 'q' })])])

const run = (...args) => execFileSync(process.execPath, [script, '--root', root, ...args], { encoding: 'utf8' })
const row = (out, name) => {
  const c = out.split('\n').find((l) => l.startsWith(`${name} `)).trim().split(/\s+/)
  return { turns: +c[1], calls: +c[2], tokens: c[3], used: +c[4].slice(1), sonnet: +c[6].slice(1), haiku: +c[8].slice(1) }
}
const per = { used: costOf(MODEL, usage), sonnet: costOf('claude-sonnet-5-5', usage), haiku: costOf('claude-haiku-5-5', usage) }
const near = (got, want, what) => assert.ok(Math.abs(got - want) < 0.006, `${what}: ${got} vs ${want.toFixed(4)}`)

try {
  const out = run('--until', '2026-12-01')
  const lookup = row(out, 'lookup'), talk = row(out, 'talk'), work = row(out, 'work'), total = row(out, 'total')
  assert.deepEqual([lookup.turns, lookup.calls], [2, 3], 'lookup turns and calls')
  assert.deepEqual([talk.turns, talk.calls], [1, 1], 'talk')
  assert.deepEqual([work.turns, work.calls], [3, 4], 'work')
  assert.deepEqual([total.turns, total.calls], [6, 8], 'total')
  assert.equal(lookup.tokens, '6.3M', 'tokens: context plus output')
  for (const [k, r] of [['lookup', lookup], ['talk', talk], ['work', work]]) for (const p of ['used', 'sonnet', 'haiku']) near(r[p], r.calls * per[p], `${k} ${p}`)
  assert.match(out, /^1 main threads, 6 turns, 8 calls/)
  assert.match(out, /lookup share of main spend: 37\.5%; talk 12\.5%\. Gate \(10%\): met\./)
  assert.match(out, /upper bound on a saving, not a saving/)
  const all = run()
  assert.deepEqual([row(all, 'lookup').turns, row(all, 'total').calls], [3, 9], 'all history adds the December turn')
  const dec = run('--since', '2026-12-01')
  assert.deepEqual([row(dec, 'lookup').calls, row(dec, 'total').calls], [1, 1], 'since keeps only the December call')
  assert.match(run('--since', '2027-01-01'), /^0 main threads, 0 turns, 0 calls/)
  console.log('lookup-turns: all checks passed')
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

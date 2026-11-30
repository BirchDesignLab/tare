#!/usr/bin/env node
// Check for waste-census.mjs windowing: synthetic transcripts on both sides of a day boundary.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'waste-census.mjs')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'waste-census-check-'))
const proj = path.join(root, 'proj')
fs.mkdirSync(proj)

const call = (id, ts) => ({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 }, content: [{ type: 'tool_use', id: `tu-${id}`, name: 'Bash', input: { command: 'git status' } }] } })
const errResult = (id, ts) => ({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: `tu-${id}`, is_error: true, content: 'Exit code 1\nerror: boom' }] } })
const write = (name, rows) => fs.writeFileSync(path.join(proj, name), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')

// Straddles the boundary 2026-10-24: 2 calls before, 3 on/after. Its mtime is "now", so mtime must not decide anything.
write('straddle.jsonl', [
  call('a1', '2026-10-23T10:00:00Z'), errResult('a1', '2026-10-23T10:00:01Z'),
  call('a2', '2026-10-23T23:59:59Z'),
  call('a3', '2026-10-24T00:00:00Z'), errResult('a3', '2026-10-24T00:00:01Z'),
  call('a4', '2026-10-24T12:00:00Z'), call('a5', '2026-10-25T12:00:00Z'),
])
// Entirely before the boundary, but fresh mtime: must not leak into --since.
write('old.jsonl', [call('b1', '2026-10-01T00:00:00Z'), call('b2', '2026-10-02T00:00:00Z')])

const run = (...args) => execFileSync(process.execPath, [script, '--root', root, ...args], { encoding: 'utf8' })
const calls = (out) => Number(out.match(/main threads, (\d+) calls/)[1])
const sessions = (out) => Number(out.match(/^(\d+) main threads/)[1])
const errors = (out) => Number(out.match(/Tool errors: (\d+)/)[1])

try {
  const all = run(), before = run('--until', '2026-10-24'), after = run('--since', '2026-10-24')
  assert.equal(calls(all), 7, 'all history')
  assert.equal(calls(before), 4, 'until is exclusive upper bound')
  assert.equal(calls(after), 3, 'since is inclusive lower bound, by row timestamp not file mtime')
  assert.equal(calls(before) + calls(after), calls(all), 'adjacent windows partition')
  assert.equal(sessions(before), 2); assert.equal(sessions(after), 1)
  assert.equal(errors(before), 1); assert.equal(errors(after), 1)
  assert.equal(calls(run('--since', '2026-10-23', '--until', '2026-10-25')), 4, 'both bounds')
  assert.equal(calls(run('--since', '2026-12-01')), 0, 'empty window')
  assert.match(after, /Rates per 1,000 calls \(3 calls\)/)
  assert.match(after, /tool errors 333\.3 \(1\)/)
  assert.match(after, /status polls 333\.3 \(1\)/)
  console.log('waste-census windowing: all checks passed')
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

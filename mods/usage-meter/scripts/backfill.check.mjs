#!/usr/bin/env node
// Checks backfill.mjs on a made-up transcript tree: the main/subagent/workflow split, streamed chunks counted once,
// 1h cache writes priced at 2x, a live ledger left alone, an empty v0.1 ledger replaced.
// Usage: node mods/usage-meter/scripts/backfill.check.mjs   (exits 1 on a failed check)

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-meter-backfill-'))
const projects = path.join(tmp, 'projects', 'C--demo')
const ledger = path.join(tmp, 'ledger')
const write = (file, lines) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, lines.map(line => JSON.stringify(line)).join('\n'))
}
const call = (id, at, usage, model = 'claude-opus-5-5') => ({
  type: 'assistant',
  timestamp: at,
  cwd: tmp,
  gitBranch: 'main',
  version: '2.1.308',
  message: { id, model, usage },
})
const U = { input_tokens: 10, output_tokens: 1000, cache_read_input_tokens: 150_000, cache_creation_input_tokens: 2000 }

const S1 = 'aaaaaaaa-0000-0000-0000-000000000001'
write(path.join(projects, `${S1}.jsonl`), [
  { type: 'user', timestamp: '2026-10-22T18:00:00.000Z', cwd: tmp },
  call('m1', '2026-10-22T18:00:01.000Z', U),
  call('m1', '2026-10-22T18:00:01.500Z', U), // the same response streamed again
  call('m2', '2026-10-22T18:01:00.000Z', { ...U, cache_creation: { ephemeral_1h_input_tokens: 2000 } }),
])
write(path.join(projects, S1, 'subagents', 'agent-x1.jsonl'), [call('s1', '2026-10-22T18:00:30.000Z', U, 'claude-haiku-5-5')])
fs.writeFileSync(path.join(projects, S1, 'subagents', 'agent-x1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'look' }))
write(path.join(projects, S1, 'subagents', 'workflows', 'wf_1', 'agent-w1.jsonl'), [call('w1', '2026-10-22T18:00:40.000Z', U)])

// A session the live mod already records, and one v0.1 left an empty ledger for.
const S2 = 'aaaaaaaa-0000-0000-0000-000000000002'
const S3 = 'aaaaaaaa-0000-0000-0000-000000000003'
write(path.join(projects, `${S2}.jsonl`), [call('m3', '2026-10-22T19:00:00.000Z', U)])
write(path.join(projects, `${S3}.jsonl`), [call('m4', '2026-10-22T20:00:00.000Z', U)])
const stub = (id, calls) => ({ v: 1, sessionId: id, path: '', startedAt: 0, totals: { calls } })
fs.mkdirSync(path.join(ledger, '2026-10'), { recursive: true })
fs.writeFileSync(path.join(ledger, '2026-10', `${S2}.json`), JSON.stringify(stub(S2, 7)))
fs.writeFileSync(path.join(ledger, '2026-10', `${S3}.json`), JSON.stringify(stub(S3, 0)))

const out = execFileSync(process.execPath, [path.join(here, 'backfill.mjs'), '--ledger', ledger, '--projects', path.dirname(projects), '--tz-offset', '0'], { encoding: 'utf8' })
const done = JSON.parse(out.trim().split('\n').at(-1))
assert.equal(done.written, 2)
assert.equal(done.kept, 1)

const l1 = JSON.parse(fs.readFileSync(path.join(ledger, '2026-10', `${S1}.json`), 'utf8'))
assert.equal(l1.source, 'backfill')
assert.equal(l1.totals.calls, 4)
assert.equal(l1.byKind.main.calls, 2)
assert.equal(l1.byKind.subagent.calls, 1)
assert.equal(l1.byKind.workflow.calls, 1)
assert.equal(l1.agents.x1.type, 'Explore')
assert.equal(l1.agents.w1.runId, 'wf_1')
assert.equal(l1.repo, undefined) // the temp folder is no git repo
// m1 at 5m: 0.06004; m2 with its write at 1h: 0.06604
assert.equal(Math.round(l1.byKind.main.cost * 1e6), Math.round((0.06004 + 0.06604) * 1e6))
assert.equal(JSON.parse(fs.readFileSync(path.join(ledger, '2026-10', `${S2}.json`), 'utf8')).totals.calls, 7)
assert.equal(JSON.parse(fs.readFileSync(path.join(ledger, '2026-10', `${S3}.json`), 'utf8')).totals.calls, 1)

fs.rmSync(tmp, { recursive: true, force: true })
console.log('backfill checks pass')

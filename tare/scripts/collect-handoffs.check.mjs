#!/usr/bin/env node
// Checks collect-handoffs.mjs on made-up folders: a new handoff copied, an identical one skipped, a differing one
// left alone and reported, a BOM-prefixed handoff copied, other notes (a dated report too) left in place, a missing notes folder, a missing handoff folder.
// Usage: node tare/scripts/collect-handoffs.check.mjs   (exits 1 on a failed check)

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'collect-handoffs.mjs')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'collect-handoffs-'))
const notes = path.join(tmp, 'notes')
const handoffs = path.join(tmp, 'handoffs')
const run = (from, to) => spawnSync(process.execPath, [script, '--from', from, '--to', to], { encoding: 'utf8' })
const put = (dir, name, text) => {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), text)
}
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8')

try {
  // missing notes folder: nothing to collect, not an error
  fs.mkdirSync(handoffs)
  let r = run(notes, handoffs)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /nothing to collect/)

  // missing handoff folder: an error, and nothing is created
  r = run(notes, path.join(tmp, 'nope'))
  assert.equal(r.status, 1)
  assert.match(r.stderr, /no folder/)
  assert.equal(fs.existsSync(path.join(tmp, 'nope')), false)

  put(notes, '12-10-26-lane-a.md', '# Handoff new\n') // new file
  put(notes, '12-10-26-lane-b.md', '# Handoff same\n') // same file
  put(handoffs, '12-10-26-lane-b.md', '# Handoff same\n')
  put(notes, '12-10-26-lane-c.md', '# Handoff lane copy\n') // conflicting file
  put(handoffs, '12-10-26-lane-c.md', '# Handoff project copy\n')
  put(notes, 'findings.md', 'not a handoff\n') // other note
  put(notes, '12-10-26-lane-a-report.md', '# Report D5 to D8\n') // dated, but not a handoff
  put(notes, '12-10-26-lane-d.md', '\uFEFF# Handoff with a BOM\n') // BOM-prefixed handoff, still copied

  r = run(notes, handoffs)
  assert.equal(r.status, 1, 'a conflict exits 1')
  assert.match(r.stdout, /copied {3}12-10-26-lane-a\.md/)
  assert.match(r.stdout, /conflict 12-10-26-lane-c\.md/)
  assert.match(r.stdout, /copied {3}12-10-26-lane-d\.md/)
  assert.match(r.stdout, /2 copied, 1 already there, 1 conflict\(s\), 2 other note\(s\) left in place/)
  assert.equal(read(handoffs, '12-10-26-lane-a.md'), '# Handoff new\n')
  assert.equal(read(handoffs, '12-10-26-lane-d.md'), '\uFEFF# Handoff with a BOM\n', 'copied byte for byte, BOM kept')
  assert.equal(read(handoffs, '12-10-26-lane-c.md'), '# Handoff project copy\n', 'a conflict never overwrites')
  assert.equal(fs.existsSync(path.join(handoffs, 'findings.md')), false)
  assert.equal(fs.existsSync(path.join(handoffs, '12-10-26-lane-a-report.md')), false, 'a dated report stays put')

  // second run after the conflict is settled: nothing new, exit 0
  fs.rmSync(path.join(notes, '12-10-26-lane-c.md'))
  r = run(notes, handoffs)
  assert.equal(r.status, 0, r.stdout)
  assert.match(r.stdout, /0 copied, 3 already there, 0 conflict\(s\)/)

  // bad arguments
  r = spawnSync(process.execPath, [script, '--from', notes], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /usage/)

  console.log('collect-handoffs: all checks pass')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

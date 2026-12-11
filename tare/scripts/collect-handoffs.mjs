#!/usr/bin/env node
// Copies lane handoffs from the desktop app's shared notes folder into the project's handoff folder. A lane in a git
// worktree cannot write into the main checkout (the app's worktree guard refuses it), so it leaves its handoff in the
// notes folder and the manager runs this. Only handoffs are taken: named <MM-DD-YY>-<slug>.md with a first line that
// starts "# Handoff". Other notes (dated reports too) stay where they are. A file already in --to with the same content is skipped; with different content it is
// left alone and reported as a conflict.
// Usage: node tare/scripts/collect-handoffs.mjs --from <notes dir> --to <project handoff dir>
// Exit 0 when nothing conflicts, 1 on a conflict or a bad argument. Node only, no dependencies.

import fs from 'node:fs'
import path from 'node:path'

const HANDOFF = /^\d{2}-\d{2}-\d{2}-.+\.md$/
const HEADING = /^# Handoff\b/
const isHandoff = file => HEADING.test(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) // an editor may add a BOM

const arg = name => {
  const i = process.argv.indexOf(name)
  return i > 0 ? process.argv[i + 1] : undefined
}
const from = arg('--from')
const to = arg('--to')
if (!from || !to) {
  console.error('usage: node collect-handoffs.mjs --from <notes dir> --to <project handoff dir>')
  process.exit(1)
}
if (!fs.existsSync(to) || !fs.statSync(to).isDirectory()) {
  console.error(`collect-handoffs: no folder ${to} (the project's handoff folder); create it or fix --to`)
  process.exit(1)
}
if (!fs.existsSync(from)) {
  console.log(`collect-handoffs: no folder ${from} yet; nothing to collect`)
  process.exit(0)
}

const counts = { copied: 0, same: 0, conflict: 0, other: 0 }
for (const entry of fs.readdirSync(from, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
  if (!entry.isFile() || !entry.name.endsWith('.md')) continue
  const src = path.join(from, entry.name)
  if (!HANDOFF.test(entry.name) || !isHandoff(src)) {
    counts.other++
    continue
  }
  const dest = path.join(to, entry.name)
  if (fs.existsSync(dest)) {
    if (fs.readFileSync(src).equals(fs.readFileSync(dest))) counts.same++
    else {
      counts.conflict++
      console.log(`conflict ${entry.name}: ${dest} exists with different content; left both as they are`)
    }
    continue
  }
  fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL)
  counts.copied++
  console.log(`copied   ${entry.name}`)
}
console.log(
  `collect-handoffs: ${counts.copied} copied, ${counts.same} already there, ${counts.conflict} conflict(s)` +
    (counts.other ? `, ${counts.other} other note(s) left in place` : ''),
)
process.exit(counts.conflict ? 1 : 0)

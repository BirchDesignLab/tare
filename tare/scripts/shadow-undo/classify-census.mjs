#!/usr/bin/env node
// How many of the shell calls in past transcripts shadow-undo would snapshot: reads ~/.claude/projects/**/*.jsonl
// (read-only) and runs tare/hooks/features/shadow-undo/classify.ts over every Bash and PowerShell command.
// Usage: node tare/scripts/shadow-undo/classify-census.mjs [--top 25] [--root <projects folder>]

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { isReadOnlyCommand } from '../../hooks/features/shadow-undo/classify.ts'

const arg = name => {
  const i = process.argv.indexOf(name)
  return i === -1 ? undefined : process.argv[i + 1]
}
const root = arg('--root') ?? path.join(os.homedir(), '.claude', 'projects')
const top = Number(arg('--top') ?? 25)

const files = []
const walk = dir => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p)
    else if (entry.name.endsWith('.jsonl')) files.push(p)
  }
}
walk(root)

const seen = new Set()
const counts = { Bash: { ro: 0, write: 0 }, PowerShell: { ro: 0, write: 0 } }
const heads = new Map()
for (const file of files) {
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"tool_use"')) continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    for (const b of row?.message?.content ?? []) {
      if (b?.type !== 'tool_use' || !(b.name in counts) || seen.has(b.id)) continue
      seen.add(b.id)
      const cmd = String(b.input?.command ?? '')
      const ro = isReadOnlyCommand(cmd)
      counts[b.name][ro ? 'ro' : 'write']++
      if (!ro) {
        const head = cmd.trim().split(/\s+/).slice(0, 2).join(' ')
        heads.set(head, (heads.get(head) ?? 0) + 1)
      }
    }
  }
}

const pct = (a, b) => (b === 0 ? '0%' : `${Math.round((100 * a) / b)}%`)
console.log(`${files.length} transcripts`)
for (const [tool, c] of Object.entries(counts)) {
  const n = c.ro + c.write
  console.log(`${tool}: ${n} calls, ${c.ro} read-only (${pct(c.ro, n)}) skip, ${c.write} snapshot`)
}
console.log(`\nMost common snapshotted heads:`)
for (const [head, n] of [...heads].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${String(n).padStart(6)}  ${head}`)

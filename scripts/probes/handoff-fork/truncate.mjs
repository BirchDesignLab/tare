// Check 3 of the handoff-fork probe: copies a transcript up to just before the main-thread assistant message
// that holds row <line> (cut before that message's first row), under a new session id, so `claude --resume <new id>`
// opens the session as it stood before it wrote its handoff.
// Usage: node scripts/probes/handoff-fork/truncate.mjs <session id> <line> [projects dir]
// The default projects folder is the current folder's, named the way Claude Code names it: separators and colon become `-`.
import { readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

const [id, lineArg, dir = join(homedir(), '.claude', 'projects', process.cwd().replace(/[\\/:]/g, '-'))] = process.argv.slice(2)
const lines = readFileSync(join(dir, `${id}.jsonl`), 'utf8').split('\n')
const at = Number(lineArg)
const msgId = JSON.parse(lines[at]).message?.id
let cut = at
while (cut > 0) {
  let row
  try { row = JSON.parse(lines[cut - 1]) } catch { cut--; continue }
  if (row.message?.id === msgId || row.isSidechain) { cut--; continue }
  break
}
const last = JSON.parse(lines[cut - 1])
const fresh = randomUUID()
const out = lines.slice(0, cut).filter((l) => l.trim() !== '').map((l) => l.split(`"sessionId":"${id}"`).join(`"sessionId":"${fresh}"`))
writeFileSync(join(dir, `${fresh}.jsonl`), out.join('\n') + '\n')
console.log(JSON.stringify({ fresh, cut, lastType: last.type, lastContent: JSON.stringify(last.message?.content ?? '').slice(0, 160) }))

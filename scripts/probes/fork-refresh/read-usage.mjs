// Prints each main-thread API response's usage from a session transcript, with the 1h/5m split of cache writes.
// Usage: node scripts/probes/fork-refresh/read-usage.mjs <session id> [projects dir]
// The default projects folder is the current folder's, named the way Claude Code names it: separators and colon become `-`.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const [id, dir = join(homedir(), '.claude', 'projects', process.cwd().replace(/[\\/:]/g, '-'))] = process.argv.slice(2)
for (const line of readFileSync(join(dir, `${id}.jsonl`), 'utf8').split('\n')) {
  let row
  try { row = JSON.parse(line) } catch { continue }
  const u = row.message?.usage
  if (u === undefined) continue
  const cc = u.cache_creation ?? {}
  console.log(row.timestamp, `in ${u.input_tokens} read ${u.cache_read_input_tokens} write ${u.cache_creation_input_tokens}`,
    `(1h ${cc.ephemeral_1h_input_tokens ?? '?'} 5m ${cc.ephemeral_5m_input_tokens ?? '?'}) out ${u.output_tokens}`)
}

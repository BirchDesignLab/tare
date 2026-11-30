// Lists main-thread transcripts that wrote a docs/handoffs/ file, with the context size just before that write.
// Usage: node scripts/probes/handoff-fork/find-candidates.mjs [projects dir]
// The default projects folder is the current folder's, named the way Claude Code names it: separators and colon become `-`.
import { readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const dir = process.argv[2] ?? join(homedir(), '.claude', 'projects', process.cwd().replace(/[\\/:]/g, '-'))
for (const f of readdirSync(dir).filter((n) => n.endsWith('.jsonl'))) {
  let ctx = 0
  const lines = readFileSync(join(dir, f), 'utf8').split('\n')
  lines.forEach((line, i) => {
    let row
    try { row = JSON.parse(line) } catch { return }
    if (row.isSidechain) return
    const u = row.message?.usage
    for (const c of Array.isArray(row.message?.content) ? row.message.content : []) {
      const p = c?.type === 'tool_use' ? String(c.input?.file_path ?? '') : ''
      if (/docs[\\/]handoffs[\\/].+\.md$/.test(p) && c.name === 'Write') {
        console.log(f.replace('.jsonl', ''), `line ${i}`, `ctx ${Math.round(ctx / 1000)}k`, p.split(/[\/]/).pop(), `chars ${String(c.input?.content ?? '').length}`)
      }
    }
    if (u) ctx = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
  })
}

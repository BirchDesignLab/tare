// Prints the attachments a session transcript recorded, by type: what the engine injected for the model
// (skill listing, deferred-tool names, MCP instructions, ...) before any plugin rewrote it.
// Why: shows the real format of each listing on a surface (the desktop names connectors by UUID, say),
// which lean-gate's filters must parse. The transcript keeps the engine's record, not a plugin's rewrite.
// --from=<ISO time> and --to=<ISO time> keep rows in that window; --rows lists every row there (type, timestamp),
// attachment or not, to see what happened around a cache miss.
// Usage: node scripts/probes/transcript-attachments.mjs <transcript.jsonl> [type ...] [--full] [--from=..] [--to=..] [--rows]
import { readFileSync } from 'node:fs'

const [file, ...rest] = process.argv.slice(2)
if (file === undefined) {
  console.error('Usage: node transcript-attachments.mjs <transcript.jsonl> [type ...] [--full] [--from=..] [--to=..] [--rows]')
  process.exit(1)
}
const flag = name => rest.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const isFull = rest.includes('--full')
const isRows = rest.includes('--rows')
const from = flag('from') ?? ''
const to = flag('to') ?? '9999'
const wanted = new Set(rest.filter(arg => !arg.startsWith('--')))

const textOf = value => {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(textOf).join('\n')
  if (value !== null && typeof value === 'object') {
    for (const key of ['text', 'content', 'prompt']) if (key in value) return textOf(value[key])
    return JSON.stringify(value)
  }
  return String(value)
}

const found = new Map()
for (const line of readFileSync(file, 'utf8').split('\n')) {
  if (line.trim() === '') continue
  let row
  try {
    row = JSON.parse(line)
  } catch {
    continue
  }
  const at = typeof row.timestamp === 'string' ? row.timestamp : ''
  const hasWindow = from !== '' || to !== '9999'
  if (at === '' ? hasWindow : at < from || at > to) continue
  if (isRows) {
    const content = row.message?.content
    const blocks = Array.isArray(content) ? content.map(b => b.type + (b.name ? `:${b.name}` : '')).join(',') : typeof content
    console.log(`${at} ${row.type}${row.attachment ? `:${row.attachment.type}` : ''} ${row.message?.role ?? ''} ${blocks ?? ''}`)
    continue
  }
  const a = row.attachment
  if (a === undefined || typeof a.type !== 'string') continue
  found.set(a.type, (found.get(a.type) ?? 0) + 1)
  if (wanted.size > 0 && !wanted.has(a.type)) continue
  const { type, ...fields } = a
  const text = JSON.stringify(fields, null, 1)
  console.log(`===== ${type} ${row.timestamp ?? ''} (${text.length} chars)`)
  console.log(isFull ? text : text.slice(0, 3000))
}
console.log('\nAttachment types:', [...found].map(([type, n]) => `${type} ${n}`).join(', '))

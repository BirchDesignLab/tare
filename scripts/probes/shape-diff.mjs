// What changed between consecutive request shapes in Claude Code transcripts: the engine writes an
// `api-request-shape` row (system blocks and tools) each time a session's request shape changes (seen from 2.1.308).
// A changed system block or tool list rewrites the prompt cache from that point, so this names what broke it.
// Built 10-23-26 for the cache-break ideas in docs/ideas-10-23-26.md.
// Usage: node scripts/probes/shape-diff.mjs [--root <projectsDir>] [--match <dir regex>] [--verbose]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

const argv = process.argv.slice(2)
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt }
const ROOT = opt('--root', path.join(os.homedir(), '.claude', 'projects'))
const MATCH = new RegExp(opt('--match', '.'), 'i')
const VERBOSE = argv.includes('--verbose')

// First differing stretch of two texts, with a little context, so a changed section can be recognized.
function firstDiff(a, b) {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const clip = (s) => JSON.stringify(s.slice(Math.max(0, i - 40), i + 80))
  return `at char ${i}: ${clip(a)} -> ${clip(b)}`
}

const causes = {}
const note = (cause, detail) => { (causes[cause] ||= []).push(detail) }
const files = []
for (const d of fs.readdirSync(ROOT).filter((n) => MATCH.test(n))) {
  const dir = path.join(ROOT, d)
  if (!fs.statSync(dir).isDirectory()) continue
  for (const n of fs.readdirSync(dir)) if (n.endsWith('.jsonl')) files.push(path.join(dir, n))
}
let pairs = 0
for (const file of files) {
  let prev = null
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line.startsWith('{"type":"api-request-shape"')) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    const cur = o.shape
    if (prev) {
      pairs++
      const where = `${path.basename(path.dirname(file))}/${path.basename(file, '.jsonl').slice(0, 8)} ${o.timestamp}`
      const sa = prev.system || [], sb = cur.system || []
      for (let i = 0; i < Math.max(sa.length, sb.length); i++) {
        const ta = sa[i]?.text ?? '', tb = sb[i]?.text ?? ''
        if (ta !== tb) note(`system block ${i} changed`, `${where} ${firstDiff(ta, tb)}`)
      }
      const ta = new Map((prev.tools || []).map((t) => [t.name, JSON.stringify(t)]))
      const tb = new Map((cur.tools || []).map((t) => [t.name, JSON.stringify(t)]))
      const added = [...tb.keys()].filter((k) => !ta.has(k)), removed = [...ta.keys()].filter((k) => !tb.has(k))
      const changed = [...tb.keys()].filter((k) => ta.has(k) && ta.get(k) !== tb.get(k))
      if (added.length) note('tools added', `${where} ${added.slice(0, 6).join(', ')}${added.length > 6 ? ` +${added.length - 6}` : ''}`)
      if (removed.length) note('tools removed', `${where} ${removed.slice(0, 6).join(', ')}${removed.length > 6 ? ` +${removed.length - 6}` : ''}`)
      if (changed.length) note('tool definition changed', `${where} ${changed.slice(0, 6).join(', ')}`)
      if (!added.length && !removed.length && !changed.length && [...tb.keys()].join() !== [...ta.keys()].join()) note('tools reordered', where)
    }
    prev = cur
  }
}
console.log(`${pairs} shape changes in ${files.length} transcripts (root ${ROOT}, match ${MATCH})`)
for (const [cause, list] of Object.entries(causes).sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n${cause}: ${list.length}`)
  for (const d of list.slice(0, VERBOSE ? list.length : 5)) console.log(`  ${d}`)
}

// Shortens each cut's start and end anchors in tare/hooks/features/lean-gate/trims.ts to the fewest words (3 at least) that still find the
// same span in a description dump (tare/scripts/lean-gate/dump-descriptions.ps1), so the span and its fingerprint stay as they are.
// Why: the shipped mod should quote only a few words of the engine's text; the fingerprint does the matching.
// Run it after adding a cut (then trim-check.mjs --fill for its span). Node 24.22.1 or later (imports the .ts files).
// Usage: node tare/scripts/lean-gate/shorten-anchors.mjs <dump.json> [--write]
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { fingerprint } from '../../hooks/features/lean-gate/policy.ts'
import { TRIMS } from '../../hooks/features/lean-gate/trims.ts'

const MIN_WORDS = 3
const [dumpPath, ...flags] = process.argv.slice(2)
if (dumpPath === undefined) throw new Error('usage: shorten-anchors.mjs <dump.json> [--write]')
const dump = JSON.parse(readFileSync(dumpPath, 'utf8'))
const trimsPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'hooks', 'features', 'lean-gate', 'trims.ts')

/** Each word's [start, end) in `text`. */
const words = text => [...text.matchAll(/\S+/g)].map(m => [m.index, m.index + m[0].length])

const shorter = []
for (const [tool, cuts] of Object.entries(TRIMS)) {
  let running = dump[tool]?.description
  if (running === undefined) throw new Error(`${tool}: not in the dump`)
  for (const cut of cuts) {
    const at = running.indexOf(cut.start)
    const stop = at < 0 ? -1 : running.indexOf(cut.end, at)
    const finish = stop + cut.end.length
    if (at < 0 || stop < 0 || fingerprint(running.slice(at, finish)) !== cut.span) throw new Error(`${tool}: cut does not apply: ${cut.start}`)
    const ws = words(cut.start)
    let start = cut.start
    for (let k = Math.min(MIN_WORDS, ws.length); k <= ws.length; k += 1) {
      const cand = cut.start.slice(0, ws[k - 1][1])
      if (running.indexOf(cand) === at && running.indexOf(cand, at + 1) < 0) {
        start = cand
        break
      }
    }
    const we = words(cut.end)
    let end = cut.end
    for (let k = Math.min(MIN_WORDS, we.length); k <= we.length; k += 1) {
      const cand = cut.end.slice(we[we.length - k][0])
      const found = running.indexOf(cand, at)
      if (found >= 0 && found + cand.length === finish) {
        end = cand
        break
      }
    }
    if (fingerprint(running.slice(at, running.indexOf(end, at) + end.length)) !== cut.span) throw new Error(`${tool}: span moved`)
    shorter.push({ tool, old: cut, start, end })
    console.log(`${tool}: ${words(cut.start).length}+${words(cut.end).length} words -> ${words(start).length}+${words(end).length}`)
    const tail = cut.to === '' && running.startsWith('\n\n', finish) ? finish + 2 : finish
    running = running.slice(0, at) + cut.to + running.slice(tail)
  }
}

if (flags.includes('--write')) {
  const literal = value => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`
  const lines = readFileSync(trimsPath, 'utf8').split('\n')
  let i = 0
  for (const one of shorter) {
    for (const [field, value] of [['start', one.start], ['end', one.end]]) {
      while (i < lines.length && !new RegExp(`^\\s*${field}: `).test(lines[i])) i += 1
      const m = new RegExp(`^(\\s*${field}: )(.*),(\\r?)$`).exec(lines[i] ?? '')
      // The line's own literal must be the anchor read through TRIMS: the walk is in source order.
      if (m === null || new Function(`return ${m[2]}`)() !== one.old[field]) throw new Error(`${one.tool}: ${field} line not found`)
      lines[i] = `${m[1]}${literal(value)},${m[3]}`
      i += 1
    }
  }
  writeFileSync(trimsPath, lines.join('\n'))
  console.log('written; run trim-check.mjs to confirm every cut still applies')
}

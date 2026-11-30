// Checks lean-gate's trims against a description dump (tare/scripts/lean-gate/dump-descriptions.ps1): per tool, which cuts apply,
// which miss and the sizes before and after. With --fill, writes each applying cut's span fingerprint into
// tare/hooks/features/lean-gate/trims.ts where it is still '' (for a new cut). Why: a cut whose span changed is skipped at run time, so after
// a CLI update this shows what stopped applying. Node 24.22.1 or later (it imports the .ts files with type stripping).
// Usage: node tare/scripts/lean-gate/trim-check.mjs <dump.json> [--fill] [--show <tool>]
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { fingerprint } from '../../hooks/features/lean-gate/policy.ts'
import { TRIMS, applyCuts } from '../../hooks/features/lean-gate/trims.ts'

const [dumpPath, ...flags] = process.argv.slice(2)
if (dumpPath === undefined) throw new Error('usage: trim-check.mjs <dump.json> [--fill] [--show <tool>]')
const dump = JSON.parse(readFileSync(dumpPath, 'utf8'))
const show = flags.includes('--show') ? flags[flags.indexOf('--show') + 1] : null
const trimsPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'hooks', 'features', 'lean-gate', 'trims.ts')
let source = readFileSync(trimsPath, 'utf8')
let filled = 0

for (const [tool, cuts] of Object.entries(TRIMS)) {
  const text = dump[tool]?.description
  if (text === undefined) {
    console.log(`${tool}: not in the dump`)
    continue
  }
  // For --fill: each cut's span as the text stands when that cut runs.
  let running = text
  for (const cut of cuts) {
    const at = running.indexOf(cut.start)
    const stop = at < 0 ? -1 : running.indexOf(cut.end, at)
    if ((at < 0 || stop < 0) && cut.span === '' && flags.includes('--fill')) throw new Error(`${tool}: new cut not found, fix it before --fill: ${cut.start}`)
    if (at >= 0 && stop >= 0) {
      const span = fingerprint(running.slice(at, stop + cut.end.length))
      if (cut.span === '' && flags.includes('--fill')) {
        source = source.replace(/span: '',/, `span: '${span}',`)
        filled += 1
      }
      if (cut.span === '' || cut.span === span) running = running.slice(0, at) + cut.to + running.slice(stop + cut.end.length)
    }
  }
  const trimmed = applyCuts(text, cuts, fingerprint)
  const pct = Math.round((1 - trimmed.text.length / text.length) * 100)
  console.log(`${tool}: ${text.length} -> ${trimmed.text.length} chars (-${pct}%), ${trimmed.applied}/${cuts.length} cuts`)
  for (const miss of trimmed.missed) console.log(`  missed: ${miss}`)
  if (show === tool) console.log(`\n${trimmed.text}\n`)
}
if (filled > 0) {
  writeFileSync(trimsPath, source)
  console.log(`filled ${filled} span(s); run again to check`)
}

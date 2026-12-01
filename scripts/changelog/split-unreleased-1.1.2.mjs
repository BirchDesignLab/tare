// One-off, run once on 2026-12-01 for 1.1.2: CHANGELOG.md had the entries shipped as 1.0.1 to 1.1.1 under
// [Unreleased], and 1.1.0's radar entry above the title paragraph. This gives each its version's heading and puts
// the 1.1.2 section (a file passed as the first argument) on top. It refuses to run on a file that is not in the
// shape it was written for, so a second run changes nothing.
//
//   node scripts/changelog/split-unreleased-1.1.2.mjs <file holding the 1.1.2 section>
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const NL = String.fromCharCode(10)
const file = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'CHANGELOG.md')
const section = readFileSync(process.argv[2], 'utf8').split(String.fromCharCode(13)).join('').trimEnd()
const lines = readFileSync(file, 'utf8').split(String.fromCharCode(13)).join('').split(NL)

const at = (i, start) => {
  if (!lines[i].startsWith(start)) throw new Error(`line ${i + 1} does not start with "${start}": not the file this was written for`)
  return lines[i]
}
const rest = lines.findIndex((l) => l.startsWith('## [1.0.0]'))
if (rest !== 22) throw new Error('## [1.0.0] is not on line 23: not the file this was written for')

const radar = at(2, '- radar: only the session with a stake')
const intro = at(3, 'All notable changes')
const docs = at(9, '- Docs and code comments')
const ported = at(10, '- Removed the catalog')
const scripts = at(11, '- The analysis scripts')
const papercut = at(15, '- papercut:')
const prices = at(16, '- Prices:')
const monthly = at(17, '- usage-meter: the monthly report')
const lean = at(18, '- lean-gate:')
const recall = at(19, '- handoff:')
const warm = at(20, '- usage-meter: a Keep warm')

const head = [
  '# Changelog', '', intro, '',
  '## [Unreleased]', '',
  section, '',
  '## [1.1.1] 2026-11-30', '', '### Fixed', '', warm, '',
  '## [1.1.0] 2026-11-30', '', '### Changed', '', radar, '',
  '## [1.0.3] 2026-11-30', '', '### Fixed', '', lean, recall, '',
  '## [1.0.2] 2026-11-30', '', '### Changed', '', scripts, '', '### Fixed', '', prices, monthly, '',
  '## [1.0.1] 2026-11-30', '', '### Changed', '', docs, ported, '', '### Fixed', '', papercut, '',
]
writeFileSync(file, [...head, ...lines.slice(rest)].join(NL))
console.log(`CHANGELOG.md: ${head.length} lines above ## [1.0.0]`)

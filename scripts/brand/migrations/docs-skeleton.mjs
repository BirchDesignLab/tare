// One-off, applied once for the Balance docs redesign: puts every docs/features/*.md page into the page skeleton
// (plate, breadcrumb, bold one-liner, spec table, cast, the real sections, prev/next footer). Kept in the repo as
// insurance: if a page is lost or a new page needs the same frame, this shows exactly what was done. It skips a page
// that already has a breadcrumb, so a second run changes nothing.
//
// What it does not do: rewrite "What you see" (that was by hand, against the locked surface map), or decide which casts
// stay. A cast that shows the old surfaces (the 150k line, ` | ` joins, "Let it go", lean-gate's kept-out band at rest)
// is left off its page; DROP_CAST lists them. Re-recording the casts is a later step.
//
// Usage: node scripts/brand/migrations/docs-skeleton.mjs [--dry-run]
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PAGES } from '../lib/palette.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DIR = join(ROOT, 'docs', 'features')
const dry = process.argv.includes('--dry-run')

// per page: the option's name, the default, the commands
const SPEC = {
  'check-and-doctor': { option: 'none', def: 'on at every level, even with every feature off', cmd: '`/tare check` · `/tare doctor`' },
  'usage-meter': { option: '`usageMeter`', cmd: '`/meter`' },
  'lean-gate': { option: '`leanGate`', cmd: '`/lean`' },
  'tiering-guard': { option: '`tieringGuard`', cmd: '`/tiering`' },
  sessions: { option: '`sessions`', cmd: '`/sessions`' },
  radar: { option: '`radar`', cmd: '`/radar`' },
  turf: { option: '`turf`', def: 'on at flow and above; needs [sessions](sessions.md)', cmd: 'none' },
  fanout: { option: '`fanout`', cmd: 'none' },
  papercut: { option: '`papercut`', cmd: 'none' },
  checks: { option: '`checks`', def: 'inert until you set `checksEdit` or `checksDone`, whatever the level', cmd: 'none' },
  'shadow-undo': { option: '`shadowUndo`', cmd: '`/snapback`' },
  condense: { option: '`condense`', def: 'off until you set `condenseMode` to `on`, even at flow and above', cmd: 'none' },
  handoff: { option: '`handoff`', cmd: '`/handoff`, `/rule`' },
  'inbox-batcher': { option: '`inboxBatcher`', cmd: '`/inbox`' },
  board: { option: '`board`', cmd: '`/board`' },
  'fleet-skills': { option: '`fleetSkills`', cmd: 'none (skills: `tare:lean-manager` and four more)' },
  sdd: { option: '`sdd`', cmd: '`/sdd`' },
}

// Casts that show a surface the locked design changes: they come off the page until re-recorded.
const DROP_CAST = new Set(['usage-meter', 'lean-gate', 'tiering-guard', 'radar', 'handoff', 'inbox-batcher', 'check-and-doctor'])

const label = id => id.replace(/-/g, ' ')
const levelName = p => (p.level === 'every' ? 'every level' : p.level)

for (const [i, page] of PAGES.entries()) {
  const file = join(DIR, `${page.id}.md`)
  const src = readFileSync(file, 'utf8')
  if (src.includes('› [docs]')) {
    console.log(`skip ${page.id} (already in the skeleton)`)
    continue
  }
  let lines = src.split('\n')
  const prev = PAGES[i - 1]
  const next = PAGES[i + 1]
  const spec = SPEC[page.id]

  // drop the old plate, the H1, the Level line, a cast to drop, and the old footer
  const bold = lines.find(l => l.startsWith('**') && l.endsWith('**'))
  const plateAlt = /<picture>.*<img src="[^"]*" alt="([^"]*)"/.exec(src)?.[1]
  const cast = lines.find(l => /^<img src="assets\/[^"]+\/demo\.svg"/.test(l))
  lines = lines.filter(l => !l.startsWith('<picture>') && !l.startsWith('# ') && !l.startsWith('Level: ') && l !== cast && l !== bold)
  const cut = lines.findIndex(l => l === '---')
  const body = (cut === -1 ? lines : lines.slice(0, cut)).join('\n').replace(/^\s+/, '')
  if (!bold) throw new Error(`${page.id}: no bold one-liner`)

  // the plate's alt is short: the bold line under it says what the page is about (and the old banner alt, `plateAlt`,
  // was swapped for this by hand afterwards: "<page>, <level> level")
  const alt = plateAlt ?? `${page.id}, ${levelName(page)}${page.level === 'every' ? '' : ' level'}`
  const plate = `<picture><source media="(prefers-color-scheme: dark)" srcset="assets/${page.id}/banner-dark.svg"><img src="assets/${page.id}/banner-light.svg" alt="${alt.replace(/"/g, '&quot;')}"></picture>`
  const crumb = `[Tare](../../README.md) › [docs](../README.md) › ${levelName(page)} › ${page.id} · ${next ? `[next: ${label(next.id)} →](${next.id}.md)` : '[all docs](../README.md)'}`
  const def = spec.def ?? `on at ${page.level} and above`
  const opt = spec.option === 'none' ? 'none' : `${spec.option}: \`auto\` · \`on\` · \`off\``
  const table = ['| Level | Default | Option | Command |', '|---|---|---|---|', `| **${levelName(page)}** | ${def} | ${opt} | ${spec.cmd} |`].join('\n')
  const keepCast = cast && !DROP_CAST.has(page.id) ? `${cast}\n\n` : ''

  const sibs = PAGES.filter(p => p.level === page.level)
  const sibLinks = sibs.map(p => (p.id === page.id ? `<b>${p.id}</b>` : `<a href="${p.id}.md">${p.id}</a>`)).join(' · ')
  const a = p => `<a href="${p.id}.md">${label(p.id)}</a>`
  const footer =
    `<sub>${prev ? `← ${a(prev)}` : '← <a href="../README.md">all docs</a>'} &nbsp;·&nbsp; <b>${levelName(page)}</b>: ${sibLinks} &nbsp;·&nbsp; ${next ? `${a(next)} →` : '<a href="../README.md">all docs</a> →'}` +
    `<br>Part of <a href="../../README.md">Tare</a> · <a href="../README.md">all docs</a></sub>`

  const out = `${plate}\n\n${crumb}\n\n${bold}\n\n${table}\n\n${keepCast}${body.replace(/\s+$/, '')}\n\n---\n${footer}\n`
  if (dry) console.log(`would write ${page.id}`)
  else writeFileSync(file, out)
  console.log(`${dry ? 'dry ' : ''}${page.id}${cast ? (DROP_CAST.has(page.id) ? ' (cast left off)' : ' (cast kept)') : ''}`)
}

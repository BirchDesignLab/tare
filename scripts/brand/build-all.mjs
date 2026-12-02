// Regenerates every Tare brand asset, in light and dark files, from the one palette in lib/palette.mjs.
// Dependency-free; needs only node. Usage: node scripts/brand/build-all.mjs
//
// Writes:
//   assets/brand/{hero,levels,status-line,measured,looks}-{light,dark}.svg
//   docs/features/assets/<page>/{banner,icon}-{light,dark}.svg   for the 17 pages (01-16, and 00 for check-and-doctor)
// Leaves alone: docs/features/assets/<page>/demo.svg and assets/demo/*, which scripts/screenshots/ draws.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { banner, levels, measured, statusLine } from './lib/diagrams.mjs'
import { icon } from './lib/glyphs.mjs'
import { hero } from './lib/hero.mjs'
import { looks } from './lib/looks.mjs'
import { PAGES, PAL } from './lib/palette.mjs'
import { write } from './lib/svg.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..')
const written = []
const out = (rel, svg) => {
  write(join(ROOT, rel), svg)
  written.push(rel)
}

console.log('> node scripts/brand/check-contrast.mjs')
try {
  execFileSync(process.execPath, [join(HERE, 'check-contrast.mjs')], { stdio: 'inherit' })
} catch {
  console.error('stopped: the contrast check failed')
  process.exit(1)
}

for (const [mode, P] of Object.entries(PAL)) {
  out(`assets/brand/hero-${mode}.svg`, hero(P))
  out(`assets/brand/levels-${mode}.svg`, levels(P))
  out(`assets/brand/status-line-${mode}.svg`, statusLine(P))
  out(`assets/brand/measured-${mode}.svg`, measured(P))
  out(`assets/brand/looks-${mode}.svg`, looks(P))
  for (const page of PAGES) {
    out(`docs/features/assets/${page.id}/banner-${mode}.svg`, banner(P, page.id))
    out(`docs/features/assets/${page.id}/icon-${mode}.svg`, icon(page.id, P))
  }
}

// The files must be safe for GitHub's <img>: no script, no external reference, no live text, no foreignObject.
let bad = 0
for (const rel of written) {
  const text = readFileSync(join(ROOT, rel), 'utf8')
  const problems = []
  if (/<script|<foreignObject|<text[\s>]|<image|\bhref=|xlink:|@import/.test(text)) problems.push('script, text, image or reference')
  if (/https?:\/\//.test(text.replace('xmlns="http://www.w3.org/2000/svg"', ''))) problems.push('external URL')
  const kb = statSync(join(ROOT, rel)).size / 1024
  if (kb > 150) problems.push(`${kb.toFixed(0)} KB`)
  if (problems.length > 0) {
    bad++
    console.error(`BAD ${rel}: ${problems.join(', ')}`)
  }
}
console.log(`wrote ${written.length} files`)
if (bad > 0) process.exit(1)

// Report anything under the asset folders that this build did not write and the cast build does not own.
const owned = new Set(written)
const stray = []
const walk = dir => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else {
      const rel = relative(ROOT, p).replace(/\\/g, '/')
      if (!owned.has(rel) && !/\/demo\.svg$/.test(rel) && !rel.startsWith('assets/demo/')) stray.push(rel)
    }
  }
}
walk(join(ROOT, 'docs', 'features', 'assets'))
walk(join(ROOT, 'assets'))
if (stray.length > 0) console.log(`not written by this build (stale?):\n  ${stray.join('\n  ')}`)

console.log('> node scripts/brand/check-docs.mjs')
try {
  execFileSync(process.execPath, [join(HERE, 'check-docs.mjs')], { stdio: 'inherit' })
} catch {
  console.error('stopped: the docs check failed')
  process.exit(1)
}

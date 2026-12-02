// Checks the README and the docs against the asset kit: every image and link resolves, no page uses a <picture> or
// names a light file (the docs are dark only: every image is one dark file, shown whatever the reader's theme), an
// image with alt text keeps it, a cast it points at (assets/demo/*, docs/features/assets/<page>/demo.svg) exists
// (node scripts/screenshots/build-casts.mjs writes them), an <img> inside a table row sits on one line, every anchor
// that points at a heading finds one, no `*-light.svg` file exists anywhere under assets/ or docs/, and no SVG holds
// script or an external reference.
// Run by build-all.mjs; also: node scripts/brand/check-docs.mjs
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const pages = ['README.md', 'tare/README.md', 'docs/README.md', 'docs/desktop-check-steps.md', ...readdirSync(join(ROOT, 'docs', 'features')).filter(f => f.endsWith('.md')).map(f => `docs/features/${f}`)]
let problems = 0
const bad = (file, msg) => {
  problems++
  console.error(`BAD ${file}: ${msg}`)
}
const slug = h => h.toLowerCase().replace(/<[^>]+>/g, '').replace(/[`*_]/g, '').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')

for (const rel of pages) {
  const text = readFileSync(join(ROOT, rel), 'utf8')
  const dir = dirname(join(ROOT, rel))
  const exists = ref => existsSync(resolve(dir, ref.split('#')[0].split('?')[0]))

  // dark only: no <picture>, no light file
  if (/<picture|<source /.test(text)) bad(rel, 'a <picture> or <source>: the docs ship one dark image, as a plain <img>')
  for (const m of text.matchAll(/[\w./-]*-light\.svg|prefers-color-scheme/g)) bad(rel, `a light file or colour-scheme switch: ${m[0]}`)
  for (const line of text.split('\n')) if (line.startsWith('|') && /<img\b/.test(line) && !/<img\b[^>]*>/.test(line)) bad(rel, `a table-cell <img> is split across lines: ${line.slice(0, 60)}`)
  for (const m of text.matchAll(/<img\b[^>]*>/g)) if (!/\balt="[^"]+"/.test(m[0])) bad(rel, `image without alt: ${m[0].slice(0, 80)}`)

  // plain images
  const isCast = ref => /(^|\/)demo\.svg$|(^|\/)assets\/demo\//.test(ref)
  const gone = ref => `missing ${isCast(ref) ? 'cast' : 'image'} ${ref}${isCast(ref) ? ' (run node scripts/screenshots/build-casts.mjs)' : ''}`
  for (const m of text.matchAll(/<img [^>]*src="([^"]+)"/g)) if (!/^https?:/.test(m[1]) && !exists(m[1])) bad(rel, gone(m[1]))
  for (const m of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) if (!/^https?:/.test(m[1]) && !exists(m[1])) bad(rel, gone(m[1]))

  // links
  const heads = new Set([...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map(h => slug(h[1])))
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const href = m[1]
    if (/^(https?:|mailto:)/.test(href)) continue
    if (href.startsWith('#')) {
      if (!heads.has(href.slice(1))) bad(rel, `no heading for ${href}`)
      continue
    }
    if (!exists(href)) bad(rel, `broken link ${href}`)
    else if (href.includes('#')) {
      const target = resolve(dir, href.split('#')[0])
      if (target.endsWith('.md')) {
        const hs = new Set([...readFileSync(target, 'utf8').matchAll(/^#{1,6}\s+(.+)$/gm)].map(h => slug(h[1])))
        if (!hs.has(href.split('#')[1])) bad(rel, `no heading for ${href}`)
      }
    }
  }
  for (const m of text.matchAll(/<a href="([^"#]+)(?:#[^"]*)?"/g)) if (!/^https?:/.test(m[1]) && !exists(m[1])) bad(rel, `broken link ${m[1]}`)
}

// no light file may remain anywhere under assets/ or docs/, and no SVG there holds a script or an external reference
const walk = dir => readdirSync(dir).flatMap(n => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]))
for (const f of [...walk(join(ROOT, 'assets')), ...walk(join(ROOT, 'docs'))].filter(f => /\.svg$/i.test(f))) {
  if (/-light\.svg$/i.test(f)) bad(relative(ROOT, f), 'a light file: the docs are dark only')
  const t = readFileSync(f, 'utf8')
  // a cast (demo.svg, assets/demo) shows a terminal's text, which may name a URL; it must still hold no reference
  const cast = /demo\.svg$|[\\/]assets[\\/]demo[\\/]/.test(f)
  if (/<script|<foreignObject|\bhref=|xlink:|@import|url\(\s*['"]?https?:/.test(t) || (!cast && /https?:\/\//.test(t.replace('xmlns="http://www.w3.org/2000/svg"', '')))) bad(relative(ROOT, f), 'script, reference or external URL')
}

console.log(problems === 0 ? `docs check: ok (${pages.length} pages)` : `docs check: ${problems} problem(s)`)
if (problems > 0) process.exit(1)

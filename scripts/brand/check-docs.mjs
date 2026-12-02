// Checks the README and the docs against the asset kit: every image and link resolves, every <picture> offers both
// modes (a -dark file in the source, the -light file in the img), a <picture> inside a table row sits on one line,
// every anchor that points at a heading finds one, and no SVG holds script or an external reference.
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

  // pictures
  for (const m of text.matchAll(/<picture>([\s\S]*?)<\/picture>/g)) {
    const src = /<source media="\(prefers-color-scheme: dark\)" srcset="([^"]+)"/.exec(m[1])?.[1]
    const img = /<img [^>]*src="([^"]+)"/.exec(m[1])?.[1]
    if (!src || !img) {
      bad(rel, `a <picture> without a dark source and an img: ${m[0].slice(0, 80)}`)
      continue
    }
    if (!src.endsWith('-dark.svg') || !img.endsWith('-light.svg') || src.replace(/-dark\.svg$/, '') !== img.replace(/-light\.svg$/, '')) bad(rel, `picture files do not pair: ${src} / ${img}`)
    for (const f of [src, img]) if (!exists(f)) bad(rel, `missing image ${f}`)
    if (!/<img [^>]*alt="[^"]+"/.test(m[1])) bad(rel, `picture without alt: ${img}`)
  }
  for (const line of text.split('\n')) if (line.startsWith('|') && line.includes('<picture') && !line.includes('</picture>')) bad(rel, `a table-cell <picture> is split across lines: ${line.slice(0, 60)}`)

  // plain images
  for (const m of text.matchAll(/<img [^>]*src="([^"]+)"/g)) if (!/^https?:/.test(m[1]) && !exists(m[1])) bad(rel, `missing image ${m[1]}`)
  for (const m of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) if (!/^https?:/.test(m[1]) && !exists(m[1])) bad(rel, `missing image ${m[1]}`)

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

// the SVG files the pages point at: no script, no external reference
const walk = dir => readdirSync(dir).flatMap(n => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]))
for (const f of [...walk(join(ROOT, 'assets')), ...walk(join(ROOT, 'docs', 'features', 'assets'))].filter(f => f.endsWith('.svg'))) {
  const t = readFileSync(f, 'utf8')
  // a cast (demo.svg, assets/demo) shows a terminal's text, which may name a URL; it must still hold no reference
  const cast = /demo\.svg$|[\\/]assets[\\/]demo[\\/]/.test(f)
  if (/<script|<foreignObject|\bhref=|xlink:|@import|url\(\s*['"]?https?:/.test(t) || (!cast && /https?:\/\//.test(t.replace('xmlns="http://www.w3.org/2000/svg"', '')))) bad(relative(ROOT, f), 'script, reference or external URL')
}

console.log(problems === 0 ? `docs check: ok (${pages.length} pages)` : `docs check: ${problems} problem(s)`)
if (problems > 0) process.exit(1)

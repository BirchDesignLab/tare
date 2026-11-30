// Regenerates every demo asset from the casts in scripts/screenshots/casts/: the README hero, the Without / With
// pair, the levels cast, and each feature page's docs/features/assets/<feature>/demo.svg. Dependency-free:
// node scripts/screenshots/build-casts.mjs
// Checks on the way: every theme colour against its background (4.5:1), each file under 150 KB.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseCast, renderCast, renderStatic, THEMES, contrast } from './term-to-svg.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..')
const cast = name => parseCast(readFileSync(join(here, 'casts', `${name}.cast.txt`), 'utf8'))
const written = []
const write = (rel, svg) => {
  written.push([rel, svg])
  const out = join(root, rel)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, svg)
  const kb = Buffer.byteLength(svg) / 1024
  console.log(`${kb > 150 ? 'TOO BIG ' : ''}${rel}  ${kb.toFixed(1)} KB`)
  if (kb > 150) process.exitCode = 1
}

// ---------- contrast ----------
for (const [name, t] of Object.entries(THEMES)) {
  for (const k of ['plain', 'dim', 'bold', 'warn', 'accent', 'info', 'on', 'off', 'err', 'see', 'trim', 'unblock', 'fleet']) {
    for (const bg of [t.bg, t.bar]) {
      const c = contrast(t[k], bg)
      if (c < 4.5) {
        console.error(`contrast ${name}.${k} ${t[k]} on ${bg}: ${c.toFixed(2)} < 4.5`)
        process.exitCode = 1
      }
    }
  }
}

// ---------- Without / With ----------
// One session, one moment, two windows: the left as Claude Code ships, the right with Tare's band and its one status
// entry. Static on purpose: the difference is what you can see, not motion. Each side is 46 columns, so the text
// stays readable when the 1040-wide image is drawn at a README's 880.
const withoutWith = theme => {
  const W = 1040
  const gap = 16
  const w = (W - gap) / 2
  const side = (name, title, hi) => {
    const c = cast(name)
    return renderStatic(c.frames[0].rows, {
      theme, width: w, cols: Number(c.meta.cols), rows: Number(c.meta.rows), title, titleHi: hi, padX: 14, padY: 10, lineHeight: 1.4, titleSize: 14,
    })
  }
  const left = side('without', 'Without · Claude Code as it ships', false)
  const right = side('with', 'With Tare · the same session', true)
  const H = Number(/height="(\d+)"/.exec(left)[1])
  const nest = (svg, x) => svg.replace(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" /, `<svg x="${x}" y="0" `).replace(/ role="img" aria-label="[^"]*"/, '')
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Without Tare, Claude Code shows the answer and an empty prompt. With Tare, the same moment shows the routed subagent, a handover band with Hand off, and tare's one status entry: context and cost, the subagent mix, what is kept out of the prompt.">`,
    nest(left.trim(), 0),
    nest(right.trim(), w + gap),
    '</svg>',
    '',
  ].join('\n')
}

// ---------- jobs ----------
write('assets/demo/hero-cast.svg', renderCast(cast('hero')))
write('assets/demo/hero-cast-light.svg', renderCast(cast('hero'), { theme: 'light' }))
write('assets/demo/without-with.svg', withoutWith('dark'))
write('assets/demo/without-with-light.svg', withoutWith('light'))
write('assets/demo/levels-cast.svg', renderCast(cast('levels')))
write('assets/demo/levels-cast-light.svg', renderCast(cast('levels'), { theme: 'light' }))

// One demo per feature page, plus the page on /tare check and /tare doctor: docs/features/assets/<name>/demo.svg,
// drawn from casts/<name>.cast.txt.
const FEATURES = ['usage-meter', 'lean-gate', 'tiering-guard', 'radar', 'papercut', 'shadow-undo', 'handoff', 'inbox-batcher', 'fleet-skills', 'sdd', 'check-and-doctor']
for (const f of FEATURES) write(`docs/features/assets/${f}/demo.svg`, renderCast(cast(f)))

// ---------- preview ----------
// preview.html: every asset as GitHub draws it (an <img>), on GitHub's light and dark page colours. The images are
// inlined, so the page works wherever it is opened (a browser pane may serve a local file as a data: URL).
const page = readFileSync(join(here, 'preview.template.html'), 'utf8').replace(
  '<!--ASSETS-->',
  written
    .map(([rel, svg]) => `<h2>${rel}</h2>\n<img alt="${rel}" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">`)
    .join('\n'),
)
writeFileSync(join(here, 'preview.html'), page)
console.log('scripts/screenshots/preview.html (open it to check every asset by eye)')

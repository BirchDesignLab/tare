// Renders a terminal capture (text, as the desktop app's Terminal panel reads it back) as an SVG for a README.
// Why: the READMEs need pictures of the band, status entries and panes, and a capture rendered the same way
// each time keeps them in step with the code; a real screenshot of the desktop needs the user's own eyes.
// Input: a .txt capture, one screen line per line. A line may start with a colour tag the renderer strips:
//   {dim} {bold} {warn} {info} {on} {off} {accent}
// and a tag may also open a span mid-line: `text {on}green part{/} more`.
// Usage: node scripts/screenshots/term-to-svg.mjs <capture.txt> <out.svg> [--cols 120] [--title "..."]
import { readFileSync, writeFileSync } from 'node:fs'

const [input, output] = process.argv.slice(2)
if (input === undefined || output === undefined) throw new Error('usage: term-to-svg.mjs <capture.txt> <out.svg> [--cols N] [--title T]')
const flag = (name, fallback) => {
  const i = process.argv.indexOf(name)

  return i === -1 ? fallback : process.argv[i + 1]
}
const COLS = Number(flag('--cols', '120'))
const TITLE = flag('--title', '')

const CHAR_W = 8.4
const LINE_H = 18
const PAD = 16
const BAR = TITLE === '' ? 0 : 30
const STYLES = {
  plain: 'fill:#d4d4d4',
  dim: 'fill:#8a8a8a',
  bold: 'fill:#ffffff;font-weight:700',
  warn: 'fill:#e5c07b',
  info: 'fill:#7aa2f7',
  on: 'fill:#98c379',
  off: 'fill:#7f848e',
  accent: 'fill:#d19a66',
}

const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// A line's spans: a leading tag colours the whole line, `{tag}...{/}` a part of it.
const spans = line => {
  const lead = /^\{(\w+)\}/.exec(line)
  const base = lead !== null && lead[1] in STYLES ? lead[1] : 'plain'
  const rest = lead !== null && lead[1] in STYLES ? line.slice(lead[0].length) : line
  const out = []
  const re = /\{(\w+)\}(.*?)\{\/\}/g
  let at = 0
  for (let m = re.exec(rest); m !== null; m = re.exec(rest)) {
    if (m.index > at) out.push([base, rest.slice(at, m.index)])
    out.push([m[1] in STYLES ? m[1] : base, m[2]])
    at = m.index + m[0].length
  }
  if (at < rest.length) out.push([base, rest.slice(at)])

  return out
}

const lines = readFileSync(input, 'utf8').replace(/\r/g, '').replace(/\n+$/, '').split('\n')
const width = Math.round(COLS * CHAR_W + PAD * 2)
const height = BAR + lines.length * LINE_H + PAD * 2

const rows = lines.map((line, i) => {
  const y = BAR + PAD + (i + 1) * LINE_H - 5
  const tspans = spans(line)
    .map(([style, text]) => `<tspan style="${STYLES[style]}">${escape(text)}</tspan>`)
    .join('')

  // A line that fills the width (a frame, a rule) is held to the grid, so box glyphs of another width do not drift.
  const visible = [...spans(line).map(([, text]) => text).join('')].length
  const fit = visible >= COLS - 2 ? ` textLength="${(visible * CHAR_W).toFixed(1)}" lengthAdjust="spacingAndGlyphs"` : ''

  return `  <text x="${PAD}" y="${y}" xml:space="preserve"${fit}>${tspans}</text>`
})

const bar =
  TITLE === ''
    ? ''
    : [
        `  <rect width="${width}" height="${BAR}" rx="10" fill="#2d2d2d"/>`,
        `  <rect y="${BAR - 10}" width="${width}" height="10" fill="#2d2d2d"/>`,
        ...[0, 1, 2].map((n, k) => `  <circle cx="${18 + n * 18}" cy="15" r="5.5" fill="${['#ff5f57', '#febc2e', '#28c840'][k]}"/>`),
        `  <text x="${width / 2}" y="20" text-anchor="middle" style="fill:#9a9a9a;font-size:12px">${escape(TITLE)}</text>`,
      ].join('\n')

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Cascadia Mono, Consolas, Menlo, monospace" font-size="14">
  <rect width="${width}" height="${height}" rx="10" fill="#1e1e1e"/>
${bar}
${rows.join('\n')}
</svg>
`
writeFileSync(output, svg)
console.log(`wrote ${output} (${lines.length} lines, ${width}x${height})`)

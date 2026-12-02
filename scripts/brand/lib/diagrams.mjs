// The diagrams: the feature plate, the levels, the status line and the measured numbers.
// Rules every one keeps (see scripts/brand/README.md): no body text in an image (the facts are repeated in Markdown),
// every word outlined to paths and at least 16 px at 960 wide, red means one thing (the 300k line, or a cache about to
// go cold), and the file is dark only.
import { glyph } from './glyphs.mjs'
import { BREAKS, BY_ID, LAST, levelAt, nn } from './palette.mjs'
import { f1, plate, still, SV, uniq } from './svg.mjs'
import { textPaths, textWidth } from './outline.mjs'

const tx = (str, o) => textPaths(str, o)

/* ---------- the feature plate: one template for all 18 pages ---------- */
export const banner = (P, id) => {
  const f = BY_ID[id]
  const u = uniq('b')
  const W = 960
  const H = 180
  const X = i => 186 + i * (736 / LAST)
  const ry = 134
  let s = plate(P, W, H, u)
  s += `<g transform="translate(34 30) scale(2.45)">${glyph(id, P)}</g>`
  s += tx(id, { font: 'serifItalic', size: 46, x: 186, y: 70, fill: P.text })
  const lv = f.level === 'every' ? 'EVERY LEVEL' : f.level.toUpperCase()
  s += tx(`${lv} · NO. ${nn(f.no)}`, { font: 'mono', size: 16, x: 922, y: 44, anchor: 'end', tracking: 2, fill: P.mut })
  s += `<line x1="186" x2="922" y1="86" y2="86" stroke="${P.ink}" stroke-width=".8"/>`
  s += `<line x1="${X(0)}" x2="${X(LAST)}" y1="${ry}" y2="${ry}" stroke="${P.ink}" stroke-width="1"/>`
  for (const [name, [a, b]] of Object.entries(BREAKS)) {
    const own = f.level === name || f.level === 'every'
    s += `<rect x="${f1(X(a) + 2)}" y="${ry + 7}" width="${f1(X(b) - X(a) - 4)}" height="3" fill="${own ? P.ink : P.fine}" opacity="${own ? 1 : 0.45}"/>`
    s += tx(name.toUpperCase(), { font: 'mono', size: 16, x: (X(a) + X(b)) / 2, y: ry + 28, anchor: 'middle', tracking: 2, fill: own ? P.text : P.mut })
  }
  for (let i = 0; i <= LAST; i++) {
    const cur = i === f.no
    const lvOf = levelAt(i)
    const own = lvOf === f.level
    s += `<line x1="${f1(X(i))}" x2="${f1(X(i))}" y1="${ry}" y2="${ry - (cur ? 14 : own ? 9 : 6)}" stroke="${cur ? P.acc : own ? P.ink : P.fine}" stroke-width="${cur ? 2 : own ? 1.1 : 0.8}"/>`
  }
  // the needle slides to this page's place once; reduced motion shows it already there
  const nx = X(f.no)
  const css = `.${u}n{animation:${u}n 2.4s cubic-bezier(.3,0,.3,1) .3s 1 both}@keyframes ${u}n{0%{transform:translateX(${f1(X(0))}px)}60%{transform:translateX(${f1(nx + 8)}px)}80%{transform:translateX(${f1(nx - 3)}px)}100%{transform:translateX(${f1(nx)}px)}}${still(u)}`
  s = `<style>${css}</style>${s}`
  s += `<g class="${u}n" style="transform:translateX(${f1(nx)}px)"><path d="M-5.5 ${ry - 26}h11l-5.5 10z" fill="${P.acc}"/>${tx(nn(f.no), { font: 'monoMedium', size: 16, x: 0, y: ry - 31, anchor: 'middle', fill: P.acc })}</g>`

  return SV(W, H, s, `${id}: ${f.line} Catalogue number ${nn(f.no)}, ${f.level === 'every' ? 'every level' : `${f.level} level`}.`)
}

/* ---------- the levels: nested dimension lines on the catalogue scale ---------- */
export const levels = P => {
  const u = uniq('v')
  const W = 960
  const H = 300
  const X = i => 262 + i * (658 / LAST)
  const ry = 112
  let s = plate(P, W, H, u, false)
  s += tx('Each level holds', { font: 'serifItalic', size: 24, x: 40, y: 62, fill: P.text })
  s += tx('the one before.', { font: 'serifItalic', size: 24, x: 40, y: 92, fill: P.text })
  const stops = [0, ...Object.values(BREAKS).map(([, b]) => b)]
  s += `<line x1="${f1(X(0))}" x2="${f1(X(LAST))}" y1="${ry}" y2="${ry}" stroke="${P.ink}" stroke-width="1.2"/>`
  for (let i = 0; i <= LAST; i++) {
    const brk = stops.includes(i)
    s += `<line x1="${f1(X(i))}" x2="${f1(X(i))}" y1="${ry}" y2="${ry - (brk ? 16 : 9)}" stroke="${P.ink}" stroke-width="${brk ? 1.5 : 0.9}"/>`
  }
  for (const i of stops.slice(1)) s += tx(nn(i), { font: 'mono', size: 16, x: X(i), y: ry - 24, anchor: 'middle', fill: P.mut })
  s += tx('00', { font: 'mono', size: 16, x: X(0), y: ry - 24, anchor: 'middle', fill: P.acc })
  s += `<path d="M${f1(X(BREAKS.core[1]))} ${ry + 20}l-5 9h10z" fill="${P.acc}"/>` + tx('default', { font: 'mono', size: 16, x: X(BREAKS.core[1]) + 10, y: ry + 32, fill: P.acc })
  const rows = Object.entries(BREAKS).map(([name, [prev, n]], k) => [name, n, prev, 176 + k * 50])
  for (const [name, n, prev, y] of rows) {
    s += tx(name, { font: 'serifItalic', size: 28, x: 40, y: y + 2, fill: P.text })
    s += `<line x1="${f1(X(n))}" x2="${f1(X(n))}" y1="${ry + 6}" y2="${y - 2}" stroke="${P.fine}" stroke-dasharray="2 3"/>`
    s += `<line x1="${f1(X(0))}" x2="${f1(X(prev))}" y1="${y - 8}" y2="${y - 8}" stroke="${P.ink}" stroke-width="1"/>`
    s += `<line x1="${f1(X(prev))}" x2="${f1(X(n))}" y1="${y - 8}" y2="${y - 8}" stroke="${P.acc}" stroke-width="3.2"/>`
    for (const i of [0, n]) s += `<line x1="${f1(X(i) - 4)}" x2="${f1(X(i) + 4)}" y1="${y - 4}" y2="${y - 12}" stroke="${P.ink}" stroke-width="1.3"/>`
    s += tx(prev ? `+${n - prev} → ${n}` : `${n} features`, { font: 'monoMedium', size: 16, x: X(n) - 8, y: y - 18, anchor: 'end', fill: P.text })
  }

  const [c, fl] = [BREAKS.core[1], BREAKS.flow[1]]

  return SV(W, H, s, `Three levels drawn as nested dimension lines on a ${LAST}-feature scale: core spans ${c} features, flow spans ${fl}, fleet spans all ${LAST}. Each level holds the one before.`)
}

/* ---------- Read the status line: numbered parts of the real string ---------- */
export const STATUS_LINE = '214k ctx · $0.11/call · session $3.80 · Dec $41.20 · 5h 38%→15:40 · cache 52m'
export const statusLine = P => {
  const u = uniq('a')
  const W = 960
  const H = 196
  const size = 18
  const sepW = textWidth(' · ', { font: 'mono', size })
  const parts = [['214k ctx', P.text], ['$0.11/call', P.text], ['session $3.80', P.acc], ['Dec $41.20', P.text], ['5h 38%→15:40', P.text], ['cache 52m', P.text]]
  if (parts.map(p => p[0]).join(' · ') !== STATUS_LINE) throw new Error('status line drifted from the string in README')
  const widths = parts.map(p => textWidth(p[0], { font: 'mono', size }))
  const total = widths.reduce((a, b) => a + b, 0) + sepW * (parts.length - 1)
  let x = (W - total) / 2
  const y = 106
  let s = plate(P, W, H, u, false)
  parts.forEach(([t, c], i) => {
    const w = widths[i]
    const mx = x + w / 2
    const up = i % 2 === 0
    const cy = up ? 48 : 160
    s += tx(t, { font: i === 0 ? 'monoMedium' : 'mono', size, x, y, fill: c })
    s += `<line x1="${f1(mx)}" x2="${f1(mx)}" y1="${up ? y - 24 : y + 10}" y2="${up ? cy + 14 : cy - 14}" stroke="${P.fine}"/><line x1="${f1(mx - 5)}" x2="${f1(mx + 5)}" y1="${up ? y - 24 : y + 10}" y2="${up ? y - 24 : y + 10}" stroke="${P.ink}"/>`
    s += `<circle cx="${f1(mx)}" cy="${cy}" r="14" fill="${P.bg}" stroke="${P.acc}" stroke-width="1.4"/>` + tx(String(i + 1), { font: 'serifItalic', size: 18, x: mx, y: cy + 6, anchor: 'middle', fill: P.acc })
    x += w
    if (i < parts.length - 1) {
      s += tx(' · ', { font: 'mono', size, x, y, fill: P.mut })
      x += sepW
    }
  })

  return SV(W, H, s, "Tare's status entry with six numbered parts: context, cost per call, session, month, 5-hour limit with its fill time, and the minutes the cache has left.")
}

/* ---------- Measured: the weighing slip (the README's own numbers, nothing new) ---------- */
export const measured = P => {
  const u = uniq('m')
  const W = 960
  const H = 290
  let s = plate(P, W, H, u, false)
  s += tx('FIRST REQUEST · INPUT TOKENS', { font: 'mono', size: 16, x: 40, y: 52, tracking: 1.5, fill: P.mut })
  const X = v => 40 + (v / 60) * 880
  const y = 138
  s += `<line x1="${X(0)}" x2="${X(60)}" y1="${y}" y2="${y}" stroke="${P.ink}"/>`
  for (let v = 0; v <= 60; v++) {
    const M = v % 10 === 0
    s += `<line x1="${f1(X(v))}" x2="${f1(X(v))}" y1="${y}" y2="${y - (M ? 10 : v % 5 === 0 ? 6 : 3)}" stroke="${P.ink}" stroke-width="${M ? 1.2 : 0.6}"/>`
    if (M) s += tx(v ? `${v}k` : '0', { font: 'mono', size: 16, x: X(v), y: y + 22, anchor: 'middle', fill: P.mut })
  }
  for (const [v, label, c, ly] of [[53.0, 'no gate', P.mut, 66], [38.9, 'lean-gate', P.ink, 96], [27.1, 'Artifact deferred too', P.acc, 66]]) {
    s += `<path d="M${f1(X(v))} ${y - 3}l-5.5-11h11z" fill="${c}"/><line x1="${f1(X(v))}" x2="${f1(X(v))}" y1="${y - 14}" y2="${ly + 8}" stroke="${c}"/>`
    s += tx(`${v.toFixed(1)}k`, { font: 'monoMedium', size: 18, x: X(v) - 6, y: ly, anchor: 'end', fill: c === P.mut ? P.text : c })
    s += tx(label, { font: 'mono', size: 16, x: X(v) + 6, y: ly, fill: c === P.mut ? P.mut : c })
  }
  s += tx('HANDOFF AT 300K CONTEXT · CACHE WRITTEN', { font: 'mono', size: 16, x: 40, y: 196, tracking: 1.5, fill: P.mut })
  const B = v => (v / 300) * 480
  s += tx('cold resume', { font: 'mono', size: 16, x: 40, y: 232, fill: P.text }) + `<rect x="270" y="218" width="${f1(B(246))}" height="16" fill="${P.fine}" opacity=".55"/>` + tx('wrote 246k', { font: 'mono', size: 16, x: 270 + B(246) + 12, y: 232, fill: P.mut })
  s += tx('cache-written', { font: 'mono', size: 16, x: 40, y: 266, fill: P.text }) + `<rect x="270" y="252" width="${f1(B(13))}" height="16" fill="${P.acc}"/>` + tx('wrote 13k · read 289k from the cache', { font: 'mono', size: 16, x: 270 + B(13) + 12, y: 266, fill: P.acc })

  return SV(W, H, s, 'Measured: a first request of 53.0k input tokens with no gate, 38.9k with lean-gate, 27.1k with the Artifact tool deferred too; at 300k context a cold resume wrote 246k of cache, the cache-written handoff wrote 13k.')
}

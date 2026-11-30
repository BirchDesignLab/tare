// Renders terminal text as an SVG for a README: a static capture, or a cast of frames as one animated SVG.
// Why: the READMEs need pictures of the band, status entries and panes, and text rendered the same way each time
// keeps them in step with the code; a real screenshot of the desktop needs the user's own eyes.
//
// Static input: a .txt capture, one screen line per line. A line may start with a colour tag the renderer strips:
//   {dim} {bold} {warn} {info} {on} {off} {accent} {err} {see} {trim} {unblock} {fleet}
// and a tag may also open a span mid-line: `text {on}green part{/} more`. `{btn}Hand off{/}` draws a button chip,
// `{key}Hide{/}` a quiet one.
// Cast input (.cast.txt, or --frames): settings, then frames separated by `--- 900ms` lines; see README.md here.
//
// Usage: node scripts/screenshots/term-to-svg.mjs <in> <out.svg> [--frames] [--theme dark|light] [--cols N]
//          [--rows N] [--title T] [--width 1040] [--once] [--hold ms] [--no-chrome]
// As a module: parseCast, renderCast, renderStatic, THEMES, contrast.
import { readFileSync, writeFileSync } from 'node:fs'

// ---------- palette ----------
// Every text colour clears 4.5:1 on its background (build-casts.mjs checks it).
export const THEMES = {
  dark: {
    bg: '#0E1116', ink: '#E6E6E1', bar: '#151A21', border: '#2C333D', dots: '#3B434E', panel: '#151A21',
    plain: '#E6E6E1', dim: '#9198A1', bold: '#FFFFFF', warn: '#E8A33D', accent: '#E8A33D', info: '#60A5FA',
    on: '#2DD4BF', off: '#9198A1', err: '#F87171', see: '#2DD4BF', trim: '#FB923C', unblock: '#A78BFA', fleet: '#60A5FA',
    cursor: '#E6E6E1',
  },
  light: {
    bg: '#FAFAF7', ink: '#0E1116', bar: '#F4F4EF', border: '#D5D5CD', dots: '#C7C7BF', panel: '#F0F0EA',
    plain: '#0E1116', dim: '#5B6068', bold: '#000000', warn: '#B45309', accent: '#B45309', info: '#1D4ED8',
    on: '#0F766E', off: '#5B6068', err: '#B91C1C', see: '#0F766E', trim: '#C2410C', unblock: '#6D28D9', fleet: '#1D4ED8',
    cursor: '#0E1116',
  },
}
const TEXT_TAGS = ['plain', 'dim', 'bold', 'warn', 'info', 'on', 'off', 'accent', 'err', 'see', 'trim', 'unblock', 'fleet']
const CHIP_TAGS = ['btn', 'key']
const isTag = t => TEXT_TAGS.includes(t) || CHIP_TAGS.includes(t)

const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"

// WCAG contrast ratio of two #rrggbb colours.
export const contrast = (a, b) => {
  const lum = hex => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  }
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// ⚠ and friends draw as text, never as emoji.
const textStyle = text => text.replace(/([\u26A0\u23F8\u2714\u2716])(?!\uFE0E)/g, '$1\uFE0E')
const width = text => [...text.replace(/\uFE0E/g, '')].length

// ---------- one line ----------
// A line's spans: a leading tag colours the whole line, `{tag}...{/}` a part of it. `{type}` (lead or mid-line, no
// closing tag) marks where a typed reveal starts. Returns { spans: [[tag, text]], typeAt: column | null }.
// A leading colour tag colours the whole line, unless its `{/}` comes before any other tag: then it opens a span.
const leadTag = line => {
  const m = /^\{(\w+)\}/.exec(line)
  if (m === null || !TEXT_TAGS.includes(m[1])) return null
  const rest = line.slice(m[0].length)
  const close = rest.indexOf('{/}')
  const open = rest.search(/\{\w+\}/)
  return close !== -1 && (open === -1 || close < open) ? null : m
}

export const parseLine = raw => {
  const SENT = '\u0000'
  let line = raw.replace('{type}', SENT)
  const lead = leadTag(line)
  const base = lead !== null ? lead[1] : 'plain'
  if (lead !== null) line = line.slice(lead[0].length)
  const spans = []
  const re = /\{(\w+)\}(.*?)\{\/\}/g
  let at = 0
  for (let m = re.exec(line); m !== null; m = re.exec(line)) {
    if (m.index > at) spans.push([base, line.slice(at, m.index)])
    spans.push([isTag(m[1]) ? m[1] : base, m[2]])
    at = m.index + m[0].length
  }
  if (at < line.length) spans.push([base, line.slice(at)])
  let typeAt = null
  let col = 0
  for (const s of spans) {
    const i = s[1].indexOf(SENT)
    if (i !== -1) {
      typeAt = col + width(s[1].slice(0, i))
      s[1] = s[1].replace(SENT, '')
    }
    col += width(s[1])
  }
  return { spans: spans.filter(s => s[1] !== ''), typeAt }
}

const lineKey = raw => raw.replace('{type}', '')
const visible = raw => parseLine(raw).spans.reduce((n, s) => n + width(s[1]), 0)

// Layout macros, expanded to plain tagged text at a given width:
//   {rule}            a dim rule across the screen
//   {pane-top} / {pane-bottom}   a pane's frame (the top with its ✕)
//   {pane}text        a pane row: text between the frame's sides (text may start with its own colour tag)
//   left{right}rest   rest pushed to the right edge (a band's buttons)
export const expand = (raw, cols) => {
  if (raw === '{rule}') return `{dim}${'─'.repeat(cols)}`
  if (raw === '{pane-top}') return `{dim}╭${'─'.repeat(cols - 4)}✕─╮`
  if (raw === '{pane-bottom}') return `{dim}╰${'─'.repeat(cols - 2)}╯`
  let line = raw
  if (line.startsWith('{pane}')) {
    const inner = line.slice(6)
    const lead = leadTag(inner)
    const base = lead !== null ? lead[0] : ''
    const rest = base === '' ? inner : inner.slice(base.length)
    const body = expand(base + rest, cols - 4)
    const pad = Math.max(0, cols - 4 - visible(body))
    return `${base}{dim}│{/} ${body.slice(base.length)}${' '.repeat(pad)} {dim}│{/}`
  }
  const i = line.indexOf('{right}')
  if (i !== -1) {
    const left = line.slice(0, i)
    const right = line.slice(i + 7)
    const lead = leadTag(left)
    const base = lead !== null ? lead[0] : ''
    const pad = Math.max(1, cols - 1 - visible(left) - visible(base + right)) // one column spare for a chip's edge
    line = left + ' '.repeat(pad) + right
  }
  return line
}

// ---------- cast file ----------
// Settings (`key: value`) before the first `---`; then frames. `--- 900ms` starts a frame shown for 900 ms
// (`1.2s` works too); flags after the time: `fade` (lines new in this frame fade in), `patch` (start from the
// previous frame; body lines are `N| text`, N the 1-based row).
export const parseCast = text => {
  const lines = text.replace(/\r/g, '').split('\n')
  const meta = {}
  const frames = []
  let cur = null
  for (const line of lines) {
    const head = /^---\s+(\d+(?:\.\d+)?)(ms|s)\b(.*)$/.exec(line)
    if (head !== null) {
      const ms = Math.round(Number(head[1]) * (head[2] === 's' ? 1000 : 1))
      const flags = head[3].trim().split(/\s+/).filter(Boolean)
      const prev = frames.at(-1)
      if (prev && !prev.patch) while (prev.rows.length > 0 && prev.rows.at(-1).trim() === '') prev.rows.pop()
      cur = { ms, fade: flags.includes('fade'), patch: flags.includes('patch'), rows: flags.includes('patch') && prev ? [...prev.rows] : [] }
      frames.push(cur)
      continue
    }
    if (cur === null) {
      const m = /^(\w+):\s*(.*)$/.exec(line)
      if (m !== null) meta[m[1]] = m[2].trim()
      continue
    }
    if (cur.patch) {
      const p = /^(\d+)\|(.*)$/.exec(line)
      if (p === null) continue
      const r = Number(p[1]) - 1
      while (cur.rows.length <= r) cur.rows.push('')
      cur.rows[r] = p[2].startsWith(' ') ? p[2].slice(1) : p[2] // one space after the bar is the separator
    } else cur.rows.push(line)
  }
  // Trailing blank lines of a full frame are not rows.
  for (const f of frames) if (!f.patch) while (f.rows.length > 0 && f.rows.at(-1).trim() === '') f.rows.pop()
  if (frames.length === 0) throw new Error('cast has no frames (a frame starts with a line like `--- 900ms`)')
  return { meta, frames }
}

// ---------- layout ----------
const layout = o => {
  const W = o.width ?? 1040
  const padX = o.padX ?? 22
  const padY = o.padY ?? 14
  const cw = (W - padX * 2) / o.cols
  const fontSize = Math.round((cw / 0.6) * 10) / 10
  const lineH = Math.round(fontSize * (o.lineHeight ?? 1.45))
  const bar = o.chrome === false ? 0 : 34
  const H = bar + padY * 2 + o.rows * lineH
  return { W, H, padX, padY, cw, fontSize, lineH, bar }
}

const n1 = v => (Math.round(v * 10) / 10).toString()

// One row's drawing: chips, then the text held to the grid.
const drawLine = (raw, row, L) => {
  const { spans, typeAt } = parseLine(raw)
  const top = L.bar + L.padY + row * L.lineH
  const y = top + Math.round(L.lineH * 0.72)
  const parts = []
  let col = 0
  const tspans = []
  for (const [tag, text] of spans) {
    const w = width(text)
    if (CHIP_TAGS.includes(tag)) {
      const lead = text.length - text.trimStart().length
      const len = width(text.trim())
      parts.push(
        `<rect class="${tag === 'btn' ? 'cb' : 'ck'}" x="${n1(L.padX + (col + lead) * L.cw - 5)}" y="${n1(top + 2)}" width="${n1(len * L.cw + 10)}" height="${L.lineH - 4}" rx="4"/>`,
      )
    }
    tspans.push(`<tspan class="${tag}">${escape(textStyle(text))}</tspan>`)
    col += w
  }
  if (col > 0) {
    parts.push(
      `<text x="${L.padX}" y="${y}" textLength="${n1(col * L.cw)}" lengthAdjust="spacing" xml:space="preserve">${tspans.join('')}</text>`,
    )
  }
  return { body: parts.join(''), cols: col, typeAt, top }
}

const css = (theme, L, extra, titleSize = 12.5) => {
  const t = THEMES[theme]
  const fills = [...TEXT_TAGS.map(k => `.${k}{fill:${t[k]}}`), `.btn{fill:${t.accent};font-weight:700}`, `.key{fill:${t.dim}}`]
  return [
    `text{font-family:${MONO};font-size:${L.fontSize}px}`,
    '.bold{font-weight:700}',
    ...fills,
    `.cb{fill:none;stroke:${t.accent};stroke-width:1.2}`,
    `.ck{fill:none;stroke:${t.border};stroke-width:1.2}`,
    `.tt{font-family:${SANS};font-size:${titleSize}px;fill:${t.dim}}`,
    `.tt.hi{fill:${t.accent};font-weight:700}`,
    ...extra,
  ].join('\n')
}

const chromeSvg = (theme, L, title, hi = false) => {
  const t = THEMES[theme]
  const out = [`<rect x="0.5" y="0.5" width="${L.W - 1}" height="${L.H - 1}" rx="12" fill="${t.bg}" stroke="${t.border}"/>`]
  if (L.bar > 0) {
    out.push(
      `<path d="M0.5 ${L.bar}V12.5A12 12 0 0 1 12.5 0.5H${L.W - 12.5}A12 12 0 0 1 ${L.W - 0.5} 12.5V${L.bar}Z" fill="${t.bar}"/>`,
      `<path d="M0.5 ${L.bar}.5H${L.W - 0.5}" stroke="${t.border}"/>`,
      ...[0, 1, 2].map(i => `<circle cx="${20 + i * 17}" cy="${L.bar / 2}" r="5" fill="${t.dots}"/>`),
    )
    if (title) out.push(`<text class="tt${hi ? ' hi' : ''}" x="${L.W / 2}" y="${L.bar / 2 + 4.5}" text-anchor="middle">${escape(title)}</text>`)
  }
  return out.join('\n')
}

const svgOpen = (L, label) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${L.W}" height="${L.H}" viewBox="0 0 ${L.W} ${L.H}" role="img" aria-label="${escape(label)}">`

// ---------- static ----------
export const renderStatic = (rows, o = {}) => {
  const theme = o.theme ?? 'dark'
  const cols = Number(o.cols ?? Math.max(20, ...rows.map(visible)))
  const L = layout({ ...o, cols, rows: o.rows ?? rows.length })
  const body = rows.map((r, i) => drawLine(expand(r, cols), i, L).body).filter(Boolean)
  return [
    svgOpen(L, o.label ?? o.title ?? 'terminal'),
    `<style>\n${css(theme, L, [], o.titleSize)}\n</style>`,
    chromeSvg(theme, L, o.title, o.titleHi),
    ...body,
    '</svg>',
    '',
  ].join('\n')
}

// ---------- frames ----------
// Each row's runs of identical lines across consecutive frames become one element, shown from its first frame's
// start to its last frame's end. The last frame holds `hold` ms, then the cycle starts again behind a short fade
// (or, with once, it plays once and stays). Reduced motion: no animation, the base styles show the last frame.
export const renderCast = (cast, o = {}) => {
  const { meta } = cast
  const cols0 = Number(o.cols ?? meta.cols ?? 108)
  const frames = cast.frames.map(f => ({ ...f, rows: f.rows.map(r => expand(r, cols0)) }))
  const theme = o.theme ?? meta.theme ?? 'dark'
  const cols = Number(o.cols ?? meta.cols ?? 108)
  const rowCount = Number(o.rows ?? meta.rows ?? Math.max(...frames.map(f => f.rows.length)))
  const title = o.title ?? meta.title ?? ''
  const hold = Number(o.hold ?? meta.hold ?? 4000)
  const once = o.once ?? meta.loop === 'once'
  const typeMs = Number(meta.typeMs ?? 24)
  const L = layout({ width: o.width ?? (meta.width ? Number(meta.width) : undefined), cols, rows: rowCount, chrome: o.chrome ?? meta.chrome !== 'none' })

  frames.forEach((f, i) => {
    if (f.rows.length > rowCount) throw new Error(`frame ${i + 1} has ${f.rows.length} rows; the cast says rows: ${rowCount}`)
    f.rows.forEach((r, k) => {
      if (visible(r) > cols) console.warn(`warning: frame ${i + 1} row ${k + 1} is ${visible(r)} columns wide (cols ${cols})`)
    })
  })
  if (frames.length === 1) return renderStatic(frames[0].rows, { theme, cols, rows: rowCount, title, label: meta.label ?? title, width: L.W, chrome: L.bar > 0 })

  const starts = []
  let t = 0
  for (const f of frames) {
    starts.push(t)
    t += f.ms
  }
  const fadeOut = once ? 0 : 600
  const fadeIn = once ? 0 : 300
  const T = t + hold + fadeOut
  const pct = ms => `${Math.max(0, Math.min(100, (ms / T) * 100)).toFixed(3)}%`
  const EPS = T * 0.00002

  const keyframes = new Map()
  const kf = body => {
    if (!keyframes.has(body)) keyframes.set(body, `k${keyframes.size}`)
    return keyframes.get(body)
  }

  const elements = []
  for (let r = 0; r < rowCount; r++) {
    let i = 0
    while (i < frames.length) {
      const raw = frames[i].rows[r] ?? ''
      let j = i
      while (j + 1 < frames.length && lineKey(frames[j + 1].rows[r] ?? '') === lineKey(raw)) j++
      if (raw.trim() !== '') elements.push({ r, raw, from: i, to: j })
      i = j + 1
    }
  }

  const out = []
  for (const e of elements) {
    const s = starts[e.from]
    const end = e.to === frames.length - 1 ? T : starts[e.to + 1]
    const fade = frames[e.from].fade && s > 0 ? Math.min(420, frames[e.from].ms * 0.5) : 0
    const d = drawLine(e.raw, e.r, L)
    const last = end === T
    let cls = last ? 'a' : 'a h'
    if (!(s === 0 && last)) {
      const stops = []
      if (s === 0) stops.push('0%{opacity:1}')
      else if (fade > 0) stops.push(`0%,${pct(s)}{opacity:0}`, `${pct(s + fade)}{opacity:1}`)
      else stops.push(`0%,${pct(s - EPS)}{opacity:0}`, `${pct(s)}{opacity:1}`)
      if (last) stops.push('100%{opacity:1}')
      else stops.push(`${pct(end - EPS)}{opacity:1}`, `${pct(end)},100%{opacity:0}`)
      cls += ` ${kf(stops.join(''))}`
    } else cls = ''
    let cover = ''
    if (d.typeAt !== null && d.cols > d.typeAt) {
      const n = d.cols - d.typeAt
      const dur = Math.min(n * typeMs, frames[e.from].ms * 0.85)
      const dx = n * L.cw
      const x0 = L.padX + d.typeAt * L.cw
      const k = kf(
        `0%,${pct(s + 120)}{transform:translateX(0);animation-timing-function:steps(${n},end)}${pct(s + 120 + dur)},100%{transform:translateX(${n1(dx)}px)}`,
      )
      cover =
        `<g class="a cv ${k}"><rect x="${n1(x0)}" y="${n1(d.top)}" width="${n1(dx + L.cw * 2)}" height="${L.lineH}" fill="${THEMES[theme].bg}"/>` +
        `<rect x="${n1(x0 + 1)}" y="${n1(d.top + 3)}" width="${n1(L.cw * 0.9)}" height="${L.lineH - 6}" fill="${THEMES[theme].cursor}" opacity="0.75"/></g>`
    }
    out.push(cls === '' ? `<g>${d.body}${cover}</g>` : `<g class="${cls}">${d.body}${cover}</g>`)
  }

  const wrapK = once ? '' : kf(`0%{opacity:0}${pct(fadeIn)},${pct(T - fadeOut)}{opacity:1}100%{opacity:0}`)
  const extra = [
    `.a{animation-duration:${(T / 1000).toFixed(2)}s;animation-iteration-count:${once ? 1 : 'infinite'};animation-fill-mode:both;animation-timing-function:linear}`,
    '.h{opacity:0}',
    ...[...keyframes].map(([body, name]) => `@keyframes ${name}{${body}}.${name}{animation-name:${name}}`),
    '@media (prefers-reduced-motion:reduce){.a{animation:none!important}.cv{display:none}}',
  ]
  return [
    svgOpen(L, meta.label ?? title ?? 'terminal'),
    `<style>\n${css(theme, L, extra)}\n</style>`,
    chromeSvg(theme, L, title),
    once ? '<g>' : `<g class="a ${wrapK}">`,
    ...out,
    '</g>',
    '</svg>',
    '',
  ].join('\n')
}

// ---------- CLI ----------
if (process.argv[1] !== undefined && /term-to-svg\.mjs$/.test(process.argv[1])) {
  const args = process.argv.slice(2)
  const [input, output] = args.filter((a, i) => !a.startsWith('--') && (i === 0 || !['--cols', '--rows', '--title', '--theme', '--width', '--hold'].includes(args[i - 1])))
  if (input === undefined || output === undefined) {
    throw new Error('usage: term-to-svg.mjs <in> <out.svg> [--frames] [--theme dark|light] [--cols N] [--rows N] [--title T] [--width W] [--once] [--hold ms] [--no-chrome]')
  }
  const flag = (name, fallback) => {
    const i = args.indexOf(name)
    return i === -1 ? fallback : args[i + 1]
  }
  const has = name => args.includes(name)
  const o = {
    theme: flag('--theme', undefined),
    cols: flag('--cols', undefined),
    rows: flag('--rows', undefined),
    title: flag('--title', undefined),
    width: flag('--width', undefined) === undefined ? undefined : Number(flag('--width')),
    hold: flag('--hold', undefined),
    once: has('--once') ? true : has('--loop') ? false : undefined,
    chrome: has('--no-chrome') ? false : undefined,
  }
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]
  const text = readFileSync(input, 'utf8')
  let svg
  if (has('--frames') || input.endsWith('.cast.txt')) svg = renderCast(parseCast(text), o)
  else {
    const rows = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n')
    svg = renderStatic(rows, { ...o, cols: Number(o.cols ?? 120), rows: o.rows === undefined ? undefined : Number(o.rows) })
  }
  writeFileSync(output, svg)
  console.log(`wrote ${output} (${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB)`)
}

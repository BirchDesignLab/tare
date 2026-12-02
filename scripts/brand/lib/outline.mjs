// Outlines text to SVG paths, so an image looks the same on every machine and holds no live text.
// Reads the unmodified WOFF files in scripts/brand/fonts/ (Spectral and IBM Plex Mono, both SIL OFL 1.1; the
// licence texts sit beside them). WOFF 1 is the sfnt with each table zlib-packed: node:zlib unpacks it, then the
// glyf outlines are read as they are (quadratic, simple and composite glyphs, cmap format 4, no hinting, no
// kerning: display words and readouts are tracked by hand). Dependency-free.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const FONTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'fonts')
const FILES = {
  serif: 'spectral-latin-400-normal.woff',
  serifItalic: 'spectral-latin-400-italic.woff',
  mono: 'ibm-plex-mono-latin-400-normal.woff',
  monoMedium: 'ibm-plex-mono-latin-500-normal.woff',
}

const sfntTables = file => {
  const b = readFileSync(join(FONTS, file))
  if (b.toString('ascii', 0, 4) !== 'wOFF') throw new Error(`${file} is not a WOFF file`)
  const tables = {}
  for (let i = 0; i < b.readUInt16BE(12); i++) {
    const o = 44 + i * 20
    const [off, comp, orig] = [b.readUInt32BE(o + 4), b.readUInt32BE(o + 8), b.readUInt32BE(o + 12)]
    const raw = b.subarray(off, off + comp)
    tables[b.toString('ascii', o, o + 4)] = comp < orig ? inflateSync(raw) : raw
  }

  return tables
}

const loadFont = file => {
  const t = sfntTables(file)
  const upem = t.head.readUInt16BE(18)
  const longLoca = t.head.readInt16BE(50) === 1
  const numGlyphs = t.maxp.readUInt16BE(4)
  const numH = t.hhea.readUInt16BE(34)
  const advance = g => t.hmtx.readUInt16BE(4 * Math.min(g, numH - 1))
  const loca = g => (longLoca ? t.loca.readUInt32BE(4 * g) : t.loca.readUInt16BE(2 * g) * 2)

  let sub = -1
  for (let i = 0; i < t.cmap.readUInt16BE(2); i++) {
    const r = 4 + i * 8
    const off = t.cmap.readUInt32BE(r + 4)
    const pid = t.cmap.readUInt16BE(r)
    if ((pid === 3 || pid === 0) && t.cmap.readUInt16BE(off) === 4) {
      sub = off
      break
    }
  }
  if (sub < 0) throw new Error(`${file} has no format 4 cmap`)
  const glyphIndex = code => {
    const segX2 = t.cmap.readUInt16BE(sub + 6)
    const ends = sub + 14
    const starts = ends + segX2 + 2
    const deltas = starts + segX2
    const ranges = deltas + segX2
    for (let s = 0; s < segX2 / 2; s++) {
      if (t.cmap.readUInt16BE(ends + 2 * s) < code) continue
      if (t.cmap.readUInt16BE(starts + 2 * s) > code) return 0
      const delta = t.cmap.readInt16BE(deltas + 2 * s)
      const ro = t.cmap.readUInt16BE(ranges + 2 * s)
      if (ro === 0) return (code + delta) & 0xffff
      const g = t.cmap.readUInt16BE(ranges + 2 * s + ro + 2 * (code - t.cmap.readUInt16BE(starts + 2 * s)))

      return g === 0 ? 0 : (g + delta) & 0xffff
    }

    return 0
  }

  // Contours of {x, y, on} in font units, y up.
  const outline = g => {
    if (g >= numGlyphs || loca(g) === loca(g + 1)) return []
    const b = t.glyf
    const start = loca(g)
    const nc = b.readInt16BE(start)
    if (nc >= 0) {
      const ends = Array.from({ length: nc }, (_, i) => b.readUInt16BE(start + 10 + 2 * i))
      const count = nc === 0 ? 0 : ends[nc - 1] + 1
      let p = start + 10 + 2 * nc
      p += 2 + b.readUInt16BE(p)
      const flags = []
      while (flags.length < count) {
        const f = b[p++]
        flags.push(f)
        if (f & 8) {
          let r = b[p++]
          while (r-- > 0) flags.push(f)
        }
      }
      const coords = (shortBit, sameBit) => {
        const out = []
        let v = 0
        for (const f of flags) {
          if (f & shortBit) {
            const d = b[p++]
            v += f & sameBit ? d : -d
          } else if (!(f & sameBit)) {
            v += b.readInt16BE(p)
            p += 2
          }
          out.push(v)
        }

        return out
      }
      const xs = coords(2, 16)
      const ys = coords(4, 32)
      const contours = []
      let s = 0
      for (const e of ends) {
        const c = []
        for (let i = s; i <= e; i++) c.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 })
        contours.push(c)
        s = e + 1
      }

      return contours
    }
    const out = []
    let p = start + 10
    let more = true
    while (more) {
      const f = b.readUInt16BE(p)
      const gi = b.readUInt16BE(p + 2)
      p += 4
      let dx
      let dy
      if (f & 1) {
        dx = b.readInt16BE(p)
        dy = b.readInt16BE(p + 2)
        p += 4
      } else {
        dx = b.readInt8(p)
        dy = b.readInt8(p + 1)
        p += 2
      }
      let m = [1, 0, 0, 1]
      const f2 = o => b.readInt16BE(o) / 16384
      if (f & 8) {
        m = [f2(p), 0, 0, f2(p)]
        p += 2
      } else if (f & 0x40) {
        m = [f2(p), 0, 0, f2(p + 2)]
        p += 4
      } else if (f & 0x80) {
        m = [f2(p), f2(p + 2), f2(p + 4), f2(p + 6)]
        p += 8
      }
      for (const c of outline(gi)) out.push(c.map(q => ({ x: q.x * m[0] + q.y * m[2] + dx, y: q.x * m[1] + q.y * m[3] + dy, on: q.on })))
      more = (f & 0x20) !== 0
    }

    return out
  }

  return { upem, advance, glyphIndex, outline }
}

const fonts = {}
const font = name => (fonts[name] ??= loadFont(FILES[name]))

const f1 = n => (Math.round(n * 10) / 10).toString()

// Quadratic contours to one SVG path string, scaled to px, y flipped, placed at (ox, oy).
const contourPath = (contours, s, ox, oy) => {
  let d = ''
  const P = (x, y) => `${f1(ox + x * s)} ${f1(oy - y * s)}`
  for (const c of contours) {
    if (c.length < 2) continue
    let k = c.findIndex(q => q.on)
    let first
    if (k === -1) {
      first = { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2, on: true }
      k = 0
    } else first = c[k]
    const seq = [...c.slice(k), ...c.slice(0, k)]
    if (seq[0] !== first) seq.unshift(first)
    seq.push(first)
    d += `M${P(first.x, first.y)}`
    for (let i = 1; i < seq.length; i++) {
      const q = seq[i]
      if (q.on) {
        d += `L${P(q.x, q.y)}`
        continue
      }
      const nx = seq[i + 1]
      const end = nx.on ? nx : { x: (q.x + nx.x) / 2, y: (q.y + nx.y) / 2 }
      d += `Q${P(q.x, q.y)} ${P(end.x, end.y)}`
      if (nx.on) i++
    }
    d += 'Z'
  }

  return d
}

// Marks the Latin subsets lack, drawn as vectors. Units: em, advance 0.6 (mono) or 0.8 (serif); y up from the baseline.
const VECTOR = {
  '→': { adv: 1, d: (s, ox, oy) => `M${f1(ox + 0.06 * s)} ${f1(oy - 0.3 * s)}H${f1(ox + 0.94 * s)}M${f1(ox + 0.66 * s)} ${f1(oy - 0.52 * s)}L${f1(ox + 0.94 * s)} ${f1(oy - 0.3 * s)}L${f1(ox + 0.66 * s)} ${f1(oy - 0.08 * s)}`, stroke: true },
  '▲': { adv: 1, d: (s, ox, oy) => `M${f1(ox + 0.5 * s)} ${f1(oy - 0.62 * s)}L${f1(ox + 0.84 * s)} ${f1(oy - 0.06 * s)}H${f1(ox + 0.16 * s)}Z` },
  '≈': { adv: 1, d: (s, ox, oy) => `M${f1(ox + 0.14 * s)} ${f1(oy - 0.39 * s)}q${f1(0.18 * s)} ${f1(-0.14 * s)} ${f1(0.36 * s)} 0t${f1(0.36 * s)} 0M${f1(ox + 0.14 * s)} ${f1(oy - 0.2 * s)}q${f1(0.18 * s)} ${f1(-0.14 * s)} ${f1(0.36 * s)} 0t${f1(0.36 * s)} 0`, stroke: true },
}

/**
 * Text as paths. Returns { d, stroke, width }: `d` the filled outline, `strokeD` the vector marks to stroke,
 * `width` the advance in px. `font`: serif | serifItalic | mono | monoMedium.
 */
export const outlineText = (str, { font: name = 'mono', size = 16, x = 0, y = 0, anchor = 'start', tracking = 0 } = {}) => {
  const F = font(name)
  const s = size / F.upem
  const mono = name.startsWith('mono')
  const chars = [...str]
  const width = chars.reduce((w, ch) => w + (VECTOR[ch] ? VECTOR[ch].adv * (mono ? 0.6 : 0.8) * size : F.advance(F.glyphIndex(ch.codePointAt(0))) * s) + tracking, 0) - (chars.length ? tracking : 0)
  let pen = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x
  let d = ''
  let strokeD = ''
  for (const ch of chars) {
    const v = VECTOR[ch]
    if (v) {
      const em = (mono ? 0.6 : 0.8) * size
      const seg = v.d(em, pen, y)
      if (v.stroke) strokeD += seg
      else d += seg
      pen += em + tracking
      continue
    }
    const g = F.glyphIndex(ch.codePointAt(0))
    d += contourPath(F.outline(g), s, pen, y)
    pen += F.advance(g) * s + tracking
  }

  return { d, strokeD, width }
}

/** The path elements for a string: fill is the colour; the vector marks (arrows) are stroked in the same colour. */
export const textPaths = (str, o = {}) => {
  const { fill = '#000', opacity, cls, ...rest } = o
  const { d, strokeD } = outlineText(str, rest)
  const size = rest.size ?? 16
  const at = `${cls ? ` class="${cls}"` : ''}${opacity !== undefined && opacity !== 1 ? ` opacity="${opacity}"` : ''}`
  let out = ''
  if (d) out += `<path${at} d="${d}" fill="${fill}"/>`
  if (strokeD) out += `<path${at} d="${strokeD}" fill="none" stroke="${fill}" stroke-width="${f1(size * 0.07)}" stroke-linecap="round" stroke-linejoin="round"/>`

  return out
}

export const textWidth = (str, o = {}) => outlineText(str, o).width

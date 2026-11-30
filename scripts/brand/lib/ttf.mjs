// Minimal TrueType reader: glyph outlines (simple and composite glyf), advances and cmap format 4,
// so the PNG rasteriser can set a line of real text without a dependency. Reads a font already on the
// machine (the system sans the SVGs name in their font stack); nothing is downloaded or embedded.
import { existsSync, readFileSync } from 'node:fs'

const CANDIDATES = {
  regular: ['C:/Windows/Fonts/segoeui.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans.ttf'],
  semibold: ['C:/Windows/Fonts/seguisb.ttf', 'C:/Windows/Fonts/segoeuib.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
}

export const findFont = (weight = 'regular') => CANDIDATES[weight].find(p => existsSync(p))

export const loadFont = path => {
  const b = readFileSync(path)
  const tables = {}
  const n = b.readUInt16BE(4)
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16
    tables[b.toString('ascii', o, o + 4)] = b.readUInt32BE(o + 8)
  }
  const head = tables.head
  const unitsPerEm = b.readUInt16BE(head + 18)
  const longLoca = b.readInt16BE(head + 50) === 1
  const numGlyphs = b.readUInt16BE(tables.maxp + 4)
  const numHMetrics = b.readUInt16BE(tables.hhea + 34)
  const advance = g => b.readUInt16BE(tables.hmtx + 4 * Math.min(g, numHMetrics - 1))
  const loca = g => (longLoca ? b.readUInt32BE(tables.loca + 4 * g) : b.readUInt16BE(tables.loca + 2 * g) * 2)

  // cmap: first Unicode BMP subtable in format 4
  const cmapOff = tables.cmap
  let sub = -1
  for (let i = 0; i < b.readUInt16BE(cmapOff + 2); i++) {
    const r = cmapOff + 4 + i * 8
    const pid = b.readUInt16BE(r)
    const eid = b.readUInt16BE(r + 2)
    const off = cmapOff + b.readUInt32BE(r + 4)
    if (((pid === 3 && eid === 1) || pid === 0) && b.readUInt16BE(off) === 4) {
      sub = off
      break
    }
  }
  const glyphIndex = code => {
    const segX2 = b.readUInt16BE(sub + 6)
    const ends = sub + 14
    const starts = ends + segX2 + 2
    const deltas = starts + segX2
    const ranges = deltas + segX2
    for (let s = 0; s < segX2 / 2; s++) {
      if (b.readUInt16BE(ends + 2 * s) < code) continue
      const start = b.readUInt16BE(starts + 2 * s)
      if (start > code) return 0
      const delta = b.readInt16BE(deltas + 2 * s)
      const ro = b.readUInt16BE(ranges + 2 * s)
      if (ro === 0) return (code + delta) & 0xffff
      const g = b.readUInt16BE(ranges + 2 * s + ro + 2 * (code - start))

      return g === 0 ? 0 : (g + delta) & 0xffff
    }

    return 0
  }

  // Outline of glyph g as contours of {x, y, on} points in font units (y up).
  const outline = g => {
    if (g >= numGlyphs) return []
    const start = tables.glyf + loca(g)
    if (loca(g) === loca(g + 1)) return []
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
    // composite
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

  // Flatten quadratic contours into polygons, scaled to px with y flipped.
  const flatten = (contours, s, ox, oy) =>
    contours
      .filter(c => c.length > 1)
      .map(c => {
        const pts = []
        let k = c.findIndex(q => q.on)
        let first
        if (k === -1) {
          first = { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2, on: true }
          k = 0
        } else first = c[k]
        const seq = [...c.slice(k), ...c.slice(0, k)]
        if (seq[0] !== first) seq.unshift(first)
        seq.push(first)
        const P = q => [ox + q.x * s, oy - q.y * s]
        pts.push(P(first))
        let prev = first
        for (let i = 1; i < seq.length; i++) {
          const q = seq[i]
          if (q.on) {
            pts.push(P(q))
            prev = q
            continue
          }
          const nx = seq[i + 1]
          const end = nx.on ? nx : { x: (q.x + nx.x) / 2, y: (q.y + nx.y) / 2, on: true }
          const steps = 8
          for (let t = 1; t <= steps; t++) {
            const u = t / steps
            const x = (1 - u) ** 2 * prev.x + 2 * (1 - u) * u * q.x + u * u * end.x
            const y = (1 - u) ** 2 * prev.y + 2 * (1 - u) * u * q.y + u * u * end.y
            pts.push(P({ x, y }))
          }
          prev = end
          if (nx.on) i++
        }

        return pts
      })

  // A line of text as px contours; returns its advance width too.
  const text = (str, size, x, baseline, tracking = 0) => {
    const s = size / unitsPerEm
    const contours = []
    let pen = x
    for (const ch of str) {
      const g = glyphIndex(ch.codePointAt(0))
      contours.push(...flatten(outline(g), s, pen, baseline))
      pen += advance(g) * s + tracking
    }

    return { contours, width: pen - x }
  }

  return { unitsPerEm, text, measure: (str, size) => text(str, size, 0, 0).width }
}

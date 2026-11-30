// A zero-dependency rasteriser: nonzero scanline fill of contours, antialiased (exact horizontal
// coverage, SUB rows per pixel), painted in order onto an RGBA canvas, written as PNG with node:zlib.
// Also reads a TrueType font's outlines so a PNG can carry real text (see ttf.mjs).
import { deflateSync } from 'node:zlib'

const SUB = 16

export const hex = h => {
  const v = h.replace('#', '')

  return [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16))
}

export const canvas = (w, h) => ({ w, h, px: new Float32Array(w * h * 4) }) // premultiplied, 0..1

// Coverage of contours (nonzero) as a w*h Float32Array in 0..1.
export const coverage = (cv, contours) => {
  const { w, h } = cv
  const edges = []
  for (const c of contours)
    for (let i = 0; i < c.length; i++) {
      const [x1, y1] = c[i]
      const [x2, y2] = c[(i + 1) % c.length]
      if (y1 === y2) continue
      const dir = y2 > y1 ? 1 : -1
      const [ya, yb, xa, xb] = y1 < y2 ? [y1, y2, x1, x2] : [y2, y1, x2, x1]
      edges.push({ ya, yb, xa, k: (xb - xa) / (yb - ya), dir })
    }
  edges.sort((a, b) => a.ya - b.ya)
  const cov = new Float32Array(w * h)
  let ymin = Infinity
  let ymax = -Infinity
  for (const e of edges) {
    ymin = Math.min(ymin, e.ya)
    ymax = Math.max(ymax, e.yb)
  }
  if (edges.length === 0) return cov
  const row = new Float32Array(w + 2)
  const active = []
  let next = 0
  const y0 = Math.max(0, Math.floor(ymin))
  const y1 = Math.min(h - 1, Math.ceil(ymax))
  for (let py = y0; py <= y1; py++) {
    row.fill(0)
    let touched = false
    for (let s = 0; s < SUB; s++) {
      const sy = py + (s + 0.5) / SUB
      while (next < edges.length && edges[next].ya <= sy) active.push(edges[next++])
      const xs = []
      for (let i = active.length - 1; i >= 0; i--) {
        const e = active[i]
        if (e.yb <= sy) {
          active.splice(i, 1)
          continue
        }
        if (e.ya <= sy) xs.push([e.xa + (sy - e.ya) * e.k, e.dir])
      }
      if (xs.length < 2) continue
      xs.sort((a, b) => a[0] - b[0])
      let wind = 0
      for (let i = 0; i < xs.length - 1; i++) {
        wind += xs[i][1]
        if (wind === 0) continue
        const xa = Math.max(0, xs[i][0])
        const xb = Math.min(w, xs[i + 1][0])
        if (xb <= xa) continue
        touched = true
        const ia = Math.floor(xa)
        const ib = Math.floor(xb)
        if (ia === ib) row[ia] += xb - xa
        else {
          row[ia] += ia + 1 - xa
          for (let x = ia + 1; x < ib; x++) row[x] += 1
          if (ib < w) row[ib] += xb - ib
        }
      }
    }
    if (!touched) continue
    for (let x = 0; x < w; x++) cov[py * w + x] = Math.min(1, row[x] / SUB)
  }

  return cov
}

// Paint contours in a solid colour (hex) at an opacity, source-over.
export const fill = (cv, contours, color, opacity = 1) => {
  const [r, g, b] = hex(color).map(v => v / 255)
  const cov = coverage(cv, contours)
  const p = cv.px
  for (let i = 0; i < cov.length; i++) {
    const a = cov[i] * opacity
    if (a === 0) continue
    const j = i * 4
    p[j] = r * a + p[j] * (1 - a)
    p[j + 1] = g * a + p[j + 1] * (1 - a)
    p[j + 2] = b * a + p[j + 2] * (1 - a)
    p[j + 3] = a + p[j + 3] * (1 - a)
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1

  return c >>> 0
})
const crc32 = buf => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)

  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)

  return out
}

// Straight-alpha RGBA PNG from the premultiplied canvas.
export const png = cv => {
  const { w, h, px } = cv
  const raw = Buffer.alloc(h * (w * 4 + 1))
  for (let y = 0; y < h; y++) {
    const o = y * (w * 4 + 1)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const a = px[i + 3]
      const j = o + 1 + x * 4
      if (a > 0) {
        raw[j] = Math.round(Math.min(1, px[i] / a) * 255)
        raw[j + 1] = Math.round(Math.min(1, px[i + 1] / a) * 255)
        raw[j + 2] = Math.round(Math.min(1, px[i + 2] / a) * 255)
      }
      raw[j + 3] = Math.round(a * 255)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(w, 0)
  header.writeUInt32BE(h, 4)
  header[8] = 8
  header[9] = 6

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

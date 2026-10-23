// Draws the suite's plugin icons: a 512 px square PNG per plugin at <plugin>/.claude-plugin/icon.png.
// Why: `claude plugin validate` warns ICON_MISSING, and one hand-drawn family keeps the suite recognisable.
// No dependencies: rounded rectangles, 4x4 supersampled, written with node:zlib.
// Usage: node scripts/icons/make-icons.mjs [--only <name>]
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SIZE = 512
const SS = 4

// Each glyph is rounded rectangles in a 0-100 box: [x, y, w, h, radius].
const ICONS = {
  'mods/usage-meter': {
    bg: [15, 118, 110], // teal: a meter
    shapes: [
      [22, 58, 14, 20, 3],
      [43, 42, 14, 36, 3],
      [64, 26, 14, 52, 3],
    ],
  },
  'mods/lean-gate': {
    bg: [194, 65, 12], // rust: a gate
    shapes: [
      [22, 20, 10, 60, 3],
      [68, 20, 10, 60, 3],
      [32, 34, 36, 8, 2],
      [32, 56, 36, 8, 2],
    ],
  },
  'mods/tiering-guard': {
    bg: [109, 40, 217], // violet: tiers
    shapes: [
      [38, 22, 24, 12, 3],
      [28, 44, 44, 12, 3],
      [18, 66, 64, 12, 3],
    ],
  },
  'mods/suite': {
    bg: [21, 128, 61], // green: a checklist
    shapes: [
      [20, 22, 14, 14, 3],
      [42, 25, 38, 8, 3],
      [20, 43, 14, 14, 3],
      [42, 46, 38, 8, 3],
      [20, 64, 14, 14, 3],
      [42, 67, 38, 8, 3],
    ],
  },
  'plugins/lean-sessions': {
    bg: [29, 78, 216], // blue: lanes
    shapes: [
      [24, 20, 8, 60, 4],
      [46, 20, 8, 60, 4],
      [68, 20, 8, 60, 4],
      [20, 28, 16, 12, 6],
      [42, 50, 16, 12, 6],
      [64, 38, 16, 12, 6],
    ],
  },
}

const inRounded = (px, py, [x, y, w, h, r]) => {
  if (px < x || py < y || px > x + w || py > y + h) return false
  const cx = Math.min(Math.max(px, x + r), x + w - r)
  const cy = Math.min(Math.max(py, y + r), y + h - r)

  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r
}

const draw = ({ bg, shapes }) => {
  const rgba = Buffer.alloc(SIZE * SIZE * 4)
  const tile = [0, 0, 100, 100, 18]
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let inTile = 0
      let inGlyph = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = ((x + (sx + 0.5) / SS) / SIZE) * 100
          const py = ((y + (sy + 0.5) / SS) / SIZE) * 100
          if (!inRounded(px, py, tile)) continue
          inTile++
          if (shapes.some(s => inRounded(px, py, s))) inGlyph++
        }
      }
      const n = SS * SS
      const glyph = inTile === 0 ? 0 : inGlyph / inTile
      const i = (y * SIZE + x) * 4
      for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(bg[c] * (1 - glyph) + 255 * glyph)
      rgba[i + 3] = Math.round((inTile / n) * 255)
    }
  }

  return rgba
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

const png = rgba => {
  const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1))
  for (let y = 0; y < SIZE; y++) rgba.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4)
  const header = Buffer.alloc(13)
  header.writeUInt32BE(SIZE, 0)
  header.writeUInt32BE(SIZE, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // RGBA

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined
for (const [folder, icon] of Object.entries(ICONS)) {
  if (only !== undefined && !folder.endsWith(only)) continue
  const path = join(ROOT, folder, '.claude-plugin', 'icon.png')
  writeFileSync(path, png(draw(icon)))
  console.log(`wrote ${path}`)
}

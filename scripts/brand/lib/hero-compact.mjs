// Shrinks the outlined type and the guilloche in the hero. The outline lib writes absolute M/L/Q/Z paths with every
// coordinate at one decimal; this rewrites each such path as relative commands (m l q h v z) with no spare
// separators or leading zeros. The drawing is identical to a tenth of a pixel; the file is about a third smaller.
// Paths that use any other command are left as they are.
const num = n => {
  const r = Math.round(n * 10) / 10
  if (r === 0) return '0'
  const s = String(r)

  return s.startsWith('0.') ? s.slice(1) : s.startsWith('-0.') ? `-${s.slice(2)}` : s
}
const compactD = d => {
  const tok = d.match(/[MLQZ]|-?\d*\.?\d+/g)
  let i = 0
  let x = 0
  let y = 0
  let sx = 0
  let sy = 0
  let out = ''
  let cmd = ''
  let last = '' // the last number written, while no command letter has followed it
  const emit = (c, nums) => {
    if (c !== cmd) {
      out += c
      last = ''
    }
    cmd = c
    for (const n of nums.map(num)) {
      // a separator is needed unless the number opens with a minus, or with a point after a number that has one
      if (last !== '' && n[0] !== '-' && !(n[0] === '.' && last.includes('.'))) out += ' '
      out += n
      last = n
    }
  }
  const read = () => Number(tok[i++])
  while (i < tok.length) {
    const t = tok[i++]
    if (t === 'Z') {
      out += 'z'
      cmd = 'z'
      last = ''
      x = sx
      y = sy
    } else if (t === 'M') {
      const [nx, ny] = [read(), read()]
      emit('m', [nx - x, ny - y])
      x = sx = nx
      y = sy = ny
      cmd = 'l' // coordinate pairs after a moveto are linetos
    } else if (t === 'L') {
      const [nx, ny] = [read(), read()]
      const [dx, dy] = [Math.round((nx - x) * 10) / 10, Math.round((ny - y) * 10) / 10]
      if (dy === 0 && dx !== 0) emit('h', [dx])
      else if (dx === 0 && dy !== 0) emit('v', [dy])
      else if (dx !== 0 || dy !== 0) emit('l', [dx, dy])
      x = nx
      y = ny
    } else if (t === 'Q') {
      const [cx, cy, nx, ny] = [read(), read(), read(), read()]
      emit('q', [cx - x, cy - y, nx - x, ny - y])
      x = nx
      y = ny
    }
  }

  return out
}

/** Compacts every path in `svg` whose data is only absolute M, L, Q and Z. */
export const compact = svg => svg.replace(/ d="([^"]+)"/g, (whole, d) => (/^[MLQZ\d\s.-]+$/.test(d) ? ` d="${compactD(d)}"` : whole))

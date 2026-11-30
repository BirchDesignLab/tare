// Shape geometry shared by every brand generator: contours are arrays of [x, y] points, filled with the
// nonzero rule, so overlapping pieces union and a ring is one contour that winds back on itself.
// Why polygons, not SVG primitives: the same contours go to the SVG writer and to the PNG rasteriser,
// so a PNG and its SVG can never drift apart.

const TOL = 0.02 // flattening tolerance, in the shape's own units

const steps = (r, sweep, tol = TOL) => {
  if (r <= tol) return 1
  const a = 2 * Math.acos(Math.max(-1, 1 - tol / r))

  return Math.max(2, Math.ceil(Math.abs(sweep) / a))
}

export const area = c => {
  let s = 0
  for (let i = 0; i < c.length; i++) {
    const [x1, y1] = c[i]
    const [x2, y2] = c[(i + 1) % c.length]
    s += x1 * y2 - x2 * y1
  }

  return s / 2
}

// Every filled contour winds the same way (positive area in SVG's y-down space).
export const orient = (c, sign = 1) => (Math.sign(area(c)) === sign || area(c) === 0 ? c : [...c].reverse())

export const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]

// A rounded rectangle: circular corners, radius clamped to half the short side.
export const rrect = (x, y, w, h, r, tol = TOL) => {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  if (r === 0) return rect(x, y, w, h)
  const n = steps(r, Math.PI / 2, tol)
  const out = []
  const corner = (cx, cy, a0) => {
    for (let i = 0; i <= n; i++) {
      const a = a0 + (i / n) * (Math.PI / 2)
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
    }
  }
  corner(x + w - r, y + r, -Math.PI / 2)
  corner(x + w - r, y + h - r, 0)
  corner(x + r, y + h - r, Math.PI / 2)
  corner(x + r, y + r, Math.PI)

  return out
}

export const circle = (cx, cy, r, tol = TOL) => {
  const n = steps(r, Math.PI * 2, tol)

  return Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI)])
}

// A superellipse |x/a|^n + |y/b|^n = 1: the squarish oval of a condensed grotesk's bowls.
export const superellipse = ({ cx, cy, a, b, n = 2.6 }, count = 360) => {
  const out = []
  for (let i = 0; i < count; i++) {
    const t = (i / count) * 2 * Math.PI
    const c = Math.cos(t)
    const s = Math.sin(t)
    out.push([cx + a * Math.sign(c) * Math.abs(c) ** (2 / n), cy + b * Math.sign(s) * Math.abs(s) ** (2 / n)])
  }

  return out
}

// A ring as one contour: the outer loop one way, a zero-width bridge, the inner loop back.
// A ring as two contours, the outer winding forward and the inner (the counter) back, so nonzero fill
// leaves the counter empty. No zero-width bridge joins them: browsers draw such a seam as a hairline.
export const ring = (outer, inner) => [orient(outer, 1), orient(inner, -1)]

// Sutherland-Hodgman clip against one half-plane: keeps points where a*x + b*y <= c.
const clipHalf = (poly, [a, b, c]) => {
  const out = []
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k]
    const q = poly[(k + 1) % poly.length]
    const dp = a * p[0] + b * p[1] - c
    const dq = a * q[0] + b * q[1] - c
    if (dp <= 0) out.push(p)
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq)
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])])
    }
  }

  return out
}

// Half-plane helpers, each "keep this side".
export const below = y => [0, -1, -y] // keep y >= value (y grows downward)
export const above = y => [0, 1, y] // keep y <= value
export const leftOf = x => [1, 0, x] // keep x <= value
export const rightOf = x => [-1, 0, -x] // keep x >= value
// keep the side of the line p->q that lies to the right when walking p to q in y-down space
export const side = ([px, py], [qx, qy]) => {
  const a = -(qy - py)
  const b = qx - px

  return [a, b, a * px + b * py]
}

// Clips one contour, or a list of contours (a ring), to the intersection of half-planes. Clipping a
// ring's outer and inner separately is exact: (O and H) minus (I and H) equals (O minus I) and H.
export const clip = (poly, halves) => {
  if (Array.isArray(poly[0]?.[0])) return poly.map(c => clip(c, halves)).filter(c => c.length > 2)

  return halves.reduce((p, h) => (p.length === 0 ? p : clipHalf(p, h)), poly)
}

// A polygon with every corner rounded by a circular arc of radius r (clamped per corner).
export const roundPoly = (pts, r, tol = TOL) => {
  const out = []
  const n = pts.length
  for (let k = 0; k < n; k++) {
    const p0 = pts[(k - 1 + n) % n]
    const p1 = pts[k]
    const p2 = pts[(k + 1) % n]
    const v1 = [p0[0] - p1[0], p0[1] - p1[1]]
    const v2 = [p2[0] - p1[0], p2[1] - p1[1]]
    const l1 = Math.hypot(...v1)
    const l2 = Math.hypot(...v2)
    const u1 = [v1[0] / l1, v1[1] / l1]
    const u2 = [v2[0] / l2, v2[1] / l2]
    const ang = Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])))
    let rr = r
    let d = rr / Math.tan(ang / 2)
    const maxD = Math.min(l1, l2) / 2
    if (d > maxD) {
      d = maxD
      rr = d * Math.tan(ang / 2)
    }
    const a = [p1[0] + u1[0] * d, p1[1] + u1[1] * d]
    const b = [p1[0] + u2[0] * d, p1[1] + u2[1] * d]
    const bis = [u1[0] + u2[0], u1[1] + u2[1]]
    const bl = Math.hypot(...bis)
    const cd = rr / Math.sin(ang / 2)
    const c = [p1[0] + (bis[0] / bl) * cd, p1[1] + (bis[1] / bl) * cd]
    let a0 = Math.atan2(a[1] - c[1], a[0] - c[0])
    let a1 = Math.atan2(b[1] - c[1], b[0] - c[0])
    let sweep = a1 - a0
    while (sweep > Math.PI) sweep -= 2 * Math.PI
    while (sweep < -Math.PI) sweep += 2 * Math.PI
    const m = steps(rr, sweep, tol)
    for (let i = 0; i <= m; i++) {
      const t = a0 + (i / m) * sweep
      out.push([c[0] + rr * Math.cos(t), c[1] + rr * Math.sin(t)])
    }
  }

  return out
}

// A circular arc stroked at width w with round caps: one ring sector plus two cap discs (same winding).
export const arcStroke = (cx, cy, r, w, a0, a1, tol = TOL) => {
  const ro = r + w / 2
  const ri = r - w / 2
  const n = steps(ro, a1 - a0, tol)
  const outer = Array.from({ length: n + 1 }, (_, i) => {
    const t = a0 + (i / n) * (a1 - a0)

    return [cx + ro * Math.cos(t), cy + ro * Math.sin(t)]
  })
  const inner = Array.from({ length: n + 1 }, (_, i) => {
    const t = a1 - (i / n) * (a1 - a0)

    return [cx + ri * Math.cos(t), cy + ri * Math.sin(t)]
  })

  return [
    orient([...outer, ...inner]),
    orient(circle(cx + r * Math.cos(a0), cy + r * Math.sin(a0), w / 2, tol)),
    orient(circle(cx + r * Math.cos(a1), cy + r * Math.sin(a1), w / 2, tol)),
  ]
}

export const transform = (contours, { s = 1, sx = s, sy = s, dx = 0, dy = 0 }) =>
  contours.map(c => c.map(([x, y]) => [x * sx + dx, y * sy + dy]))

export const bounds = contours => {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const c of contours)
    for (const [x, y] of c) {
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    }

  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 }
}

// SVG path data from contours, dropping points that sit on a straight run.
const fmt = v => {
  const s = (Math.round(v * 100) / 100).toFixed(2)

  return s.replace(/\.?0+$/, '') === '-0' ? '0' : s.replace(/\.?0+$/, '')
}
// Drops a point only when it lies within 0.001 units of the chord from the last kept point to the next,
// judged against kept points so a long, nearly flat run is never collapsed into one chord.
const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6
const simplify = raw => {
  const c = raw.filter((q, i) => !same(q, raw[(i - 1 + raw.length) % raw.length]))
  const out = []
  for (let i = 0; i < c.length; i++) {
    const q = c[i]
    const p = out.length > 0 ? out[out.length - 1] : c[(i - 1 + c.length) % c.length]
    const r = c[(i + 1) % c.length]
    const len = Math.hypot(r[0] - p[0], r[1] - p[1])
    const dist = len < 1e-9 ? Math.hypot(q[0] - p[0], q[1] - p[1]) : Math.abs((r[0] - p[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (r[1] - p[1])) / len
    const between = (q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1]) > 0
    if (dist > 1e-3 || !between) out.push(q)
  }

  return out
}
export const pathData = contours =>
  contours
    .map(simplify)
    .filter(c => c.length > 2)
    .map(c => `M${c.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join('L')}Z`)
    .join('')

// Rotates contours by deg degrees (clockwise on screen, y-down) about (cx, cy).
export const rotate = (contours, deg, cx = 50, cy = 50) => {
  const a = (deg * Math.PI) / 180
  const [c, s] = [Math.cos(a), Math.sin(a)]

  return contours.map(k => k.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]))
}

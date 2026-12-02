// Small SVG helpers shared by the generators. Every file is standalone: no script, no external reference, no live text.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const f1 = n => (Math.round(n * 10) / 10).toString()
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const pol = (cx, cy, r, deg) => {
  const a = ((deg - 90) * Math.PI) / 180

  return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
}
export const arc = (cx, cy, r, a0, a1) => {
  const p0 = pol(cx, cy, r, a0)
  const p1 = pol(cx, cy, r, a1)

  return `M${f1(p0[0])} ${f1(p0[1])}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f1(p1[0])} ${f1(p1[1])}`
}

/** The root element. `label` is the image's alt text for assistive tech; the README carries its own alt. */
export const SV = (W, H, body, label) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">${body}</svg>\n`

/** The engraved plate every image sits on: a rounded rect with a 1px border, an inner hairline, and a lit corner. */
export const plate = (P, W, H, u, grad = true) =>
  (grad ? `<defs><radialGradient id="${u}g" cx=".24" cy=".5" r=".9"><stop offset="0" stop-color="${P.bg2}"/><stop offset="1" stop-color="${P.bg}"/></radialGradient></defs>` : '') +
  `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14" fill="${grad ? `url(#${u}g)` : P.bg}" stroke="${P.line}"/>` +
  `<rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="8" fill="none" stroke="${P.fine}" stroke-opacity=".32"/>`

/** Reduced motion: every animation inside the file whose class starts with `u` stops on its final frame. */
export const still = u => `@media (prefers-reduced-motion:reduce){[class^="${u}"],[class*=" ${u}"]{animation:none!important}}`

export const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

let uid = 0
/** A unique id prefix for one image. */
export const uniq = prefix => `${prefix}${uid++}`

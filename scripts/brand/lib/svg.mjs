// Small SVG writing helpers shared by the generators.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathData, transform } from './geom.mjs'

export const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// One <path> per painted layer: [contours, colour, opacity].
export const paths = (layers, xf) =>
  layers
    .map(([contours, colour, opacity = 1]) => {
      const d = pathData(xf === undefined ? contours : transform(contours, xf))

      return `<path d="${d}" fill="${colour}"${opacity === 1 ? '' : ` fill-opacity="${opacity}"`}/>`
    })
    .join('\n  ')

export const svgDoc = ({ w, h, title, body, width = w, height = h }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="t">
  <title id="t">${esc(title)}</title>
  ${body}
</svg>
`

export const write = (path, data) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

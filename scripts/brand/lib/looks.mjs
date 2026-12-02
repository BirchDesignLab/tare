// "Pick a look": one image with a tile each for Balance, Meniscus, Thermal and the app's own look.
// The three tiles are the themes' own backdrops (round-3 `scene.svg`, copied to scripts/brand/art/ at their default state:
// 214k, cache warm), set into a nested <svg> and made still. The scenes follow the OS's colour scheme inside the file; a
// README image must follow GitHub's, so each scene's dark block is unwrapped for the dark file and dropped for the light
// one. One file holds all three, so class and id names are given a prefix per tile, and every animation is stopped
// (a tile is a still: no motion needed to pick a look). Names are display type, outlined.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { f1, plate, SV, uniq } from './svg.mjs'
import { textPaths } from './outline.mjs'

const ART = join(dirname(fileURLToPath(import.meta.url)), '..', 'art')

// Splits a CSS text into top-level rules, each { prelude, body }.
const rules = css => {
  const out = []
  let i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    if (open < 0) break
    let depth = 1
    let j = open + 1
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') depth--
      j++
    }
    out.push({ prelude: css.slice(i, open).trim(), body: css.slice(open + 1, j - 1) })
    i = j
  }

  return out
}

const prefixSelector = (sel, p) => sel.replace(/([.#])([A-Za-z_][\w-]*)/g, (_, k, n) => `${k}${p}${n}`)
const prefixUrls = (text, p) => text.replace(/url\(#([\w-]+)\)/g, (_, n) => `url(#${p}${n})`)

// A scene's CSS for one mode: dark block unwrapped or dropped, viewport and motion rules dropped, selectors prefixed.
const sceneCss = (css, mode, p) => {
  const walk = list =>
    list
      .map(({ prelude, body }) => {
        if (prelude.startsWith('@media')) return /prefers-color-scheme\s*:\s*dark/.test(prelude) ? (mode === 'dark' ? walk(rules(body)) : '') : ''
        if (prelude.startsWith('@keyframes') || prelude.startsWith('@-')) return ''

        return `${prefixSelector(prelude, p)}{${prefixUrls(body, p)}}`
      })
      .join('')

  return walk(rules(css.replace(/\/\*[\s\S]*?\*\//g, '')))
}

/** A scene as a nested, still, prefixed <svg> at (x, y) of size w by h. */
export const nestScene = (file, mode, p, x, y, w, h) => {
  const src = readFileSync(join(ART, file), 'utf8').trim()
  const root = /^<svg\b[^>]*>/.exec(src)[0]
  const cls = /\bclass="([^"]*)"/.exec(root)?.[1]
  let inner = src.slice(root.length, src.lastIndexOf('</svg>'))
  inner = inner.replace(/<style>([\s\S]*?)<\/style>/, (_, css) => `<style>${sceneCss(css, mode, p)}</style>`)
  // markup: ids, classes, url(#)
  inner = inner.replace(/(<style>[\s\S]*?<\/style>)|(\bclass="([^"]*)")|(\bid="([^"]*)")/g, (m, style, _c, cl, _i, id) => {
    if (style) return style
    if (cl !== undefined) return `class="${cl.split(/\s+/).map(c => p + c).join(' ')}"`
    return `id="${p}${id}"`
  })
  inner = prefixUrls(inner, p)
  // live text inside a scene (scale numerals, the 300k label) is far under 16 px at tile size and font-dependent: drop it
  inner = inner.replace(/<text\b[\s\S]*?<\/text>/g, '')
  if (/\bhref=|xlink:href/.test(inner)) throw new Error(`${file} references something by href: prefix it before use`)
  const stop = `<style>*{animation:none!important}</style>`
  const rootClass = cls ? ` class="${cls.split(/\s+/).map(c => p + c).join(' ')}"` : ''

  return `<svg x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"${rootClass} overflow="hidden">${stop}${inner}</svg>`
}

// The app's own look, as plain shapes: bubbles, the prompt, and Tare's gauge drawn plainly at rest.
const appLook = (P, w, h) => {
  const dk = P.mode === 'dark'
  const bg = dk ? '#1f1f1e' : '#ffffff'
  const bub = dk ? '#3a3a38' : '#e6e6e3'
  const gauge = dk ? '#8a8a85' : '#7d7d76'
  let s = `<rect width="${w}" height="${h}" fill="${bg}"/>`
  s += `<rect x="16" y="16" width="110" height="14" rx="7" fill="${bub}"/><rect x="60" y="40" width="${w - 76}" height="14" rx="7" fill="${bub}"/><rect x="16" y="64" width="92" height="14" rx="7" fill="${bub}"/>`
  // band gauge at rest on the shared scale: 214k of 400k, the 300k line at 75%
  const gx = 16
  const gw = w - 32
  const gy = 96
  s += `<line x1="${gx}" x2="${gx + gw}" y1="${gy}" y2="${gy}" stroke="${gauge}" stroke-width="1"/><rect x="${gx}" y="${gy - 2}" width="${f1(gw * 0.535)}" height="4" fill="${P.acc}"/><rect x="${f1(gx + gw * 0.75 - 1)}" y="${gy - 6}" width="2" height="12" fill="${P.red}"/>`
  s += `<rect x="16" y="112" width="${w - 32}" height="22" rx="8" fill="none" stroke="${bub}"/>`

  return s
}

export const looks = P => {
  const u = uniq('k')
  const W = 960
  const H = 236
  let s = plate(P, W, H, u, false)
  const tw = 205
  const th = 150
  const gap = (W - 80 - 4 * tw) / 3
  const y = 26
  const names = ['Balance', 'Meniscus', 'Thermal', 'App’s look']
  const tiles = [
    (x, p) => nestScene('balance.scene.svg', P.mode, p, x, y, tw, th),
    (x, p) => nestScene('meniscus.scene.svg', P.mode, p, x, y, tw, th),
    (x, p) => nestScene('thermal.scene.svg', P.mode, p, x, y, tw, th),
    x => `<g transform="translate(${f1(x)} ${y})">${appLook(P, tw, th)}</g>`,
  ]
  tiles.forEach((draw, i) => {
    const x = 40 + i * (tw + gap)
    s += `<clipPath id="${u}c${i}"><rect x="${f1(x)}" y="${y}" width="${tw}" height="${th}" rx="9"/></clipPath>`
    s += `<g clip-path="url(#${u}c${i})">${draw(x, `t${i}-`)}</g>`
    s += `<rect x="${f1(x + 0.5)}" y="${y + 0.5}" width="${tw - 1}" height="${th - 1}" rx="9" fill="none" stroke="${P.line}"/>`
    s += textPaths(names[i], { font: 'serifItalic', size: 22, x: x + tw / 2, y: y + th + 34, anchor: 'middle', fill: P.text })
  })

  return SV(W, H, s, 'Four looks to pick from: Balance, Meniscus, Thermal, and the app’s own look.')
}

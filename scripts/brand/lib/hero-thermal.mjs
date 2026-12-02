// Thermal's leg of the hero: the level crosses the 300k line, the band turns to the alarm, Hand off lights up.
// Ported from round-3/thermal/hero.py with the type outlined (the button's label is IBM Plex Mono: the outline lib has
// no sans). Day is a halftone where ink density is heat; night is the camera ramp. 400k at y72, 300k at y184, 0k at
// y520, as in Balance. The source assumed a full-canvas plate; here the plate is Balance's (rect at .5, rx 14, inner
// hairline) and the leg is clipped to it, so the corners and the border do not move in the crossfade.
// Source timings (4.6 s) are scaled by KT onto the shared clock, starting at S0.
import { anim, LEG } from './hero-timeline.mjs'
import { textPaths, textWidth } from './outline.mjs'
import { f1 } from './svg.mjs'

const W = 1280
const H = 640
const TOP = 72
const BASE = 520
const PX = (BASE - TOP) / 400
const LINE = BASE - 300 * PX // 184
const K0 = 296
const K1 = 332
const Y1 = BASE - K1 * PX
const S0 = LEG.thermalIn[0]
const KT = 0.75
const ts = src => S0 + KT * src // source seconds -> clock seconds
const pct = p => ((p / 100) * 4.6) // source percent -> source seconds
const RADII = [0.6, 0.9, 1.25, 1.6, 1.95, 2.4, 2.75, 3.2]

const MODES = {
  dark: {
    g: '#0b0912', slab: '#13101b', slab2: '#1a1624', band: '#13101b', border: '#2c2540', hotb: '#ff6b2c',
    t1: '#f3eef8', t2: '#c6bdd4', ln: '#fff3c4', tk: '#8f86a3', rt: '#f3eef8',
    due: '#ff7a3c', ondue: '#1a0c05', unlit: '#3a3152', ghost: '#2c2540',
    bands: ['#24124a', '#3a1670', '#5a1b8e', '#86208f', '#b62a74', '#e8484a', '#ffb02e', '#fff1c2'],
    halftone: false, wisp: '#ffe2b0', glow: '#ff7a3c', hotwash: 'rgba(255,107,44,.16)',
  },
  light: {
    g: '#e4ddcf', slab: '#f6f2ea', slab2: '#f6f2ea', band: '#ece6da', border: '#c3b8a4', hotb: '#c4321c',
    t1: '#1b1916', t2: '#46413a', ln: '#c4321c', tk: '#1b1916', rt: '#1b1916',
    due: '#c4321c', ondue: '#fbf7f0', unlit: '#c3b8a4', ghost: '#d3cab9',
    bands: null, halftone: true, wisp: null, glow: '#c4321c', hotwash: 'rgba(196,50,28,.07)',
  },
}

export const thermalLeg = P0 => {
  const c = MODES[P0.mode]
  const mono = (str, o) => textPaths(str, { font: 'mono', ...o })
  const med = (str, o) => textPaths(str, { font: 'monoMedium', ...o })
  const rise = f1((K1 - K0) * PX)
  let css = ''
  css += anim('tlv', [[ts(0.3), `transform:translateY(${rise}px)`], [ts(2.5), 'transform:translateY(0)']], 'cubic-bezier(.45,0,.25,1)')
  css += anim('tgv', [[ts(0.3), `transform:translateX(-${f1(((K1 - K0) / 400) * 208)}px)`], [ts(2.5), 'transform:translateX(0)']], 'cubic-bezier(.45,0,.25,1)')
  css += anim('tta', [[ts(pct(22)), 'opacity:1'], [ts(pct(30)), 'opacity:0']])
  css += anim('ttb', [[ts(pct(24)), 'opacity:0'], [ts(pct(34)), 'opacity:1']])
  css += `.tcu{transform-box:fill-box;transform-origin:center}${anim('tcu', [[ts(pct(17)), 'transform:scale(1)'], [ts(pct(25)), 'transform:scale(1.45)'], [ts(pct(38)), 'transform:scale(1)']], 'ease-in-out')}`
  css += anim('tbl', [[ts(pct(47)), 'opacity:0'], [ts(pct(57)), 'opacity:1']])
  css += anim('tlab', [[ts(pct(47)), `fill:${c.t2}`], [ts(pct(57)), `fill:${c.ondue}`]])
  css += `.tring{transform-box:fill-box;transform-origin:center}${anim('tring', [[ts(pct(49)), 'opacity:0;transform:scale(.92)'], [ts(pct(57)), 'opacity:.55'], [ts(pct(82)), 'opacity:0;transform:scale(1.22)']], 'ease-out')}`

  const gx = 300
  const gy = 566
  const gw = 208
  const gh = 14
  const bh = 50 * PX
  const band = (i, small) => (c.halftone ? `url(#t${small ? 's' : 'd'}${i})` : c.bands[i])
  const ink = i => (i >= 6 ? '#c4321c' : '#1b1916')

  let s = '<defs>'
  s += '<linearGradient id="thg"><stop offset="0" stop-color="#fff"/><stop offset=".08" stop-color="#fff"/><stop offset=".26" stop-color="#fff" stop-opacity=".07"/><stop offset=".74" stop-color="#fff" stop-opacity=".07"/><stop offset=".92" stop-color="#fff"/><stop offset="1" stop-color="#fff"/></linearGradient>'
  s += '<linearGradient id="tlg"><stop offset="0" stop-color="#fff"/><stop offset=".1" stop-color="#fff"/><stop offset=".3" stop-color="#fff" stop-opacity=".3"/><stop offset=".7" stop-color="#fff" stop-opacity=".3"/><stop offset=".9" stop-color="#fff"/><stop offset="1" stop-color="#fff"/></linearGradient>'
  s += `<mask id="thm"><rect width="${W}" height="${H}" fill="url(#thg)"/></mask><mask id="tlm"><rect width="${W}" height="${H}" fill="url(#tlg)"/></mask>`
  s += `<clipPath id="tlc"><rect class="tlv" x="0" y="${f1(Y1)}" width="${W}" height="${H}"/></clipPath>`
  s += `<clipPath id="tgc"><rect class="tgv" x="${f1(gx - gw + (K1 / 400) * gw)}" y="${gy - 2}" width="${gw}" height="${gh + 4}"/></clipPath>`
  if (c.wisp) s += `<radialGradient id="twg"><stop offset="0" stop-color="${c.wisp}" stop-opacity=".9"/><stop offset="1" stop-color="${c.wisp}" stop-opacity="0"/></radialGradient>`
  if (c.halftone) {
    RADII.forEach((r, i) => (s += `<pattern id="td${i}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="4" cy="4" r="${r}" fill="${ink(i)}"/></pattern>`))
    RADII.forEach((r, i) => (s += `<pattern id="ts${i}" width="3.4" height="3.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="1.7" cy="1.7" r="${+(r * 0.45).toFixed(2)}" fill="${ink(i)}"/></pattern>`))
  }
  s += '<filter id="tsoft" x="-30%" y="-80%" width="160%" height="260%"><feGaussianBlur stdDeviation="10"/></filter>'
  s += `<clipPath id="tplate"><rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14"/></clipPath></defs>`
  s += '<g clip-path="url(#tplate)">'
  s += `<rect width="${W}" height="${H}" fill="${c.g}"/>`

  // the column
  s += '<g mask="url(#thm)"><g clip-path="url(#tlc)">'
  for (let i = 0; i < 8; i++) s += `<rect x="0" y="${f1(BASE - (i + 1) * bh)}" width="${W}" height="${f1(bh)}" fill="${band(i)}"/>`
  if (c.wisp) {
    // the heat shimmer, as finite drifts through the time this leg is on screen
    ;[[26, 14, 80, 90], [58, 18, 96, 75], [40, 11, 70, 100], [W - 30, 15, 84, 80], [W - 62, 18, 92, 95], [W - 44, 11, 70, 70]].forEach(([x, rx, ry, dist], i) => {
      s += `<ellipse class="tw${i}" cx="${x}" cy="${BASE}" rx="${rx}" ry="${ry}" fill="url(#twg)" opacity="0"/>`
      css += anim(`tw${i}`, [[S0 - 0.4 + i * 0.15, 'transform:translateY(0);opacity:0'], [S0 + 0.8, `transform:translateY(${-dist * 0.3}px);opacity:.5`], [S0 + 2.8, `transform:translateY(${-dist * 0.75}px);opacity:.3`], [S0 + 4.2, `transform:translateY(${-dist}px);opacity:0`]])
    })
  }
  s += '</g></g>'
  // floor and graduations
  s += `<rect x="0" y="${BASE}" width="${W}" height="1" fill="${c.tk}" opacity=".45" mask="url(#tlm)"/>`
  for (let i = 1; i < 9; i++) {
    if (i === 6) continue
    const y = f1(BASE - i * bh)
    s += `<rect x="0" y="${y}" width="9" height="1.2" fill="${c.tk}" opacity=".5"/><rect x="${W - 9}" y="${y}" width="9" height="1.2" fill="${c.tk}" opacity=".5"/>`
  }
  // ghost chat column
  // same geometry as Meniscus's ghost column (400-880), so the two do not double up while they crossfade
  for (const [x, y, w, h, fill] of [[590, 96, 290, 46, c.slab2], [400, 160, 480, 78, c.slab], [400, 250, 480, 30, c.slab], [400, 292, 480, 62, c.slab], [400, 440, 480, 40, c.slab2]]) s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="${fill}" opacity=".96"/>`
  for (const [x, y, w] of [[608, 114, 220], [418, 178, 420], [418, 194, 380], [418, 210, 250], [416, 262, 150], [418, 310, 400], [418, 326, 300], [418, 454, 190]]) s += `<rect x="${x}" y="${y}" width="${w}" height="6" rx="3" fill="${c.ghost}"/>`
  // the 300k isotherm, etched, with cursors that flare once
  s += `<g mask="url(#tlm)"><rect x="0" y="${f1(LINE - 2.5)}" width="${W}" height="5" fill="${c.g}"/><rect x="0" y="${f1(LINE - 1)}" width="${W}" height="2" fill="${c.ln}"/></g>`
  s += `<path class="tcu" d="M0 ${f1(LINE - 10)}L15 ${f1(LINE)}L0 ${f1(LINE + 10)}Z" fill="${c.ln}"/><path class="tcu" d="M${W} ${f1(LINE - 10)}L${W - 15} ${f1(LINE)}L${W} ${f1(LINE + 10)}Z" fill="${c.ln}"/>`
  // spot reticle riding the level, right edge
  const rx0 = W - 56
  s += `<g class="tlv"><path d="M${rx0 - 12} ${f1(Y1 - 7)}v-6h6M${rx0 + 6} ${f1(Y1 - 13)}h6v6M${rx0 + 12} ${f1(Y1 + 7)}v6h-6M${rx0 - 6} ${f1(Y1 + 13)}h-6v-6M${rx0 - 5} ${f1(Y1)}h10" fill="none" stroke="${c.rt}" stroke-width="2"/></g>`

  // the band: gauge at rest, then the alarm
  const [bx, by, bw, bhh] = [276, 544, 728, 58]
  s += `<rect x="${bx}" y="${by}" width="${bw}" height="${bhh}" rx="10" fill="${c.band}" stroke="${c.border}" stroke-width="1.2"/>`
  s += `<g class="ttb"><rect x="${bx}" y="${by}" width="${bw}" height="${bhh}" rx="10" fill="${c.hotwash}" stroke="${c.hotb}" stroke-width="1.6"/></g>`
  const cw = (gw - 14) / 8
  for (let i = 0; i < 8; i++) s += `<rect x="${f1(gx + i * (cw + 2))}" y="${gy}" width="${f1(cw)}" height="${gh}" rx="1.5" fill="none" stroke="${c.unlit}" stroke-width="1"/>`
  s += '<g clip-path="url(#tgc)">'
  for (let i = 0; i < 8; i++) {
    const x = f1(gx + i * (cw + 2))
    s += `<rect x="${x}" y="${gy}" width="${f1(cw)}" height="${gh}" rx="1.5" fill="${band(i, true)}"/>`
    if (c.halftone) s += `<rect x="${x}" y="${gy}" width="${f1(cw)}" height="${gh}" rx="1.5" fill="none" stroke="${ink(i)}" stroke-width="1"/>`
  }
  s += '</g>'
  const lx = gx + 6 * (cw + 2) - 1
  s += `<rect x="${f1(lx - 1.2)}" y="${gy - 5}" width="2.4" height="${gh + 10}" fill="${c.ln}"/>`
  const kw = k => textWidth(`${k}k`, { font: 'monoMedium', size: 19 })
  s += `<g class="tta">${med(`${K0}k`, { size: 19, x: 530, y: 580, fill: c.t1 })}${mono(' · 4k to the line', { size: 19, x: 530 + kw(K0), y: 580, fill: c.t2 })}</g>`
  s += `<g class="ttb" opacity="0">${med(`${K1}k`, { size: 19, x: 530, y: 580, fill: c.t1 })}${mono(' · over the line', { size: 19, x: 530 + kw(K1), y: 580, fill: c.t2 })}</g>`
  // Hand off · $0.15: unlit, then lit, one soft ring as it lights
  const [btx, bty, btw, bth] = [790, 553, 200, 40]
  s += `<rect class="tring" x="${btx - 6}" y="${bty - 6}" width="${btw + 12}" height="${bth + 12}" rx="12" fill="none" stroke="${c.glow}" stroke-width="6" filter="url(#tsoft)" opacity="0"/>`
  s += `<rect x="${btx}" y="${bty}" width="${btw}" height="${bth}" rx="8" fill="none" stroke="${c.unlit}" stroke-width="1.4"/>`
  s += `<rect class="tbl" x="${btx}" y="${bty}" width="${btw}" height="${bth}" rx="8" fill="${c.due}" opacity="0"/>`
  s += med('Hand off · $0.15', { size: 19, x: btx + btw / 2, y: bty + 26, anchor: 'middle', fill: c.t2, cls: 'tlab' })
  s += '</g>'
  // the plate's border and inner hairline, over the leg, in Balance's geometry
  s += `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14" fill="none" stroke="${c.border}"/><rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="8" fill="none" stroke="${c.border}" stroke-opacity=".8"/>`

  return { css, body: s }
}

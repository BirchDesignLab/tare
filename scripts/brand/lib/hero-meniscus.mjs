// Meniscus's leg of the hero: the window is a glass of context. The level rises, call by call, from where Balance left
// it (214k) to the 300k line and rests on it. Ported from round-3/meniscus/hero.js; the liquid is Viridian (round-3
// meniscus-colors), not amber; the type is outlined. 400k at y72, 300k at y184, 0k at y520, plate rx 14, as in Balance.
// Every animation is finite (the source's endless bubbles and wave drift would run forever in a hidden layer).
import { anim, LEG } from './hero-timeline.mjs'
import { textPaths } from './outline.mjs'
import { f1 } from './svg.mjs'

const W = 1280
const H = 640
const TOPY = 72
const BASEY = 520
const SPAN = BASEY - TOPY
const y = k => BASEY - (SPAN * Math.min(k, 400)) / 400
const LY = y(300)

// Viridian, warm (round-3/meniscus-colors/colors.md), with the scene's own glass, glint, tick and red keys.
const PAL = {
  light: {
    glint: '#ffffff', glintOp: 0.55, base: '#a9b7b3', tick: '#55645f', red: '#c4433a',
    l0: '#58cfa8', l1: '#26ad86', l2: '#0f8566', o0: 0.78, o1: 0.66, o2: 0.8, men: '#08573f', hl: '#e3fbf2', ca: '#effdf8',
  },
  dark: {
    glint: '#cfe3e0', glintOp: 0.09, base: '#2a3a3e', tick: '#7c8d89', red: '#e2584c',
    l0: '#4fdcae', l1: '#1fb487', l2: '#0a5c45', o0: 0.7, o1: 0.56, o2: 0.72, men: '#9ff0d2', hl: '#9ff0d2', ca: '#b3f5dd',
  },
}
const UI = {
  light: { plate: '#e4eae8', edge: '#c3ceca', fine: '#9fb0ab', msg: '#f7faf9', user: '#f5fbf8', bar: '#c7d1ce', ink: '#13201d', mut: '#52615c', band: '#f2f6f4', track: '#c9d3d0' },
  dark: { plate: '#0b1315', edge: '#22323a', fine: '#3a4c50', msg: '#142023', user: '#1b2a27', bar: '#2c3c40', ink: '#e6efed', mut: '#8d9d99', band: '#121d20', track: '#2c3b3f' },
}

// The level over time: [seconds, k]. It starts at 214k, where Balance left it, and takes three calls to 296k; then it
// creeps up onto the line. Each pour overshoots a little and settles.
const POURS = [[5.5, 240], [6.7, 268], [7.9, 296]]
const CREEP = [9.0, 300]
const pourKeys = () => {
  const K = [[0, 214]]
  let prev = 214
  for (const [t, v] of POURS) {
    K.push([t, prev], [t + 0.45, v + (v - prev) * 0.06], [t + 0.75, v - 2], [t + 0.95, v])
    prev = v
  }
  K.push([CREEP[0], prev], [CREEP[0] + 0.45, CREEP[1]])

  return K
}

export const meniscusLeg = P0 => {
  const mode = P0.mode
  const L = PAL[mode]
  const U = UI[mode]
  const tx = (str, o) => textPaths(str, { font: 'monoMedium', ...o })
  const K = pourKeys()
  const ty = k => f1(((300 - k) * SPAN) / 400)
  const lineAt = CREEP[0] + 0.1
  let css = ''
  css += anim('mlv', K.map(([t, k]) => [t, `transform:translateY(${ty(k)}px)`]), 'cubic-bezier(.35,0,.25,1)')
  css += `.mhb{transform-box:fill-box;transform-origin:0 0}${anim('mhb', K.map(([t, k]) => [t, `transform:scaleX(${(Math.max(k, 0.5) / 300).toFixed(4)})`]), 'cubic-bezier(.35,0,.25,1)')}`
  css += anim('met', [[lineAt, 'stroke-opacity:.55;stroke-width:1.6px'], [lineAt + 0.5, 'stroke-opacity:1;stroke-width:2.6px']], 'ease-out')
  css += anim('mgw', [[lineAt, 'opacity:0'], [lineAt + 0.5, 'opacity:1']], 'ease-out')
  const [t0, t1] = [LEG.meniscusIn[0], LEG.meniscusOut]
  css += anim('mdr', [[t0, 'transform:translateX(0)'], [t1, 'transform:translateX(-120px)']])
  // readouts ride the surface; each shows from its pour until the next one starts
  const R = [[214, 0], ...POURS.map(([t, v]) => [v, t + 0.3])]
  R.forEach(([, a], i) => {
    const b = i < R.length - 1 ? R[i + 1][1] - 0.3 + 0.05 : null
    css += anim(`mr${i}`, [...(i === 0 ? [[0, 'opacity:1']] : [[a - 0.1, 'opacity:0'], [a, 'opacity:1']]), ...(b === null ? [] : [[b - 0.1, 'opacity:1'], [b, 'opacity:0']])])
  })
  // bubbles drift up through the window of time this leg is on screen, then stop
  const BUB = [[70, 470, 3, 150], [128, 430, 2, 120], [186, 500, 3, 170], [1092, 480, 3, 140], [1160, 445, 2, 110]]
  BUB.forEach(([, , , dist], i) => {
    css += anim(`mb${i}`, [[t0, 'transform:translateY(0);opacity:0'], [t0 + 1.4, 'transform:translateY(0);opacity:.55'], [t1 - 1.5, `transform:translateY(${-dist * 0.7}px);opacity:.4`], [t1 + 0.5, `transform:translateY(${-dist}px);opacity:0`]])
  })

  let s = ''
  s += `<defs><clipPath id="mgc"><rect x="10" y="10" width="${W - 20}" height="${BASEY - 10}" rx="8"/></clipPath>`
  s += `<linearGradient id="mlq" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${L.l0}" stop-opacity="${L.o0}"/><stop offset=".04" stop-color="${L.l1}" stop-opacity="${L.o1}"/><stop offset=".5" stop-color="${L.l2}" stop-opacity="${L.o2}"/><stop offset="1" stop-color="${L.l2}" stop-opacity="${L.o2}"/></linearGradient>`
  s += `<linearGradient id="mgx" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff"/><stop offset=".24" stop-color="#fff"/><stop offset=".33" stop-color="#fff" stop-opacity=".16"/><stop offset=".67" stop-color="#fff" stop-opacity=".16"/><stop offset=".76" stop-color="#fff"/><stop offset="1" stop-color="#fff"/></linearGradient>`
  s += `<mask id="mgm" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#mgx)"/></mask>`
  s += `<radialGradient id="mcg"><stop offset="0" stop-color="${L.ca}" stop-opacity=".5"/><stop offset="1" stop-color="${L.ca}" stop-opacity="0"/></radialGradient>`
  s += `<radialGradient id="mlg" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${L.red}" stop-opacity=".35"/><stop offset="1" stop-color="${L.red}" stop-opacity="0"/></radialGradient></defs>`
  // the plate: Balance's geometry (outer rect, inner hairline), this look's colours
  s += `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14" fill="${U.plate}" stroke="${U.edge}"/><rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="8" fill="none" stroke="${U.fine}" stroke-opacity=".32"/>`
  s += `<rect x="22" y="${TOPY}" width="3" height="${SPAN}" rx="1.5" fill="${L.glint}" fill-opacity="${L.glintOp}"/><rect x="30" y="${TOPY}" width="1" height="${SPAN}" fill="${L.glint}" fill-opacity="${L.glintOp}"/>`

  // liquid: one group, clipped to the glass, loud in the gutters
  let wave = 'M0 0'
  for (let i = 0; i < 70; i++) wave += `q10 ${i % 2 ? 2.4 : -2.4} 20 0`
  s += '<g clip-path="url(#mgc)"><g mask="url(#mgm)"><g class="mlv">'
  s += `<rect x="0" y="${LY}" width="${W}" height="${H}" fill="url(#mlq)"/>`
  s += `<ellipse cx="150" cy="${LY + 110}" rx="120" ry="34" fill="url(#mcg)"/><ellipse cx="1120" cy="${LY + 190}" rx="110" ry="30" fill="url(#mcg)"/>`
  BUB.forEach(([cx, cy, r], j) => {
    s += `<circle class="mb${j}" cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${L.men}" stroke-width="1.3" opacity="0"/>`
  })
  s += `<rect x="0" y="${LY}" width="${W}" height="3" fill="${L.hl}" opacity=".55"/>`
  s += `<g transform="translate(0 ${LY})"><path class="mdr" d="${wave}" fill="none" stroke="${L.men}" stroke-width="1.8"/></g>`
  s += '</g>'
  // the 300k line, etched; it brightens as the level reaches it
  s += `<line class="met" x1="0" x2="${W}" y1="${LY}" y2="${LY}" stroke="${L.red}" stroke-width="1.6" stroke-opacity=".55" stroke-dasharray="10 6"/>`
  s += '</g></g>'
  s += `<ellipse class="mgw" cx="1196" cy="${LY}" rx="70" ry="16" fill="url(#mlg)" opacity="0"/>`

  // glass base and the quiet foot
  s += `<line x1="10" x2="${W - 10}" y1="${BASEY}" y2="${BASEY}" stroke="${L.base}" stroke-width="1.5"/><line x1="10" x2="${W - 10}" y1="${BASEY + 5}" y2="${BASEY + 5}" stroke="${L.base}" stroke-opacity=".5"/>`

  // the app's column, ghosted: words never drawn, only their shapes
  const cx = 400
  const cw = 480
  const msg = (x, yy, w, h, fill, lines) => {
    let t = `<rect x="${x}" y="${yy}" width="${w}" height="${h}" rx="12" fill="${fill}" fill-opacity=".94" stroke="${U.edge}"/>`
    lines.forEach((lw, j) => (t += `<rect x="${x + 18}" y="${yy + 18 + j * 16}" width="${lw}" height="6" rx="3" fill="${U.bar}"/>`))

    return t
  }
  s += msg(cx + 190, 96, 290, 46, U.user, [220])
  s += msg(cx, 160, cw, 78, U.msg, [420, 380, 250])
  s += `<rect x="${cx}" y="250" width="${cw}" height="30" rx="8" fill="${U.msg}" fill-opacity=".94" stroke="${U.edge}"/><rect x="${cx + 16}" y="262" width="150" height="6" rx="3" fill="${U.bar}"/><rect x="${cx + cw - 70}" y="259" width="54" height="12" rx="6" fill="none" stroke="${U.mut}" stroke-opacity=".6"/>`
  s += msg(cx, 292, cw, 62, U.msg, [400, 300])
  // band at rest: the hairline on the shared scale
  const by = 440
  const gx = cx + 20
  const hx = v => gx + ((cw - 40) * v) / 400
  s += `<rect x="${cx}" y="${by}" width="${cw}" height="40" rx="10" fill="${U.band}" fill-opacity=".96" stroke="${U.edge}"/><rect x="${gx}" y="${by + 14}" width="190" height="6" rx="3" fill="${U.bar}"/>`
  s += `<rect x="${gx}" y="${by + 28}" width="${cw - 40}" height="2" rx="1" fill="${U.track}"/>`
  s += `<rect class="mhb" x="${gx}" y="${by + 28}" width="${f1(hx(300) - gx)}" height="2" rx="1" fill="${U.ink}"/>`
  s += `<rect x="${f1(hx(300) - 0.8)}" y="${by + 23}" width="1.6" height="12" fill="${L.red}"/>`
  // message box in the foot
  s += `<rect x="${cx}" y="${BASEY + 22}" width="${cw}" height="66" rx="14" fill="${U.msg}" stroke="${U.edge}"/><rect x="${cx + 18}" y="${BASEY + 42}" width="160" height="6" rx="3" fill="${U.bar}"/>`

  // graduations, right: every 50k, only 300k labelled
  const rx = W - 48
  s += `<line x1="${rx}" x2="${rx}" y1="${TOPY}" y2="${BASEY}" stroke="${L.tick}" stroke-opacity=".5"/>`
  for (let t = 0; t <= 400; t += 50) {
    const yy = f1(y(t))
    if (t === 300) s += `<line x1="${rx - 56}" x2="${rx}" y1="${yy}" y2="${yy}" stroke="${L.red}" stroke-width="3"/>`
    else s += `<line x1="${rx - (t % 100 ? 14 : 26)}" x2="${rx}" y1="${yy}" y2="${yy}" stroke="${L.tick}" stroke-width="1.5"/>`
  }
  s += tx('300k', { size: 20, x: rx - 4, y: LY - 12, anchor: 'end', fill: L.red })
  s += `<path d="M${rx - 12} ${TOPY - 14}l8 -8l8 8" fill="none" stroke="${L.tick}" stroke-opacity=".5" stroke-width="1.5"/>`
  // the level notch and its readout ride the surface
  s += `<g class="mlv"><path d="M${rx + 18} ${LY}l-14 -8v16z" fill="${L.men}"/>`
  R.forEach(([v], j) => {
    s += tx(`${v}k`, { size: 20, x: rx - 66, y: LY - 10, anchor: 'end', fill: U.ink, cls: `mr${j}`, opacity: 0 })
  })
  s += '</g>'

  return { css, body: s }
}

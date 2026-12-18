// 18 engraved glyphs in one bezel: a ring, four ticks, one drawing. Engraving ink plus one accent (brass). 1.6 stroke, round caps. Drawn on a 48-unit grid.
import { arc, f1, pol, SV } from './svg.mjs'

const dial = (I, A, needle, extra = '') => {
  let s = `<path d="${arc(24, 27, 12, -120, 120)}" stroke="${I}"/>`
  for (let k = -120; k <= 120; k += 40) {
    const p0 = pol(24, 27, 12, k)
    const p1 = pol(24, 27, 8.6, k)
    s += `<line x1="${f1(p0[0])}" y1="${f1(p0[1])}" x2="${f1(p1[0])}" y2="${f1(p1[1])}" stroke="${I}" stroke-width="1.1"/>`
  }
  const p = pol(24, 27, 11, needle)

  return `${s}<line x1="24" y1="27" x2="${f1(p[0])}" y2="${f1(p[1])}" stroke="${A}" stroke-width="2.1"/><circle cx="24" cy="27" r="2.3" fill="${A}" stroke="none"/>${extra}`
}

const GLYPH = {
  'usage-meter': (I, A) => dial(I, A, 38),
  'lean-gate': (I, A) => `<path d="M24 17v16M18.5 33h11" stroke="${I}"/><path d="M12 20.5L36 15.5" stroke="${A}" stroke-width="2"/><path d="M12 20.5l-3 6.5M12 20.5l3 6.5M36 15.5l-3 6.5M36 15.5l3 6.5" stroke="${I}" stroke-width="1"/><path d="M8.5 27h7a3.5 2 0 0 1-7 0zM32.5 22h7a3.5 2 0 0 1-7 0z" stroke="${I}" stroke-width="1.2"/><circle cx="24" cy="18" r="1.7" fill="${A}" stroke="none"/>`,
  'tiering-guard': (I, A) => `<path d="M15 33h20M18 27h14M21 21h8M24.5 15v3" stroke="${I}"/><path d="M10.5 24l4.5 3-4.5 3z" fill="${A}" stroke="none"/>`,
  sessions: (I, A) => `<circle cx="14" cy="26" r="3.2" stroke="${I}"/><circle cx="24" cy="26" r="3.2" fill="${A}" stroke="${A}"/><circle cx="34" cy="26" r="3.2" stroke="${I}"/><path d="M19.5 18.5a6.5 6.5 0 0 1 9 0M17 15.5a10 10 0 0 1 14 0" stroke="${A}" stroke-width="1.3"/>`,
  look: (I, A) => `<rect x="12" y="14" width="24" height="20" rx="2.5" stroke="${I}"/><path d="M12 27c4-3 8 3 12 0s8 3 12 0" stroke="${I}"/><circle cx="29" cy="20.5" r="2.4" fill="${A}" stroke="none"/>`,
  feedback: (I, A) => `<path d="M13 14h22v16H25l-6 6v-6h-6z" stroke="${I}"/><path d="M18 20h12M18 25h7" stroke="${A}"/>`,
  radar: (I, A) => `<path d="M14 34h20M14 34V14" stroke="${I}" stroke-width="1"/><path d="M14 27A7 7 0 0 1 21 34M14 21A13 13 0 0 1 27 34M14 15A19 19 0 0 1 33 34" stroke="${I}"/><path d="M14 34L29 19" stroke="${A}" stroke-width="2"/><circle cx="25.5" cy="26" r="1.9" fill="${A}" stroke="none"/>`,
  turf: (I, A) => `<path d="M17 13v22M11 35h22" stroke="${I}"/><path d="M17 14.5L33 18.5L17 23z" stroke="${A}" stroke-width="1.8"/>`,
  fanout: (I, A) => `<circle cx="14" cy="24" r="3" fill="${A}" stroke="${A}"/><path d="M17 24L30.5 15.5M17 24h13.5M17 24L30.5 32.5" stroke="${I}"/><circle cx="33" cy="15" r="2.5" stroke="${I}"/><circle cx="33" cy="24" r="2.5" stroke="${I}"/><circle cx="33" cy="33" r="2.5" stroke="${I}"/>`,
  papercut: (I, A) => `<path d="M16 13h11l6 6v16H16z" stroke="${I}"/><path d="M27 13v6h6" stroke="${I}" stroke-width="1.2"/><path d="M16 21.5l3.5 2.5-3.5 2.5" stroke="${A}" stroke-width="2"/><path d="M22 29h7" stroke="${I}" stroke-width="1"/>`,
  checks: (I, A) => `<rect x="14" y="14" width="20" height="20" rx="3" stroke="${I}"/><path d="M19 24.5l3.5 3.5 7-8" stroke="${A}" stroke-width="2.2"/>`,
  'shadow-undo': (I, A) => `<path d="M19 21h8a7 7 0 0 1 0 14h-9" stroke="${I}" stroke-opacity=".35" transform="translate(2 2)"/><path d="M19 19h8a7 7 0 0 1 0 14h-9" stroke="${I}"/><path d="M23 15l-4 4 4 4" stroke="${A}" stroke-width="2"/>`,
  condense: (I, A) => `<path d="M13 14h22M13 18.5h22M13 29.5h22M13 34h22" stroke="${I}"/><circle cx="18.5" cy="24" r="1.4" fill="${A}" stroke="none"/><circle cx="24" cy="24" r="1.4" fill="${A}" stroke="none"/><circle cx="29.5" cy="24" r="1.4" fill="${A}" stroke="none"/>`,
  handoff: (I, A) => `<rect x="10.5" y="20" width="10" height="13" rx="2" stroke="${I}"/><rect x="27.5" y="20" width="10" height="13" rx="2" stroke="${I}"/><path d="M15.5 17C18 11 30 11 32.5 17" stroke="${A}" stroke-width="1.9"/><path d="M28.8 15.6l3.7 1.4 1.1-3.8" stroke="${A}" stroke-width="1.9"/>`,
  'inbox-batcher': (I, A) => `<path d="M11.5 27l3 7.5h19l3-7.5M11.5 27h7l2 3h7l2-3h7" stroke="${I}"/><rect x="16" y="12.5" width="16" height="10" rx="1" stroke="${A}" stroke-width="1.7"/><path d="M16 12.5l8 6 8-6" stroke="${A}" stroke-width="1.4"/>`,
  board: (I, A) => `<rect x="12" y="13" width="24" height="17" rx="1.5" stroke="${I}"/><path d="M16 30l-2 6M32 30l2 6" stroke="${I}"/><path d="M16 19h9M16 23h13M16 27h7" stroke="${I}" stroke-width="1" stroke-opacity=".7"/><circle cx="31" cy="18" r="2.2" fill="${A}" stroke="none"/>`,
  'fleet-skills': (I, A) => `<circle cx="24" cy="15" r="4" stroke="${A}" stroke-width="2"/><path d="M24 19L14.5 29.5M24 19v10.5M24 19L33.5 29.5" stroke="${I}" stroke-width="1.2"/><circle cx="14" cy="32" r="2.6" stroke="${I}"/><circle cx="24" cy="32" r="2.6" stroke="${I}"/><circle cx="34" cy="32" r="2.6" stroke="${I}"/>`,
  sdd: (I, A) => `<path d="${arc(24, 24, 10, 8, 352)}" stroke="${I}"/><path d="M22 11l3.2 3-3.4 2.8" stroke="${I}" stroke-width="1.3"/><circle cx="34" cy="24" r="2.3" fill="${A}" stroke="none"/><circle cx="24" cy="34" r="2.3" fill="${A}" stroke="none" fill-opacity=".55"/><circle cx="14" cy="24" r="2.3" fill="${A}" stroke="none" fill-opacity=".3"/>`,
  'check-and-doctor': (I, A) => `<circle cx="24" cy="24" r="9" stroke="${I}"/><path d="M24 11v6M24 31v6M11 24h6M31 24h6" stroke="${I}"/><path d="M20.5 24.5l2.5 2.5 5-5" stroke="${A}" stroke-width="2"/>`,
}

/** The glyph in its bezel, as a group on a 48-unit grid. */
export const glyph = (id, P) => {
  if (!GLYPH[id]) throw new Error(`no glyph for ${id}`)
  const ticks = [0, 90, 180, 270]
    .map(a => {
      const p0 = pol(24, 24, 21.5, a)
      const p1 = pol(24, 24, 19.3, a)

      return `<line x1="${f1(p0[0])}" y1="${f1(p0[1])}" x2="${f1(p1[0])}" y2="${f1(p1[1])}" stroke="${P.ink}" stroke-width="1"/>`
    })
    .join('')

  return `<g fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6"><circle cx="24" cy="24" r="21.5" stroke="${P.fine}" stroke-opacity=".85" stroke-width="1"/>${ticks}${GLYPH[id](P.ink, P.acc)}</g>`
}

/** A standalone icon file: 48x48, shown at 40 in the README tables, on its own dark plate so it reads as a tile on a white page. */
export const icon = (id, P) => SV(48, 48, `<rect x=".5" y=".5" width="47" height="47" rx="10" fill="${P.bg}" stroke="${P.line}"/>${glyph(id, P)}`, `${id} icon`)

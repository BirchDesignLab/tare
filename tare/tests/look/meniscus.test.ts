// Meniscus's own parts: its colors through makeColors (Viridian), its sound, its message colors, and its scene for every
// state. The contract suite (themes.test.ts) runs Meniscus too; this file checks what is Meniscus's alone.

import { describe, expect, test } from 'claude-code/testing'

import { checkColors, makeColors } from '../../hooks/features/look/make-colors.js'
import { altText } from '../../hooks/features/look/text'
import { meniscus } from '../../hooks/features/look/themes/meniscus/index'
import { DEFINITION, INK } from '../../hooks/features/look/themes/meniscus/palette'
import { BASE, LINE_Y, TOP, buildScene, frostStep, yOf } from '../../hooks/features/look/themes/meniscus/scene'
import { EMPTY_STATE } from '../../hooks/features/look/types'
import type { LookState } from '../../hooks/features/look/types'

const STATES: Record<string, LookState> = {
  calm: EMPTY_STATE,
  warm: { ...EMPTY_STATE, ctx: 214_000, minutesToCold: 38, coldAt: 1 },
  warmUnknown: { ...EMPTY_STATE, ctx: 214_000 },
  cooling10: { ...EMPTY_STATE, ctx: 250_000, warmth: 'cooling', minutesToCold: 10, coldAt: 1 },
  cooling7: { ...EMPTY_STATE, ctx: 250_000, warmth: 'cooling', minutesToCold: 7, coldAt: 1 },
  cooling5: { ...EMPTY_STATE, ctx: 250_000, warmth: 'cooling', minutesToCold: 5, coldAt: 1 },
  cooling2: { ...EMPTY_STATE, ctx: 250_000, warmth: 'cooling', minutesToCold: 2, coldAt: 1 },
  cold: { ...EMPTY_STATE, ctx: 120_000, warmth: 'cold', minutesToCold: 0, coldAt: 1 },
  atLine: { ...EMPTY_STATE, ctx: 300_000, minutesToCold: 20, coldAt: 1 },
  over: { ...EMPTY_STATE, ctx: 332_000, over: true, warmth: 'cooling', minutesToCold: 3, coldAt: 1 },
  overWarm: { ...EMPTY_STATE, ctx: 380_000, over: true, minutesToCold: 40, coldAt: 1 },
  overCold: { ...EMPTY_STATE, ctx: 410_000, over: true, warmth: 'cold', minutesToCold: 0, coldAt: 1 },
  empty: { ...EMPTY_STATE, ctx: 0, minutesToCold: 50, coldAt: 1 },
  light: { ...EMPTY_STATE, ctx: 90_000, mode: 'light', minutesToCold: 50, coldAt: 1 },
}

const sourceOf = (state: LookState): string => {
  const node = meniscus.backdrop(state, 'desktop')
  if (node.type !== 'Svg') throw new Error('not an Svg')

  return node.props.source
}

/**
 * The length the engine's rewrite gives a scene (look.md, "Length"): `<rect/>` becomes `<rect></rect>` and a CSS `#rrggbb`
 * becomes `rgb(r, g, b)`. Attribute colors stay as they are.
 */
const rewritten = (source: string): number => {
  const expanded = source.replace(/<([a-zA-Z]+)([^<>]*?)\/>/g, (_m, tag: string, rest: string) => `<${tag}${rest}></${tag}>`)

  return expanded.replace(/(<style>)([\s\S]*?)(<\/style>)/, (_m, open: string, css: string, close: string) =>
    open + css.replace(/#([0-9a-f]{6})\b/gi, (_c, hex: string) => `rgb(${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)})`) + close
  ).length
}

/** The reach of the frost in a corner (a 1000 unit box), 0 when there is none. */
const frost = (state: LookState): number => Number(/<rect width="(\d+)" height="\d+" fill="url\(#fl\)"/.exec(sourceOf(state))?.[1] ?? 0)

describe('colors', () => {
  test('makeColors has no problems that stop Desktop painting, and the sets pass checkColors', () => {
    const { theme, problems } = makeColors(DEFINITION)
    expect(problems.filter(p => p.startsWith("Desktop won't paint"))).toEqual([])
    expect(checkColors(theme).filter(p => p.startsWith("Desktop won't paint"))).toEqual([])
  })

  test('themeArgs gives that theme in every state: the scene named meniscus, frosted panels, a style, the message colors', () => {
    for (const [name, state] of Object.entries(STATES)) {
      const args = meniscus.themeArgs(state)
      expect(checkColors(args.colors).filter(p => p.startsWith("Desktop won't paint")), name).toEqual([])
      expect(args.backdrop, name).toEqual({ scene: 'meniscus', glass: { blur: 18, opacity: 0.74 } })
      expect(args.style, name).toBeDefined()
      expect(args.colors?.inputs.light?.['bg-user-message'], name).toBe('#f5fbf8')
      expect(args.colors?.inputs.dark?.['bg-user-message'], name).toBe('#1b2a27')
    }
  })

  test('Viridian: the accent is steel blue and success leaf green, so the green belongs to the liquid alone', () => {
    expect(DEFINITION.roles.accent).toBe('#3a679e')
    expect(DEFINITION.roles.success).toBe('#4c8a3a')
    expect(DEFINITION.roles.warning).toBe('#b7780f')
    expect(meniscus.palette('light').accent).toBe('#3a679e')
  })

  test('the liquid is the design sheet\'s Viridian, per state and mode, and the red layer above the line is the heavier one', () => {
    expect(INK.light.warm).toMatchObject({ l0: '#58cfa8', l1: '#26ad86', l2: '#0f8566', men: '#08573f', hl: '#e3fbf2', ca: '#effdf8' })
    expect(INK.light.cooling).toMatchObject({ l0: '#b2c9c0', l1: '#98b2a9', l2: '#79938a' })
    expect(INK.light.cold).toMatchObject({ l0: '#bcdaea', l1: '#a0c8df', l2: '#7fb0cd' })
    expect(INK.dark.warm).toMatchObject({ l0: '#4fdcae', l1: '#1fb487', l2: '#0a5c45', o0: 0.7, o1: 0.56, o2: 0.72 })
    expect(INK.dark.cooling).toMatchObject({ l0: '#a7bdb5', l1: '#829891', l2: '#435550' })
    expect(INK.dark.cold).toMatchObject({ l0: '#93c2dc', l1: '#6c9dbd', l2: '#3c6079' })
    expect([INK.light.over, INK.light.overOp, INK.dark.over, INK.dark.overOp]).toEqual(['#c9463c', 0.8, '#e2584c', 0.66])
    const source = sourceOf(STATES.warm as LookState)
    expect(source).toContain('stop-color:#26ad86')
    expect(source).toContain('stop-color:#1fb487')
    // no amber left anywhere in the scene
    for (const name of Object.keys(STATES)) expect(sourceOf(STATES[name] as LookState), name).not.toMatch(/#f3bb5a|#e59d33|#cf8420|#f2b04e|#d98f2b|#cdbd98|#d6c4a3/i)
  })
})

describe('sound', () => {
  test('ambience while the cache is warm or cooling, silence once it is cold; the cues stay', () => {
    for (const name of ['calm', 'warm', 'cooling7', 'over']) expect(meniscus.themeArgs(STATES[name] as LookState).sound?.ambience, name).toBeDefined()
    for (const name of ['cold', 'overCold']) expect(meniscus.themeArgs(STATES[name] as LookState).sound?.ambience, name).toBeUndefined()
    const cold = meniscus.themeArgs(STATES.cold as LookState).sound
    expect(Object.keys(cold?.cues ?? {}).sort()).toEqual(['ask', 'click', 'compact', 'done', 'error', 'send', 'tool'])
  })

  test('no drone past the line: crossing it changes nothing in the room', () => {
    expect(meniscus.themeArgs(STATES.overWarm as LookState).sound).toEqual(meniscus.themeArgs(STATES.warm as LookState).sound)
    const drones = (meniscus.themeArgs(STATES.warm as LookState).sound?.ambience?.layers ?? []).filter(l => 'drone' in l && l.drone)
    expect(drones).toHaveLength(2)
    expect(JSON.stringify(drones)).not.toContain('tremolo')
  })
})

describe('the scene', () => {
  test('every state renders one Svg under the limit even after the engine\'s rewrite, with no picture, link, crop, script or font', () => {
    const lengths: Record<string, number> = {}
    for (const [name, state] of Object.entries(STATES)) {
      for (const surface of ['desktop', 'mobile'] as const) {
        const node = meniscus.backdrop(state, surface)
        expect(node.type, name).toBe('Svg')
        if (node.type !== 'Svg') continue
        const { source, alt } = node.props
        lengths[name] = rewritten(source)
        expect(source.startsWith('<svg'), name).toBe(true)
        expect(rewritten(source), name).toBeLessThan(55_000)
        expect(source, name).not.toMatch(/slice|<image|href|<script|<foreignObject|<!\[CDATA\[|@font-face|<!--|&/i)
        expect(source, name).not.toMatch(/=[^"'\s>]/)
        expect(alt, name).toBe(altText(state))
        expect(alt, name).toMatch(/\d+k/)
      }
    }
    // the largest state after the rewrite, for the report (the design's own is 17k before it)
    expect(Math.max(...Object.values(lengths))).toBeLessThan(30_000)
  })

  test('the root has no viewBox and fills its box; every pinned corner is a nested svg that keeps its whole art', () => {
    const source = sourceOf(STATES.cooling2 as LookState)
    expect(source.slice(0, source.indexOf('>'))).not.toContain('viewBox')
    expect(source).toContain('width="100%" height="100%"')
    const pinned = source.match(/preserveAspectRatio="x(Min|Max)Y(Min|Mid) meet"/g) ?? []
    expect(pinned).toHaveLength(3) // frost left, frost right, graduations
    expect(source.match(/preserveAspectRatio="[^"]*"/g)?.every(p => p.endsWith(' meet"') || p === 'preserveAspectRatio="none"')).toBe(true)
  })

  test('the level sits on the shared scale: 400k at 6%, 0k at 82%, the 300k etch at 25%', () => {
    expect(yOf(400)).toBe(TOP)
    expect(yOf(0)).toBe(BASE)
    expect(TOP).toBe(6)
    expect(BASE).toBe(82)
    expect(LINE_Y).toBe(25)
    expect(yOf(900)).toBe(TOP) // past 400k it is full to the brim
    const source = sourceOf(STATES.warm as LookState)
    expect(source).toContain('<line class="rd" x1="0" x2="100%" y1="25%" y2="25%"')
    expect(source).toContain(`<rect y="${Math.round(yOf(214) * 100) / 100}%" width="100%"`)
    expect(source).toContain('<line class="bs" x1="0" x2="100%" y1="82%" y2="82%"')
  })

  test('liquid is strong in the gutters and about 15% under the chat column; the graduations are pinned right, 300k alone labelled', () => {
    const source = sourceOf(STATES.warm as LookState)
    expect(source).toContain('<stop offset=".38" stop-color="#fff" stop-opacity=".16"/><stop offset=".62" stop-color="#fff" stop-opacity=".16"/>')
    expect(source).toContain('viewBox="0 0 64 1000" preserveAspectRatio="xMaxYMid meet"')
    expect(source.match(/<text /g)).toHaveLength(1)
    expect(source).toContain('>300k</text>')
    // graduations every 50k: nine marks, and the one red etch
    const ticks = source.slice(source.indexOf('viewBox="0 0 64 1000"')).match(/<line class="(tk|rd)"/g) ?? []
    expect(ticks).toHaveLength(1 + 9)
  })

  test('past the line: red and hatched above the etch; at it, not yet; over 400k the chevron is lit', () => {
    expect(sourceOf(STATES.over as LookState)).toContain('class="ov"')
    expect(sourceOf(STATES.over as LookState)).toContain('fill="url(#hz)"')
    expect(sourceOf(STATES.atLine as LookState)).not.toContain('class="ov"')
    expect(sourceOf(STATES.warm as LookState)).not.toContain('url(#hz)')
    expect(sourceOf(STATES.over as LookState)).not.toContain('stroke-width="2.4" stroke-opacity="1"')
    expect(sourceOf(STATES.overCold as LookState)).toContain('stroke-width="2.4" stroke-opacity="1"')
  })

  test('warmth: bubbles and a 26 s drift while warm, two bubbles and 44 s cooling, a still surface cold', () => {
    const count = (s: string) => (s.match(/<circle class="b /g) ?? []).length
    const warm = sourceOf(STATES.warm as LookState)
    expect(count(warm)).toBe(6)
    expect(warm).toContain('.dr{animation:dr 26s linear infinite}')
    const cooling = sourceOf(STATES.cooling7 as LookState)
    expect(count(cooling)).toBe(2)
    expect(cooling).toContain('.dr{animation:dr 44s linear infinite}')
    const cold = sourceOf(STATES.cold as LookState)
    expect(count(cold)).toBe(0)
    expect(cold).not.toContain('animation:dr')
    expect(cold).not.toContain('animation:ca')
  })

  test('frost grows from the top as cold nears (10, 5 and 2 minutes left of the 10) and is full when cold', () => {
    expect(frost(STATES.warm as LookState)).toBe(0)
    expect(frost(STATES.cooling10 as LookState)).toBe(260)
    expect(frost(STATES.cooling7 as LookState)).toBe(260)
    expect(frost(STATES.cooling5 as LookState)).toBe(380)
    expect(frost(STATES.cooling2 as LookState)).toBe(500)
    expect(frost(STATES.cold as LookState)).toBe(640)
  })

  test('the cooling window comes from the state: a 5m cache cools for its last 2 minutes, and the frost keeps the same proportions', () => {
    expect([10, 7, 5, 3, 2, 1].map(m => frostStep('cooling', m, 10))).toEqual([1, 1, 2, 2, 3, 3])
    expect([2, 1].map(m => frostStep('cooling', m, 2))).toEqual([1, 3])
    const short = { ...(STATES.cooling7 as LookState), minutesToCold: 1, coolingMs: 120_000 } as LookState
    expect(sourceOf(short)).toBe(buildScene({ k: 250, warmth: 'cooling', mins: 1, window: 2 }))
    expect(frost(short)).toBe(500)
    // without it, a 1h cache's 10 minutes
    expect(sourceOf({ ...short, coolingMs: undefined } as LookState)).toBe(buildScene({ k: 250, warmth: 'cooling', mins: 1, window: 10 }))
  })

  test('the colors follow the app mode in CSS, whatever mode the state names; reduced motion shows the finished frame', () => {
    const source = sourceOf(STATES.warm as LookState)
    expect(source).toContain('@media (prefers-color-scheme:dark)')
    expect(sourceOf({ ...(STATES.warm as LookState), mode: 'light' })).toBe(source)
    expect(source).toContain('@media (prefers-reduced-motion:reduce){.dr,.ca,.b{animation:none}}')
  })

  test('motion is slow: every animation runs 20 s or more', () => {
    for (const name of ['warm', 'cooling7', 'over', 'overWarm']) {
      const source = sourceOf(STATES[name] as LookState)
      const durations = [...source.matchAll(/animation:\w+ (\d+)s/g)].map(m => Number(m[1]))
      expect(durations.length, name).toBeGreaterThan(0)
      expect(Math.min(...durations), name).toBeGreaterThanOrEqual(20)
    }
  })

  test('the foot is flat: nothing is drawn below the glass base but the base itself', () => {
    const source = sourceOf(STATES.warm as LookState)
    const ys = [...source.matchAll(/ cy="([\d.]+)%"/g)].map(m => Number(m[1]))
    expect(Math.max(...ys)).toBeLessThan(BASE)
  })

  test('a new state changes the scene, the same state does not', () => {
    expect(sourceOf(STATES.warm as LookState)).toBe(sourceOf(STATES.warm as LookState))
    expect(sourceOf(STATES.warm as LookState)).not.toBe(sourceOf(STATES.over as LookState))
    expect(sourceOf(STATES.warm as LookState)).not.toBe(sourceOf(STATES.cold as LookState))
  })

  test('the alt says the number', () => {
    const alt = (name: string) => {
      const node = meniscus.backdrop(STATES[name] as LookState, 'desktop')

      return node.type === 'Svg' ? node.props.alt : ''
    }
    expect(alt('warm')).toContain('214k of 300k')
    expect(alt('over')).toContain('332k')
    expect(alt('over')).toContain('past the 300k line')
  })
})

describe('the specimen label', () => {
  type Vector = { viewBox: number; slice: readonly [number, number, number, number]; paths: { d: string; color: string; strokeWidth?: number }[] }
  const vector = (): Vector => {
    const user = meniscus.themeArgs(STATES.warm as LookState).style?.UserMessage as { fill?: { vector: Vector } }

    return user.fill?.vector as Vector
  }

  test('its stretched middle has width: the insets leave a column and a row to stretch', () => {
    const { viewBox, slice } = vector()
    const [top, right, bottom, left] = slice
    expect(viewBox - left - right).toBeGreaterThan(0)
    expect(viewBox - top - bottom).toBeGreaterThan(0)
  })

  test('each ornament sits in its corner: the band in the left column, the ticks in the top right, none in the middle', () => {
    const { viewBox, slice, paths } = vector()
    const [top, right, , left] = slice
    const band = paths.find(p => p.color === '#26a482')
    // the band's horizontal runs (H) all end inside the left column
    const runs = [...(band?.d.matchAll(/H(\d+(\.\d+)?)/g) ?? [])].map(m => Number(m[1]))
    expect(runs.length).toBeGreaterThan(0)
    expect(Math.max(...runs)).toBeLessThanOrEqual(left)
    // the ticks: x in the right column, y in the top row (each tick is `M x y V y2`)
    const ticks = paths.find(p => p.color === 'border-stronger')
    const all = (ticks?.d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
    const xsOf = all.filter((_, i) => i % 3 === 0)
    const ysOf = all.filter((_, i) => i % 3 !== 0)
    expect(Math.min(...xsOf)).toBeGreaterThanOrEqual(viewBox - right)
    expect(Math.max(...ysOf)).toBeLessThanOrEqual(top)
  })

  test('the band is Viridian itself, a mid tone that reads on both modes', () => {
    expect(vector().paths.some(p => p.color === '#26a482')).toBe(true)
  })
})

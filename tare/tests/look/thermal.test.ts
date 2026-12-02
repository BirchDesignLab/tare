// Thermal's own parts: its colors through makeColors, its sound by warmth, its style, and its scene rewritten for every
// state. The contract suite (themes.test.ts) runs Thermal too; this file checks what is Thermal's alone.

import { describe, expect, test } from 'claude-code/testing'

import { checkColors, makeColors } from '../../hooks/features/look/make-colors.js'
import { altText } from '../../hooks/features/look/text'
import { DEFINITION } from '../../hooks/features/look/themes/thermal/colors'
import { thermal } from '../../hooks/features/look/themes/thermal/index'
import { BASE, TOP, frontFraction, levelY } from '../../hooks/features/look/themes/thermal/scene'
import { EMPTY_STATE } from '../../hooks/features/look/types'
import type { LookState } from '../../hooks/features/look/types'

const STATES: Record<string, LookState> = {
  calm: EMPTY_STATE,
  warm: { ...EMPTY_STATE, ctx: 214_000, minutesToCold: 38, coldAt: 1 },
  warmUnknown: { ...EMPTY_STATE, ctx: 214_000 },
  cooling: { ...EMPTY_STATE, ctx: 250_000, warmth: 'cooling', minutesToCold: 7, coldAt: 1 },
  coolingStart: { ...EMPTY_STATE, ctx: 250_000, warmth: 'cooling', minutesToCold: 10, coldAt: 1 },
  coolingEnd: { ...EMPTY_STATE, ctx: 250_000, warmth: 'cooling', minutesToCold: 1, coldAt: 1 },
  cold: { ...EMPTY_STATE, ctx: 120_000, warmth: 'cold', minutesToCold: 0, coldAt: 1 },
  atLine: { ...EMPTY_STATE, ctx: 300_000, minutesToCold: 20, coldAt: 1 },
  over: { ...EMPTY_STATE, ctx: 332_000, over: true, warmth: 'cooling', minutesToCold: 3, coldAt: 1 },
  overCold: { ...EMPTY_STATE, ctx: 410_000, over: true, warmth: 'cold', minutesToCold: 0, coldAt: 1 },
  light: { ...EMPTY_STATE, ctx: 90_000, mode: 'light', minutesToCold: 50, coldAt: 1 },
}

const sourceOf = (state: LookState, surface: 'desktop' | 'mobile' = 'desktop'): string => {
  const node = thermal.backdrop(state, surface)
  if (node.type !== 'Svg') throw new Error('not an Svg')

  return node.props.source
}

/** The attribute `name` of the element with id `id`. */
const attr = (source: string, id: string, name: string): string | undefined =>
  new RegExp(`<[a-z]+ id="${id}"[^>]*? ${name}="([^"]*)"`).exec(source)?.[1]

const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6

const luminance = (hex: string) => {
  const c = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255

    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }

  return 0.2126 * c(1) + 0.7152 * c(3) + 0.0722 * c(5)
}

describe('colors', () => {
  test('makeColors has no problem that stops Desktop painting, and the theme passes checkColors', () => {
    const { theme, problems } = makeColors(DEFINITION)
    expect(problems.filter(p => p.startsWith("Desktop won't paint"))).toEqual([])
    expect(checkColors(theme).filter(p => p.startsWith("Desktop won't paint"))).toEqual([])
  })

  test('by day the fills the message stripe names are inks, not washed tones; by night they stay the heat ramp', () => {
    const { theme } = makeColors(DEFINITION)
    const day = theme.inputs.light as Record<string, string>
    const night = theme.inputs.dark as Record<string, string>
    // fill-accent and fill-pro come from the roles' fills: dark enough to read as ink on paper
    expect(luminance(day['role-pro-fill'] as string)).toBeLessThan(0.05)
    expect(luminance(day['role-accent-fill'] as string)).toBeLessThan(0.07)
    // warning stays an amber and danger a red, by day
    expect(day['role-warning-fill']).toMatch(/^#f/i)
    expect(parseInt((day['role-danger-fill'] as string).slice(1, 3), 16)).toBeGreaterThan(0xb0)
    expect(night['role-accent-fill']).not.toBe(day['role-accent-fill'])
  })

  test('the palette: due action is orange by night and red ink by day; danger stays red', () => {
    expect(thermal.palette('dark').accent).toBe('#ff7a3c')
    expect(thermal.palette('light').accent).toBe('#c4321c')
    expect(thermal.palette('light').danger).toBe('#c4321c')
    expect(thermal.palette('dark').ground).toBe('#0b0912')
    expect(thermal.palette('light').ground).toBe('#e4ddcf')
  })

  test('themeArgs gives the scene named thermal, frosted panels, the colors and a style, in every state', () => {
    for (const [name, state] of Object.entries(STATES)) {
      const args = thermal.themeArgs(state)
      expect(checkColors(args.colors).filter(p => p.startsWith("Desktop won't paint")), name).toEqual([])
      expect(args.backdrop, name).toEqual({ scene: 'thermal', glass: { blur: 12, opacity: 0.9 } })
      expect(args.style, name).toBeDefined()
    }
  })
})

describe('sound', () => {
  test('ambience while warm and cooling, silence once cold; the cues stay', () => {
    for (const name of ['calm', 'warm', 'cooling', 'over']) expect(thermal.themeArgs(STATES[name] as LookState).sound?.ambience, name).toBeDefined()
    for (const name of ['cold', 'overCold']) expect(thermal.themeArgs(STATES[name] as LookState).sound?.ambience, name).toBeUndefined()
    const cues = thermal.themeArgs(STATES.cold as LookState).sound?.cues
    expect(Object.keys(cues ?? {}).sort()).toEqual(['ask', 'click', 'compact', 'done', 'error', 'send', 'tool'])
  })

  test('cooling is the warm hum at 0.45 with a bell scatter; warm has none', () => {
    const warm = thermal.themeArgs(STATES.warm as LookState).sound?.ambience
    const cooling = thermal.themeArgs(STATES.cooling as LookState).sound?.ambience
    expect(warm?.reverb).toBe(0.2)
    expect(warm?.layers).toHaveLength(2)
    expect(cooling?.layers).toHaveLength(3)
    const [w0, w1] = warm?.layers ?? []
    const [c0, c1, c2] = cooling?.layers ?? []
    expect(near(c0?.gain, (w0?.gain ?? 0) * 0.45)).toBe(true)
    expect(near(c1?.gain, (w1?.gain ?? 0) * 0.45)).toBe(true)
    expect(c2).toMatchObject({ wave: 'bell', scatter: 0.5, gain: 0.04 })
  })

  test('every layer is in the engine range the types state (gain 0 to 1, hz 20 to 10000, scatter 0.02 to 10)', () => {
    const sets = ['warm', 'cooling', 'cold'].map(n => thermal.themeArgs(STATES[n] as LookState).sound)
    for (const sound of sets) {
      const layers = [...(sound?.ambience?.layers ?? []), ...Object.values(sound?.cues ?? {}).flatMap(c => c.layers)]
      for (const layer of layers) {
        expect(layer.gain ?? 0.5).toBeGreaterThanOrEqual(0)
        expect(layer.gain ?? 0.5).toBeLessThanOrEqual(1)
        if (layer.filter) for (const hz of [layer.filter.hz, layer.filter.to ?? layer.filter.hz]) expect(hz >= 20 && hz <= 10_000).toBe(true)
        if ('scatter' in layer) expect((layer.scatter as number) >= 0.02 && (layer.scatter as number) <= 10).toBe(true)
        if ('notes' in layer) expect(layer.notes.length >= 1 && layer.notes.length <= 16).toBe(true)
      }
    }
  })
})

describe('style', () => {
  test('the person\'s bubble is the one ornament: a sliced vector of the body and four stripe steps in role colors', () => {
    const style = thermal.themeArgs(STATES.warm as LookState).style
    const user = style?.UserMessage
    expect(Array.isArray(user)).toBe(false)
    const fill = (user as { fill?: { vector: { slice: unknown; paths: { color: string }[] } } }).fill
    // no red step at rest: the third step is the warning tone again, red stays for due action
    expect(fill?.vector.paths.map(p => p.color)).toEqual(['surface-2', 'fill-warning', 'fill-accent', 'fill-warning', 'fill-pro'])
    expect(fill?.vector.slice).toBeDefined()
    // no other part carries a drawing
    expect(style?.AssistantMessage).not.toHaveProperty('fill')
    expect(style?.ToolUse).not.toHaveProperty('fill')
  })
})

describe('the scene', () => {
  test('every state renders one finished Svg under the limits; report the length', () => {
    for (const [name, state] of Object.entries(STATES)) {
      for (const surface of ['desktop', 'mobile'] as const) {
        const source = sourceOf(state, surface)
        expect(source.length, name).toBeLessThan(55_000)
        expect(source, name).not.toMatch(/<image|href|slice|<script|<foreignObject|<!--|CDATA/i)
        // no viewBox: the scene fills its box, geometry in percent
        expect(source, name).not.toContain('viewBox')
        expect(source.startsWith('<svg'), name).toBe(true)
        expect(source.endsWith('</svg>'), name).toBe(true)
      }
    }
    const longest = Math.max(...Object.values(STATES).map(s => sourceOf(s).length))
    expect(longest).toBeGreaterThan(5_000)
  })

  test('the root class is the warmth, plus over4 beyond 400k', () => {
    expect(sourceOf(STATES.warm as LookState)).toContain('class="th warm"')
    expect(sourceOf(STATES.cooling as LookState)).toContain('class="th cooling"')
    expect(sourceOf(STATES.cold as LookState)).toContain('class="th cold"')
    expect(sourceOf(STATES.over as LookState)).toContain('class="th cooling"')
    expect(sourceOf(STATES.overCold as LookState)).toContain('class="th cold over4"')
    expect(sourceOf({ ...EMPTY_STATE, ctx: 400_000 })).toContain('class="th warm"')
  })

  test('the level follows the shared scale: 0k at 76 percent, 400k at 6, the line at 23.5', () => {
    expect(levelY(0)).toBe(BASE)
    expect(levelY(400_000)).toBe(TOP)
    expect(near(levelY(300_000), 23.5)).toBe(true)
    expect(levelY(900_000)).toBe(TOP)
    expect(attr(sourceOf(EMPTY_STATE), 'lv', 'y')).toBe('76%')
    expect(attr(sourceOf({ ...EMPTY_STATE, ctx: 300_000 }), 'lv', 'y')).toBe('23.5%')
    expect(attr(sourceOf({ ...EMPTY_STATE, ctx: 214_000 }), 'lv', 'y')).toBe('38.55%')
    // the reticle sits at the level
    expect(attr(sourceOf(STATES.warm as LookState), 'rt', 'y')).toBe(attr(sourceOf(STATES.warm as LookState), 'lv', 'y'))
  })

  test('the cold front: nothing while warm, everything when cold, climbing over the last minutes of the window', () => {
    expect(attr(sourceOf(STATES.warm as LookState), 'fr', 'y')).toBe('100%')
    expect(attr(sourceOf(STATES.cold as LookState), 'fr', 'y')).toBe('0%')
    const y = (name: string) => parseFloat(attr(sourceOf(STATES[name] as LookState), 'fr', 'y') ?? 'NaN')
    // 250k: level 32.25. Starting at the floor (76), ending at the level, higher on screen (smaller y) as the minutes run out
    expect(y('coolingStart')).toBeGreaterThan(y('cooling'))
    expect(y('cooling')).toBeGreaterThan(y('coolingEnd'))
    expect(y('coolingStart')).toBeLessThanOrEqual(76)
    expect(y('coolingEnd')).toBeGreaterThanOrEqual(32.25)
    expect(near(frontFraction({ warmth: 'cooling', minutesToCold: 10 }), 0.05)).toBe(true)
    expect(near(frontFraction({ warmth: 'cooling', minutesToCold: 1 }), 0.95)).toBe(true)
    expect(frontFraction({ warmth: 'cooling', minutesToCold: null })).toBe(0)
    // the window is the state's when it carries one: a 5m cache cools for its last 2 minutes
    expect(near(frontFraction({ warmth: 'cooling', minutesToCold: 2, coolingMs: 120_000 }), 0.25)).toBe(true)
    expect(near(frontFraction({ warmth: 'cooling', minutesToCold: 1, coolingMs: 120_000 }), 0.75)).toBe(true)
  })

  test('a cooling scene animates the front to the level over the time left; warm and cold have no front motion', () => {
    const cooling = sourceOf(STATES.cooling as LookState)
    expect(cooling).toMatch(/#fr\{animation:fr 390s linear forwards\}@keyframes fr\{from\{y:[\d.]+%\}to\{y:32.25%\}\}/)
    expect(sourceOf(STATES.warm as LookState)).not.toContain('@keyframes fr')
    expect(sourceOf(STATES.cold as LookState)).not.toContain('@keyframes fr')
  })

  test('colors follow the app: dark is the camera under prefers-color-scheme, the base rules are paper', () => {
    const source = sourceOf(STATES.warm as LookState)
    expect(source).toContain('@media (prefers-color-scheme: dark)')
    expect(source).toContain('.th{--g:#e4ddcf;--ln:#c4321c')
    expect(source).toContain('--ln:#fff3c4')
    // eight band rects and eight cold rects, one pattern each by day
    expect(source.match(/class="b\d"/g)).toHaveLength(8)
    expect(source.match(/class="c\d"/g)).toHaveLength(8)
    expect(source.match(/<pattern /g)).toHaveLength(8)
  })

  test('motion is slow: every animation runs 20 seconds or more, and a still frame needs none', () => {
    const source = sourceOf(STATES.cooling as LookState)
    const durations = [...source.matchAll(/(?:animation:\w+|animation-duration:)\s*(\d+)s/g)].map(m => Number(m[1]))
    expect(durations.length).toBeGreaterThan(3)
    for (const d of durations) expect(d).toBeGreaterThanOrEqual(20)
    // the resting markup of a moving part is drawn (wisps visible at rest), and the print head rests hidden
    expect(source).toContain('.w{opacity:.3;')
  })

  test('the alt carries the number, the line and the cache', () => {
    for (const [name, state] of Object.entries(STATES)) {
      const node = thermal.backdrop(state, 'desktop')
      expect(node.type === 'Svg' && node.props.alt, name).toBe(altText(state))
    }
    const node = thermal.backdrop(STATES.over as LookState, 'desktop')
    expect(node.type === 'Svg' && node.props.alt).toBe('Context 332k, 32k past the 300k line; cache cooling (3 min to cold)')
  })
})

describe('the heat edge', () => {
  type Vec = { viewBox: number; slice: readonly [number, number, number, number]; paths: { d: string; color: string }[] }

  test('the steps change at 20, 40 and 60 percent of the stretched middle, which is where a tall bubble shows them', () => {
    const user = thermal.themeArgs(STATES.warm as LookState).style?.UserMessage as { fill?: { vector: Vec } }
    const { viewBox, slice, paths } = user.fill?.vector as Vec
    const [top, , bottom] = slice
    const stripe = paths.slice(1)
    // each step after the first starts where the one before ends: its `M0 y` / `M5 y` is the boundary
    const starts = stripe.slice(1).map(p => Number(/^M\d+ ([\d.]+)/.exec(p.d)?.[1]))
    const fraction = starts.map(y => Math.round(((y - top) / (viewBox - top - bottom)) * 100))
    expect(fraction).toEqual([20, 40, 60])
  })
})

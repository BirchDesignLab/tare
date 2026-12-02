// Balance's own parts: its colors through makeColors, its sound, and its scene rewritten for every state.
// The contract suite (themes.test.ts) runs Balance too; this file checks what is Balance's alone.

import { describe, expect, test } from 'claude-code/testing'

import { checkColors, makeColors } from '../../hooks/features/look/make-colors.js'
import { altText } from '../../hooks/features/look/text'
import { balance } from '../../hooks/features/look/themes/balance/index'
import { DEFINITION } from '../../hooks/features/look/themes/balance/palette'
import { buildScene, needleAngle, reserveAngle } from '../../hooks/features/look/themes/balance/scene'
import { EMPTY_STATE } from '../../hooks/features/look/types'
import type { LookState } from '../../hooks/features/look/types'

const STATES: Record<string, LookState> = {
  calm: EMPTY_STATE,
  warm: { ...EMPTY_STATE, ctx: 214_000, minutesToCold: 38, coldAt: 1 },
  warmUnknown: { ...EMPTY_STATE, ctx: 214_000 },
  cooling: { ...EMPTY_STATE, ctx: 250_000, warmth: 'cooling', minutesToCold: 7, coldAt: 1 },
  cold: { ...EMPTY_STATE, ctx: 120_000, warmth: 'cold', minutesToCold: 0, coldAt: 1 },
  atLine: { ...EMPTY_STATE, ctx: 300_000, minutesToCold: 20, coldAt: 1 },
  over: { ...EMPTY_STATE, ctx: 332_000, over: true, warmth: 'cooling', minutesToCold: 3, coldAt: 1 },
  overCold: { ...EMPTY_STATE, ctx: 410_000, over: true, warmth: 'cold', minutesToCold: 0, coldAt: 1 },
  light: { ...EMPTY_STATE, ctx: 90_000, mode: 'light', minutesToCold: 50, coldAt: 1 },
}

const r1 = (n: number): number => Math.round(n * 10) / 10

const sourceOf = (state: LookState): string => {
  const node = balance.backdrop(state, 'desktop')
  if (node.type !== 'Svg') throw new Error('not an Svg')

  return node.props.source
}

describe('colors', () => {
  test('makeColors has no problems that stop Desktop painting, and the sets pass checkColors', () => {
    const { theme, problems } = makeColors(DEFINITION)
    expect(problems.filter(p => p.startsWith("Desktop won't paint"))).toEqual([])
    expect(checkColors(theme).filter(p => p.startsWith("Desktop won't paint"))).toEqual([])
  })

  test('themeArgs gives that theme in every state, with the scene named balance and no glass', () => {
    for (const [name, state] of Object.entries(STATES)) {
      const args = balance.themeArgs(state)
      expect(checkColors(args.colors).filter(p => p.startsWith("Desktop won't paint")), name).toEqual([])
      expect(args.backdrop, name).toEqual({ scene: 'balance', glass: false })
      expect(args.style, name).toBeDefined()
    }
  })
})

describe('sound', () => {
  test('ambience while the cache is warm or cooling, silence once it is cold; the cues stay', () => {
    for (const name of ['calm', 'warm', 'cooling', 'over']) expect(balance.themeArgs(STATES[name] as LookState).sound?.ambience, name).toBeDefined()
    for (const name of ['cold', 'overCold']) expect(balance.themeArgs(STATES[name] as LookState).sound?.ambience, name).toBeUndefined()
    const cold = balance.themeArgs(STATES.cold as LookState).sound
    expect(Object.keys(cold?.cues ?? {}).sort()).toEqual(['ask', 'click', 'compact', 'done', 'error', 'send', 'tool'])
  })
})

describe('the scene', () => {
  test('every state renders one Svg that stays under the limit, with no picture, link, crop, script or font', () => {
    const lengths: Record<string, number> = {}
    for (const [name, state] of Object.entries(STATES)) {
      for (const surface of ['desktop', 'mobile'] as const) {
        const node = balance.backdrop(state, surface)
        expect(node.type, name).toBe('Svg')
        if (node.type !== 'Svg') continue
        const { source, alt } = node.props
        lengths[name] = source.length
        expect(source.startsWith('<svg'), name).toBe(true)
        expect(source.length, name).toBeLessThan(55_000)
        expect(source, name).not.toMatch(/slice|<image|href|<script|<foreignObject|<!\[CDATA\[|@font-face|<!--|&/i)
        expect(source, name).not.toMatch(/=[^"'\s>]/)
        expect(alt, name).toBe(altText(state))
        expect(alt, name).toMatch(/\d+k/)
      }
    }
    // the largest, for the report: the design's own frame is 21,831 characters
    expect(Math.max(...Object.values(lengths))).toBeLessThan(30_000)
  })

  test('the root has no viewBox and fills its box; the pinned corners are nested svgs that keep their whole art (meet)', () => {
    const source = sourceOf(STATES.warm as LookState)
    expect(source.slice(0, source.indexOf('>'))).not.toContain('viewBox')
    expect(source).toContain('width="100%" height="100%"')
    expect(source.match(/preserveAspectRatio="[^"]*"/g)?.every(p => p.endsWith(' meet"'))).toBe(true)
  })

  test('the needle sits on the shared scale: 0 to 400k over its sweep, the 300k line at 75%', () => {
    const sweep = needleAngle(400) - needleAngle(0)
    expect(Math.abs((needleAngle(300) - needleAngle(0)) / sweep - 0.75)).toBeLessThan(1e-9)
    expect(needleAngle(500)).toBe(needleAngle(900)) // past 400k it rests on the stop pin
    expect(sourceOf(STATES.atLine as LookState)).toContain(`id="ndl" transform="translate(34 34) rotate(${r1(needleAngle(300))})"`)
    expect(sourceOf(STATES.warm as LookState)).toContain(`rotate(${r1(needleAngle(214))})`)
  })

  test('the root class carries warmth and the line: over is past 300k, not at it', () => {
    const rootClass = (name: string) => /id="tare-balance" class="([^"]*)"/.exec(sourceOf(STATES[name] as LookState))?.[1]
    expect(rootClass('warm')).toBe('warm')
    expect(rootClass('cooling')).toBe('cooling')
    expect(rootClass('cold')).toBe('cold')
    expect(rootClass('atLine')).toBe('warm')
    expect(rootClass('over')).toBe('cooling over')
    expect(rootClass('overCold')).toBe('cold over')
  })

  test('pips: one for the current call; the last nine when the state carries its calls (tokens), the newest largest', () => {
    const pips = (source: string) => source.match(/<circle class="pip[^"]*"[^>]*>/g) ?? []
    expect(pips(sourceOf(STATES.warm as LookState))).toHaveLength(1)
    const calls = Array.from({ length: 12 }, (_, i) => 100_000 + i * 12_000)
    const withCalls = { ...(STATES.over as LookState), calls } as LookState
    const drawn = pips(sourceOf(withCalls))
    expect(drawn).toHaveLength(9)
    expect(drawn.at(-1)).toContain('r="5"')
    expect(drawn.filter(p => p.includes('pip pr'))).toHaveLength(calls.slice(-9).filter(v => v > 300_000).length)
  })

  test('the reserve hand: full and still when unknown, at the cache minutes when known, zero when cold, running down live while it is not cold', () => {
    const hand = (name: string) => /id="res" transform="translate\(900 410\) rotate\(([^)]*)\)"/.exec(sourceOf(STATES[name] as LookState))?.[1]
    expect(hand('warmUnknown')).toBe(String(r1(reserveAngle(60))))
    expect(hand('warm')).toBe(String(r1(reserveAngle(38))))
    expect(hand('cold')).toBe(String(r1(reserveAngle(0))))
    expect(sourceOf(STATES.cooling as LookState)).toContain(`@keyframes run{to{transform:rotate(-${r1(reserveAngle(7) - reserveAngle(0))}deg)}}.run{animation-duration:420s}`)
    expect(sourceOf(STATES.warmUnknown as LookState)).toContain('@keyframes run{to{transform:rotate(-0deg)}}')
    expect(sourceOf(STATES.cold as LookState)).toContain('.cold .run{animation:none}')
  })

  test('the colors follow the app mode in CSS, whatever mode the state names; the state mode changes nothing in the scene', () => {
    const source = sourceOf(STATES.warm as LookState)
    expect(source).toContain('@media (prefers-color-scheme:dark)')
    expect(sourceOf({ ...(STATES.warm as LookState), mode: 'light' })).toBe(source)
  })

  test('motion is slow: every animation runs 20 s or more (the settle is a single 2.6 s move, the reserve an hour or less of linear travel)', () => {
    const source = sourceOf(STATES.warm as LookState)
    expect(source).toMatch(/\.warm \.wheel\{animation:osc 24s/)
    expect(source).toMatch(/\.cooling \.wheel\{animation:osc2 36s/)
    const swings = [...source.matchAll(/@keyframes (osc2?)\{0%,100%\{transform:rotate\((-\d+)deg\)\}50%\{transform:rotate\((\d+)deg\)\}\}/g)]
    expect(swings).toHaveLength(2)
  })

  test('a new state changes the scene (level, pips, warmth), the same state does not', () => {
    expect(sourceOf(STATES.warm as LookState)).toBe(sourceOf(STATES.warm as LookState))
    expect(sourceOf(STATES.warm as LookState)).not.toBe(sourceOf(STATES.over as LookState))
    expect(sourceOf(STATES.warm as LookState)).not.toBe(sourceOf(STATES.cold as LookState))
  })

  test('buildScene is the same markup the backdrop wraps', () => {
    const s = STATES.warm as LookState
    expect(sourceOf(s)).toBe(buildScene({ ctxK: 214, over: false, warmth: 'warm', minutes: 38, calls: [214] }))
  })
})

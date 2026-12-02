// The theme contract (hooks/features/look/themes/README.md), run against every registered theme: a theme implementer
// fills in their folder and this stays green. Nothing here knows what a theme looks like, only what it must hold.

import { describe, expect, test } from 'claude-code/testing'

import { checkColors } from '../../hooks/features/look/make-colors.js'
import { THEMES, themeOf } from '../../hooks/features/look/themes/index'
import { EMPTY_STATE, LINE, THEME_IDS } from '../../hooks/features/look/types'
import type { LookState, Palette } from '../../hooks/features/look/types'

const STATES: Record<string, LookState> = {
  calm: EMPTY_STATE,
  warm: { ...EMPTY_STATE, ctx: 214_000, warmth: 'warm', minutesToCold: 38, coldAt: 1 },
  cooling: { ...EMPTY_STATE, ctx: 250_000, warmth: 'cooling', minutesToCold: 7, coldAt: 1 },
  cold: { ...EMPTY_STATE, ctx: 120_000, warmth: 'cold', minutesToCold: 0, coldAt: 1 },
  over: { ...EMPTY_STATE, ctx: 332_000, over: true, warmth: 'cooling', minutesToCold: 3, coldAt: 1 },
  light: { ...EMPTY_STATE, ctx: 90_000, mode: 'light' },
}

const HEX = /^#[0-9a-f]{6}$/i
const channel = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)
const luminance = (hex: string) => 0.2126 * channel(parseInt(hex.slice(1, 3), 16)) + 0.7152 * channel(parseInt(hex.slice(3, 5), 16)) + 0.0722 * channel(parseInt(hex.slice(5, 7), 16))
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

test('the registry holds exactly the three looks, by their ids; none is the app', () => {
  expect(Object.keys(THEMES).sort()).toEqual([...THEME_IDS].sort())
  for (const id of THEME_IDS) expect(THEMES[id].id).toBe(id)
  expect(themeOf('none')).toBeUndefined()
  expect(themeOf('thermal')).toBe(THEMES.thermal)
})

for (const id of THEME_IDS) {
  const theme = THEMES[id]

  describe(`${id}`, () => {
    test('a title and a one-line blurb', () => {
      expect(theme.title.length).toBeGreaterThan(0)
      expect(theme.blurb).not.toContain('\n')
      expect(theme.blurb.length).toBeGreaterThan(10)
    })

    test('the palette is six-digit hex in both modes, text 7:1 on the ground and the card, quiet text 4.5:1', () => {
      for (const mode of ['light', 'dark'] as const) {
        const p = theme.palette(mode)
        for (const [name, value] of Object.entries(p)) expect(`${name} ${HEX.test(value)}`).toBe(`${name} true`)
        const at = (k: keyof Palette) => p[k] ?? ''
        expect(contrast(at('ink'), at('ground'))).toBeGreaterThanOrEqual(7)
        expect(contrast(at('ink'), at('card'))).toBeGreaterThanOrEqual(7)
        expect(contrast(at('inkMuted'), at('ground'))).toBeGreaterThanOrEqual(4.5)
        // light mode is the lighter of the two grounds, dark the darker
        expect(luminance(theme.palette('light').ground)).toBeGreaterThan(luminance(theme.palette('dark').ground))
      }
    })

    test('themeArgs gives colors Desktop will paint, a scene named by the id or a still ground, and a valid shape in every state', () => {
      for (const [name, state] of Object.entries(STATES)) {
        const args = theme.themeArgs(state)
        expect(args.colors, name).toBeDefined()
        expect(checkColors(args.colors).filter(line => line.startsWith("Desktop won't paint")), name).toEqual([])
        const backdrop = args.backdrop
        if (backdrop !== undefined && 'scene' in backdrop) expect(backdrop.scene).toBe(id)
        expect(Object.keys(args).every(k => ['backdrop', 'overrideColorScheme', 'colors', 'sound', 'style'].includes(k))).toBe(true)
      }
    })

    test('the backdrop is one Svg with the number in its alt, finished, quiet, and within the engine limits', () => {
      for (const surface of ['desktop', 'mobile'] as const) {
        for (const [name, state] of Object.entries(STATES)) {
          const node = theme.backdrop(state, surface)
          expect(node.type, name).toBe('Svg')
          if (node.type !== 'Svg') continue
          const { source, alt } = node.props
          expect(source.startsWith('<svg'), name).toBe(true)
          expect(source.length, name).toBeLessThan(55_000)
          // never cropped, never an embedded picture or a link
          expect(source, name).not.toMatch(/slice|<image|href|<script|<foreignObject|<!\[CDATA\[/i)
          // no flat-scene nesting trap: every attribute value quoted
          expect(source, name).not.toMatch(/=[^"'\s>]/)
          expect(alt, name).toMatch(/\d+k/)
          expect(alt, name).toContain(state.warmth === 'cold' ? 'cache cold' : `cache ${state.warmth}`)
          if (state.over) expect(alt, name).toContain(`past the ${LINE / 1000}k line`)
        }
      }
    })

    test('pure: the same state draws the same, and a new state changes the words', () => {
      expect(theme.backdrop(STATES.warm as LookState, 'desktop')).toEqual(theme.backdrop(STATES.warm as LookState, 'desktop'))
      expect(theme.backdrop(STATES.warm as LookState, 'desktop')).not.toEqual(theme.backdrop(STATES.over as LookState, 'desktop'))
    })
  })
}

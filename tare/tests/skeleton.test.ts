// The shared skeleton's pure parts (hooks/shared/scale.ts, gauge.ts, modecss.ts): the scale, the cooling window by TTL,
// calls to the line, the gauge in both forms and the mode-correct colors of a drawn tree.

import { describe, expect, test } from 'claude-code/testing'

import { gaugeAlt, gaugeSvg, restText, textGauge } from '../hooks/shared/gauge'
import { NEUTRAL, paletteCss } from '../hooks/shared/modecss'
import { LINE, MINUTE, SCALE, callsToLine, coolingMs, fractionOf, growthPerCall, ttlMs, warmthOf } from '../hooks/shared/scale'

describe('the scale', () => {
  test('0 to 400k, the line at 75%', () => {
    expect(SCALE).toBe(400_000)
    expect(LINE).toBe(300_000)
    expect(fractionOf(LINE)).toBe(0.75)
    expect(fractionOf(-1)).toBe(0)
    expect(fractionOf(SCALE * 3)).toBe(1)
  })

  test('cooling is the last 10 minutes of a 1h cache and the last 2 of a 5m one', () => {
    expect(coolingMs('1h')).toBe(10 * MINUTE)
    expect(coolingMs('5m')).toBe(2 * MINUTE)
    expect(ttlMs('1h')).toBe(60 * MINUTE)
    expect(ttlMs('5m')).toBe(5 * MINUTE)
  })

  test('a 5m cache can be warm; both are cold at zero and cooling just above it', () => {
    expect(warmthOf(4 * MINUTE, '5m')).toBe('warm')
    expect(warmthOf(2 * MINUTE, '5m')).toBe('cooling')
    expect(warmthOf(1, '5m')).toBe('cooling')
    expect(warmthOf(0, '5m')).toBe('cold')
    expect(warmthOf(11 * MINUTE, '1h')).toBe('warm')
    expect(warmthOf(10 * MINUTE, '1h')).toBe('cooling')
    expect(warmthOf(-5, '1h')).toBe('cold')
  })

  test('calls to the line: headroom over the mean growth per call, a compaction left out', () => {
    // Nine calls climbing 9.5k each, then the line: (300 - 214) / 9.5 = 9.05
    const ctxs = Array.from({ length: 9 }, (_, i) => 214_000 - (8 - i) * 9_500)
    expect(growthPerCall(ctxs)).toBe(9_500)
    expect(callsToLine(214_000, 9_500)).toBe(9)
    expect(callsToLine(268_000, 10_700)).toBe(3)
    expect(callsToLine(142_000, 10_200)).toBe(15)
    // a drop in the window (a compaction) is not growth
    expect(growthPerCall([200_000, 210_000, 60_000, 70_000, 80_000])).toBe(10_000)
    // nothing to go on, no growth, or past the line
    expect(growthPerCall([100_000, 110_000])).toBeUndefined()
    expect(growthPerCall([100_000, 100_000, 100_000])).toBeUndefined()
    expect(callsToLine(214_000, undefined)).toBeUndefined()
    expect(callsToLine(310_000, 9_500)).toBeUndefined()
    expect(callsToLine(299_999, 100_000)).toBe(1)
  })
})

describe('the gauge', () => {
  test('the words: to the line with the calls, past the line without', () => {
    expect(restText(214_000, 9)).toBe('214k of 300k · 86k to the line · ≈ 9 calls to the line')
    expect(restText(299_000, 1)).toBe('299k of 300k · 1k to the line · ≈ 1 call to the line')
    expect(restText(214_000)).toBe('214k of 300k · 86k to the line')
    expect(restText(332_000, 4)).toBe('332k of 300k · 32k past the line')
    expect(gaugeAlt(214_000)).toBe('Context 214k of 300k, 86k to the line')
    expect(gaugeAlt(332_000)).toBe('Context 332k, 32k past the 300k line')
  })

  test('the Svg: percent-true geometry, both modes in its own style, no slice, no image', () => {
    const svg = gaugeSvg({ ctx: 214_000, pips: [190_000, 200_000, 214_000], colors: NEUTRAL })
    expect(svg).toStartWith('<svg ')
    expect(svg).toContain('viewBox="0 0 420 30"')
    expect(svg).toContain('@media (prefers-color-scheme: dark)')
    expect(svg).not.toContain('slice')
    expect(svg).not.toContain('<image')
    expect(svg).not.toContain('href')
    // the needle sits at 214k on a scale where the line (300k) is x=306 and 400k is x=406
    expect(svg).toContain('x1="220"')
    expect(svg.length).toBeLessThan(10_000)
  })

  test('past the line the needle and the overflow are red', () => {
    const under = gaugeSvg({ ctx: 214_000, colors: NEUTRAL })
    const over = gaugeSvg({ ctx: 332_000, colors: NEUTRAL })
    expect(under).toContain('class="s-ink" stroke-width="2"')
    expect(over).toContain('class="s-danger" stroke-width="2"')
    expect(over).toContain('x1="338"')
  })

  test('the normal level is drawn in ink, never accent (a look may make accent red); red is past the line only', () => {
    const under = gaugeSvg({ ctx: 214_000, pips: [190_000, 200_000, 214_000], colors: NEUTRAL })
    expect(under).not.toMatch(/class="[fs]-accent"/)
    // under the line nothing is drawn in the overflow's red fill
    expect(under).not.toContain('class="f-danger" opacity=".5"')
    expect(under).toContain('f-inkSoft')
    const over = gaugeSvg({ ctx: 332_000, pips: [290_000, 332_000], colors: NEUTRAL })
    expect(over).not.toMatch(/class="[fs]-accent"/)
    expect(over).toContain('f-danger')
  })

  test('the terminal gauge: the line is a bar at 75%, the fill stops at the context, red past the line', () => {
    const flat = (ctx: number) => textGauge(ctx).map(c => c.text).join('')
    expect(flat(0)).toHaveLength(40)
    expect([...flat(0)].indexOf('┃')).toBe(30)
    expect(flat(214_000)).toBe(`${'█'.repeat(21)}${'░'.repeat(9)}┃${'░'.repeat(9)}`)
    const over = textGauge(332_000)
    expect(over.some(c => c.kind === 'over')).toBe(true)
    expect(over.at(-1)?.kind).toBe('empty')
    expect(over.some(c => c.kind === 'line')).toBe(true)
    expect(textGauge(420_000).at(-1)?.kind).toBe('over')
    expect(textGauge(214_000).some(c => c.kind === 'over')).toBe(false)
  })
})

describe('mode-correct colors', () => {
  test('the light palette stands, the dark one is under the media query, one class per key', () => {
    const css = paletteCss(NEUTRAL)
    const [light, dark] = css.split('@media (prefers-color-scheme: dark){') as [string, string]
    expect(light).toContain(`.f-ink{fill:${NEUTRAL.light.ink}}`)
    expect(light).toContain(`.s-danger{stroke:${NEUTRAL.light.danger}}`)
    expect(light).not.toContain(NEUTRAL.dark.ink)
    expect(dark).toContain(`.f-ink{fill:${NEUTRAL.dark.ink}}`)
    expect(dark.endsWith('}}')).toBe(true)
    expect(css.match(/\.f-/g)).toHaveLength(24)
  })
})

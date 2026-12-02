// look's pure parts: the state the themes draw from, the steps it publishes on, and who keeps which look.

import { describe, expect, test } from 'claude-code/testing'

import { deriveState, freshen, setKey, stepKey } from '../../hooks/features/look/derive'
import { followLook, parseAsked, parseStoreLook, replaceWarning, startLook } from '../../hooks/features/look/sync'
import { altText, kilo } from '../../hooks/features/look/text'
import { COOLING_MS, EMPTY_STATE, LINE, SCALE, fractionOf } from '../../hooks/features/look/types'
import { MINUTE, NOW, ledger } from './world'

const at = (o: Parameters<typeof ledger>[0], now = NOW) => deriveState(ledger(o), now)

describe('deriveState', () => {
  test('no ledger: nothing used, the cache warm, nothing known', () => {
    expect(deriveState(null, NOW)).toEqual(EMPTY_STATE)
    expect(deriveState(undefined, NOW, 'light').mode).toBe('light')
  })

  test('context is the engine figure, else the last main call; over is past 300k, not at it', () => {
    expect(at({ ctx: 214_000 }).ctx).toBe(214_000)
    expect(at({ ctx: 214_000 }).over).toBe(false)
    expect(at({ ctx: LINE }).over).toBe(false)
    expect(at({ ctx: LINE + 1 }).over).toBe(true)
    const fromCall = { engine: { rateLimits: [], rateLimitKinds: [] }, last: { mainCtx: 90_000, mainCosts: [] } } as unknown as Parameters<typeof deriveState>[0]
    expect(deriveState(fromCall, NOW).ctx).toBe(90_000)
  })

  test('a 1h cache is warm, then cooling for its last 10 minutes, then cold', () => {
    const o = { ctx: 100_000, cacheAt: NOW, ttl: '1h' } as const
    expect(at(o, NOW + 49 * MINUTE)).toMatchObject({ warmth: 'warm', minutesToCold: 11 })
    expect(at(o, NOW + 50 * MINUTE)).toMatchObject({ warmth: 'cooling', minutesToCold: 10, coldAt: NOW + 60 * MINUTE })
    expect(at(o, NOW + 59 * MINUTE + 30_000)).toMatchObject({ warmth: 'cooling', minutesToCold: 1 })
    expect(at(o, NOW + 60 * MINUTE)).toMatchObject({ warmth: 'cold', minutesToCold: 0 })
    expect(COOLING_MS).toBe(10 * MINUTE)
  })

  test('a 5m cache can be warm: it cools for its last 2 minutes only, then is cold', () => {
    const o = { ctx: 100_000, cacheAt: NOW, ttl: '5m' } as const
    expect(at(o, NOW)).toMatchObject({ warmth: 'warm', minutesToCold: 5 })
    expect(at(o, NOW + 2 * MINUTE + 59_000).warmth).toBe('warm')
    expect(at(o, NOW + 3 * MINUTE)).toMatchObject({ warmth: 'cooling', minutesToCold: 2, coldAt: NOW + 5 * MINUTE })
    expect(at(o, NOW + 5 * MINUTE).warmth).toBe('cold')
  })

  test('an unknown TTL, or no call yet, stays warm with nothing to count down', () => {
    expect(at({ ctx: 5000, cacheAt: NOW })).toMatchObject({ warmth: 'warm', minutesToCold: null, coldAt: null })
    expect(at({ ctx: 5000, ttl: '1h' })).toMatchObject({ warmth: 'warm', minutesToCold: null })
  })

  test('the shared scale: the line is 75% of 400k', () => {
    expect(fractionOf(LINE)).toBe(0.75)
    expect(fractionOf(SCALE * 2)).toBe(1)
    expect(fractionOf(-5)).toBe(0)
  })
})

describe('calls', () => {
  test('the last nine main-thread contexts ride in the state, newest last; none, none', () => {
    const ctxs = Array.from({ length: 12 }, (_, i) => 100_000 + i * 10_000)
    const withCalls = { engine: { rateLimits: [], rateLimitKinds: [] }, last: { mainCtx: 210_000, mainCtxs: ctxs, mainCosts: [] } } as unknown as Parameters<typeof deriveState>[0]
    expect(deriveState(withCalls, NOW).calls).toEqual(ctxs.slice(-9))
    expect(deriveState(ledger({ ctx: 100_000 }), NOW).calls).toBeUndefined()
    expect(stepKey(deriveState(withCalls, NOW))).not.toBe(stepKey({ ...deriveState(withCalls, NOW), calls: [1] }))
  })
})

describe('steps', () => {
  test('stepKey moves on a 5k step, a warmth change or the line; not inside a step', () => {
    const a = at({ ctx: 211_000, cacheAt: NOW, ttl: '1h' })
    expect(stepKey(at({ ctx: 214_999, cacheAt: NOW, ttl: '1h' }))).toBe(stepKey(a))
    expect(stepKey(at({ ctx: 215_000, cacheAt: NOW, ttl: '1h' }))).not.toBe(stepKey(a))
    expect(stepKey(at({ ctx: 211_000, cacheAt: NOW, ttl: '1h' }, NOW + 55 * MINUTE))).not.toBe(stepKey(a))
    expect(stepKey({ ...a, over: true })).not.toBe(stepKey(a))
  })

  test('while cooling each minute moves the key (frost and the front need it); warm, minutes do not; a call that moves the cold time does', () => {
    const o = { ctx: 100_000, cacheAt: NOW, ttl: '1h' } as const
    expect(stepKey(at(o, NOW + 51 * MINUTE))).not.toBe(stepKey(at(o, NOW + 52 * MINUTE)))
    expect(stepKey(at(o, NOW + 51 * MINUTE))).toBe(stepKey(at(o, NOW + 51 * MINUTE + 20_000)))
    expect(stepKey(at(o, NOW + 10 * MINUTE))).toBe(stepKey(at(o, NOW + 20 * MINUTE)))
    expect(stepKey(at(o, NOW + 51 * MINUTE))).not.toBe(stepKey(at({ ...o, cacheAt: NOW + 2 * MINUTE }, NOW + 51 * MINUTE)))
  })

  test('freshen: minutes to cold from the cold time and the clock, whatever the published state says', () => {
    const o = { ctx: 100_000, cacheAt: NOW, ttl: '1h' } as const
    const published = at(o, NOW + 10 * MINUTE)
    expect(published.minutesToCold).toBe(50)
    expect(freshen(published, NOW + 30 * MINUTE).minutesToCold).toBe(30)
    expect(freshen(published, NOW + 59 * MINUTE + 1000).minutesToCold).toBe(1)
    expect(freshen(published, NOW + 61 * MINUTE).minutesToCold).toBe(0)
    // nothing to count: unknown, cold and a forced demo (no cold time) pass through whole
    const unknown = at({ ctx: 1_000 })
    expect(freshen(unknown, NOW)).toBe(unknown)
    const cold = at(o, NOW + 61 * MINUTE)
    expect(freshen(cold, NOW + 90 * MINUTE)).toBe(cold)
    const held = { ...published, coldAt: null }
    expect(freshen(held, NOW + 40 * MINUTE)).toBe(held)
  })

  test('setKey, what a theme set depends on: the cache stage (warm, cooling, cold) and the mode; level and the line do not', () => {
    const o = { ctx: 100_000, cacheAt: NOW, ttl: '1h' } as const
    expect(setKey(at(o, NOW + 20 * MINUTE))).toBe(setKey(at(o)))
    expect(setKey(at({ ...o, ctx: 280_000 }))).toBe(setKey(at(o)))
    // warm to cooling is a step a theme's cooling sound follows; cooling to cold another
    expect(setKey(at(o, NOW + 55 * MINUTE))).not.toBe(setKey(at(o)))
    expect(setKey(at(o, NOW + 55 * MINUTE))).toBe(setKey(at(o, NOW + 58 * MINUTE)))
    expect(setKey(at(o, NOW + 61 * MINUTE))).not.toBe(setKey(at(o, NOW + 55 * MINUTE)))
    // the line crossed changes no theme's args (colors, sound, style): no set for it
    expect(setKey(at({ ...o, ctx: 310_000 }))).toBe(setKey(at(o)))
    expect(setKey({ ...at(o), mode: 'light' })).not.toBe(setKey(at(o)))
  })

  test('the state carries the cooling window of its TTL, none while the TTL is unknown', () => {
    expect(at({ ctx: 1, cacheAt: NOW, ttl: '1h' }).coolingMs).toBe(10 * MINUTE)
    expect(at({ ctx: 1, cacheAt: NOW, ttl: '5m' }).coolingMs).toBe(2 * MINUTE)
    expect(at({ ctx: 1, cacheAt: NOW }).coolingMs).toBeUndefined()
  })
})

describe('the words', () => {
  test('kilo and the alt text carry the number', () => {
    expect(kilo(214_000)).toBe('214k')
    expect(kilo(1_100_000)).toBe('1.1M')
    expect(altText(at({ ctx: 214_000, cacheAt: NOW, ttl: '1h' }))).toBe('Context 214k of 300k, 86k to the line; cache warm (60 min to cold)')
    expect(altText(at({ ctx: 332_000, cacheAt: NOW, ttl: '1h' }, NOW + 61 * MINUTE))).toBe('Context 332k, 32k past the 300k line; cache cold')
  })
})

describe('which look a session keeps', () => {
  test('the option wins, unless the store holds the choice alone', () => {
    expect(startLook('balance', null)).toEqual({ look: 'balance', mirror: false })
    expect(startLook('balance', { look: 'balance', at: 1, via: 'config' })).toEqual({ look: 'balance', mirror: false })
    expect(startLook('balance', { look: 'thermal', at: 1, via: 'config' })).toEqual({ look: 'balance', mirror: true })
    expect(startLook('none', { look: 'thermal', at: 1, via: 'store' })).toEqual({ look: 'thermal', mirror: false })
  })

  test('a live session follows a newer pick that differs from its own, once', () => {
    expect(followLook(null, 0, 'none')).toBeNull()
    expect(followLook({ look: 'meniscus', at: 10, via: 'config' }, 5, 'none')).toBe('meniscus')
    expect(followLook({ look: 'meniscus', at: 10, via: 'config' }, 10, 'none')).toBeNull()
    expect(followLook({ look: 'meniscus', at: 10, via: 'config' }, 5, 'meniscus')).toBeNull()
  })

  test('stored records are validated', () => {
    expect(parseStoreLook({ look: 'thermal', at: 3, via: 'store' })).toEqual({ look: 'thermal', at: 3, via: 'store' })
    expect(parseStoreLook({ look: 'neon', at: 3, via: 'store' })).toBeNull()
    expect(parseStoreLook('thermal')).toBeNull()
    expect(parseAsked({ answer: 'keep', at: 1 })).toEqual({ answer: 'keep', at: 1 })
    expect(parseAsked({ answer: 'balance', at: 1 })).toEqual({ answer: 'balance', at: 1 })
    expect(parseAsked({ answer: 'x', at: 1 })).toBeNull()
  })

  test("the pane's warning names the plugin whose look a try would replace", () => {
    expect(replaceWarning(null)).toBeUndefined()
    expect(replaceWarning('tare')).toBeUndefined()
    expect(replaceWarning('neon')).toBe("Trying replaces neon's look; /reload-plugins brings it back.")
    expect(replaceWarning('engine')).toBe("Trying replaces the app's look; /reload-plugins brings it back.")
  })
})

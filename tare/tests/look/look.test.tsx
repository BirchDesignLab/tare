// look's behavior with the engine beneath it: the theme is set once at start and again only for sound or colors, never
// over another plugin's look unless the person picks, /tare theme and the pane, Keep, the one-time ask, and the
// state the Backdrop draws from.

import { describe, expect, mock, test } from 'claude-code/testing'

import { MINUTE, NOW, PANE, BAND, START, TERMINAL, backdrop, ledger, tare, world } from './world'
import { CHECKS } from '../../hooks/check'
import { gaugeOf } from '../../hooks/features/look/active'
import { EMPTY_STATE } from '../../hooks/features/look/types'
import { solo } from '../solo'

const LOOK = (look: string) => solo('look', { theme: look })
const text = async (ui: { find: (q: { type?: string; key?: string; text?: string | RegExp }) => Promise<{ text?: string } | undefined> }, q: RegExp) =>
  (await ui.find({ type: 'Text', text: q }))?.text

describe('at session start', () => {
  test('none: no theme set, nothing cleared, whatever stands is left alone', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    w.owner = 'neon'
    await $.session.start(START)
    expect([w.sets.length, w.clears]).toEqual([0, 0])
  })

  test('none: Tare clears only when its own look is the one showing', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    w.owner = 'tare'
    await $.session.start(START)
    expect([w.sets.length, w.clears]).toEqual([0, 1])
    expect(w.owner).toBeNull()
  })

  test('a chosen look is set once, whole: colors and a backdrop, and Tare owns it', LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    expect(w.sets).toHaveLength(1)
    expect(w.sets[0]?.colors).toBeDefined()
    expect(w.sets[0]?.backdrop).toBeDefined()
    expect(w.owner).toBe('tare')
    expect(w.clears).toBe(0)
  })

  test("another plugin's look standing: not set over, and nothing cleared", LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    w.owner = 'neon'
    await $.session.start(START)
    expect([w.sets.length, w.clears]).toEqual([0, 0])
    expect(w.owner).toBe('neon')
  })

  test('where nothing draws a look (the terminal) the set is still made once and is not an error', LOOK('thermal'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    w.isDrawn = false
    await $.session.start(TERMINAL)
    expect(w.sets).toHaveLength(1)
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await text(ui, /Tare has looks/)).toBeUndefined()
    await ui.unmount()
  })
})

describe('setting it again', () => {
  test('only when sound or colors must change: the cache steps (cooling, cold), then the line, never for the level', LOOK('balance'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    w.ledger = ledger({ ctx: 100_000, cacheAt: NOW, ttl: '1h' })
    await $.session.start(START)
    expect(w.sets).toHaveLength(1)
    // The context steps with no theme set: level goes through state.
    w.ledger = ledger({ ctx: 180_000, cacheAt: NOW, ttl: '1h' })
    await clock.advance(30 * MINUTE)
    expect(w.sets).toHaveLength(1)
    // 55 minutes on: cooling, a step a theme's cooling sound follows.
    await clock.advance(25 * MINUTE)
    expect(w.sets).toHaveLength(2)
    // 61 minutes: cold.
    await clock.advance(6 * MINUTE)
    expect(w.sets).toHaveLength(3)
    // Quiet again for an hour.
    await clock.advance(60 * MINUTE)
    expect(w.sets).toHaveLength(3)
    // A new call warms it: one set for the change.
    const later = NOW + 130 * MINUTE
    w.ledger = ledger({ ctx: 320_000, cacheAt: later, ttl: '1h' })
    await clock.advance(MINUTE)
    expect(w.sets).toHaveLength(4)
  })

  test('the line crossed alone sets nothing (no look changes its colors or sound there)', LOOK('balance'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    w.ledger = ledger({ ctx: 100_000, cacheAt: NOW, ttl: '1h' })
    await $.session.start(START)
    w.ledger = ledger({ ctx: 320_000, cacheAt: NOW, ttl: '1h' })
    await clock.advance(5 * MINUTE)
    expect(w.sets).toHaveLength(1)
  })

  test('throttled: a second change inside a minute waits for the next tick after the minute', LOOK('balance'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    // A 5m cache, called at the start: warm for 3 minutes, cooling for 2, cold at +5 min.
    w.ledger = ledger({ ctx: 100_000, cacheAt: NOW, ttl: '5m' })
    await $.session.start(START)
    await clock.advance(5 * MINUTE)
    expect(w.sets).toHaveLength(3)
    // A new call warms it 30 s after that set: inside the minute, so it waits.
    w.ledger = ledger({ ctx: 100_000, cacheAt: NOW + 5 * MINUTE + 30_000, ttl: '5m' })
    await clock.advance(30_000)
    expect(w.sets).toHaveLength(3)
    // The tick a minute after the set sets it.
    await clock.advance(30_000)
    expect(w.sets).toHaveLength(4)
  })

  test("not while another plugin's look is the one showing, and not for a look not chosen", LOOK('balance'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    w.ledger = ledger({ ctx: 100_000, cacheAt: NOW, ttl: '5m' })
    await $.session.start(START)
    w.owner = 'neon'
    await clock.advance(10 * MINUTE)
    expect(w.sets).toHaveLength(1)
  })

  test('with look none the tick sets nothing', LOOK('none'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    w.ledger = ledger({ ctx: 100_000, cacheAt: NOW, ttl: '5m' })
    await $.session.start(START)
    await clock.advance(10 * MINUTE)
    expect([w.sets.length, w.clears]).toEqual([0, 0])
  })
})

describe('/tare theme', () => {
  test('on the desktop it opens the Look pane', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    expect((await $.command.run(tare('theme'))).text).toContain('Look pane open')
    expect(w.opened).toContain('look')
  })

  test('in the terminal it prints the list and how to set one, and opens nothing', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(TERMINAL)
    const said = (await $.command.run(tare('theme'))).text ?? ''
    expect(said).toContain('balance, meniscus, thermal')
    expect(said).toContain('/tare theme <balance|meniscus|thermal|none>')
    expect(said).toContain("Now: the app's look")
    expect(w.opened).toEqual([])
  })

  test('/tare theme <name> shows it, mirrors it into the store, and writes the option last', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    expect((await $.command.run(tare('theme Thermal'))).text).toBe('look kept: Thermal.')
    expect(w.sets).toHaveLength(1)
    expect(w.store.get('look')).toEqual({ look: 'thermal', at: NOW, via: 'config' })
    expect(w.configs).toEqual([{ key: 'tare.lookTheme', value: 'thermal' }])
  })

  test('a pick is the person asking: it goes over another plugin\'s look', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    w.owner = 'neon'
    await $.session.start(START)
    await $.command.run(tare('theme balance'))
    expect(w.sets).toHaveLength(1)
    expect(w.owner).toBe('tare')
  })

  test('none clears only Tare\'s own look, and still writes the option', LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    expect((await $.command.run(tare('theme none'))).text).toBe("look kept: the app's look.")
    expect(w.clears).toBe(1)
    expect(w.configs).toEqual([{ key: 'tare.lookTheme', value: 'none' }])
    // Another plugin's look is not Tare's to clear.
    w.owner = 'neon'
    await $.command.run(tare('theme app'))
    expect(w.clears).toBe(1)
  })

  test('a name that is not a look says the list', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const said = (await $.command.run(tare('theme neon'))).text ?? ''
    expect(said).toContain('"neon" is not a look')
    expect(said).toContain('balance, meniscus, thermal')
    expect(w.configs).toEqual([])
  })

  test('where the setting is managed (a deny) or refuses, the store alone keeps it, and the person is told', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    w.deny = 'managed by your organization'
    await $.session.start(START)
    const said = (await $.command.run(tare('theme meniscus'))).text ?? ''
    expect(said).toContain('on this machine only')
    expect(w.store.get('look')).toEqual({ look: 'meniscus', at: NOW, via: 'store' })
  })

  test('/tare with no theme word still answers as before', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    world(on)
    await $.session.start(START)
    expect((await $.command.run(tare(''))).text).toContain('look')
  })
})

describe('the Look pane', () => {
  test('four cards: Try a card, then Keep or Back; Back puts the kept look back', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    for (const title of ['Balance', 'Meniscus', 'Thermal', "The app's look (kept)"]) expect(await text(ui, new RegExp(`^${title.replace(/[()']/g, '\\$&')}$`))).toBeDefined()
    expect(await ui.find({ key: 'keep-balance' })).toBeUndefined()
    await ui.press({ key: 'try-balance' })
    expect(w.sets).toHaveLength(1)
    expect(w.configs).toEqual([])
    await ui.unmount()
    const trying = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await text(trying, /^Balance \(trying\)$/)).toBeDefined()
    expect(await trying.find({ key: 'keep-balance' })).toBeDefined()
    await trying.press({ key: 'back' })
    // Back to the app's own look: Tare's own trial is cleared.
    expect(w.clears).toBe(1)
    expect(w.configs).toEqual([])
    await trying.unmount()
  })

  test('Keep writes the option, mirrors the store, and ends the try before the reload', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'try-meniscus' })
    await ui.unmount()
    const trying = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await trying.press({ key: 'keep-meniscus' })
    expect(w.configs).toEqual([{ key: 'tare.lookTheme', value: 'meniscus' }])
    expect(w.store.get('look')).toMatchObject({ look: 'meniscus', via: 'config' })
    await trying.unmount()
    const after = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await after.find({ key: 'keep-meniscus' })).toBeUndefined()
    expect(await text(after, /^Meniscus \(kept\)$/)).toBeDefined()
    await after.unmount()
  })

  test("trying a look warns when it would replace another plugin's, and only then", LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const plain = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await text(plain, /Trying replaces/)).toBeUndefined()
    await plain.unmount()
    w.owner = 'neon'
    const warned = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await text(warned, /Trying replaces/)).toBe("Trying replaces neon's look; /reload-plugins brings it back.")
    await warned.unmount()
  })

  test("the pane uses ThemeKeys only, never one mode's hex, while a look shows (light mode stays readable)", LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    for (const owner of [null, 'neon'] as const) {
      w.owner = owner
      const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
      const hex = /^#[0-9a-f]{3,8}$/i
      for (const type of ['Text', 'Box'])
        for (const el of await ui.findAll({ type })) {
          for (const key of ['color', 'borderColor', 'backgroundColor']) {
            const value = (el.props as Record<string, unknown> | undefined)?.[key]
            expect(`${type} ${key} ${typeof value === 'string' && hex.test(value)}`).toBe(`${type} ${key} false`)
          }
        }
      await ui.unmount()
    }
  })

  test('Keep, through the guarded press, still toasts what it kept', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'try-balance' })
    await ui.unmount()
    const trying = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await trying.press({ key: 'keep-balance' })
    expect(w.toasts).toContain('look kept: Balance.')
    await trying.unmount()
  })

  test('the pane draws on mobile too', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...PANE, surface: 'mobile' })
    expect(await text(ui, /^Balance$/)).toBeDefined()
    await ui.unmount()
  })
})

describe('the Backdrop', () => {
  const beneath = (on: Parameters<typeof world>[0]) =>
    on('ui.render', ($, e) => {
      const { Text } = $.ui.resolve(e)
      return <Text>beneath</Text>
    })

  test("draws the active look's scene with the number in its words, on the desktop and mobile only", LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    beneath(on)
    w.ledger = ledger({ ctx: 214_000, cacheAt: NOW, ttl: '1h' })
    await $.session.start(START)
    for (const surface of ['desktop', 'mobile'] as const) {
      const ui = await $.ui.mount({ ...backdrop(), surface })
      expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe('Context 214k of 300k, 86k to the line; cache warm (60 min to cold)')
      await ui.unmount()
    }
    const term = await $.ui.mount({ ...backdrop(), surface: 'terminal' })
    expect(await ui_text(term)).toBe('beneath')
    await term.unmount()
  })

  test("leaves another plugin's scene, and a scene of no look of ours, to what is beneath", LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    world(on)
    beneath(on)
    await $.session.start(START)
    for (const props of [backdrop('balance', 'neon'), backdrop('lagoon')]) {
      const ui = await $.ui.mount({ ...props, surface: 'desktop' })
      expect(await ui_text(ui)).toBe('beneath')
      await ui.unmount()
    }
  })

  test('redraws with the state: a 5k step of context reaches the words', LOOK('thermal'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    beneath(on)
    w.ledger = ledger({ ctx: 100_000, cacheAt: NOW, ttl: '1h' })
    await $.session.start(START)
    w.ledger = ledger({ ctx: 332_000, cacheAt: NOW, ttl: '1h' })
    await clock.advance(30_000)
    const ui = await $.ui.mount({ ...backdrop('thermal'), surface: 'desktop' })
    expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe('Context 332k, 32k past the 300k line; cache warm (60 min to cold)')
    await ui.unmount()
  })
})

describe('the Backdrop, fresh', () => {
  test('minutes to cold come from the cold time and the clock, not the last published step', LOOK('balance'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    w.ledger = ledger({ ctx: 214_000, cacheAt: NOW, ttl: '1h' })
    await $.session.start(START)
    // Twenty minutes later nothing steps the published state (still warm, same 5k of context): a redraw must not go back.
    await clock.advance(20 * MINUTE)
    const ui = await $.ui.mount({ ...backdrop(), surface: 'desktop' })
    expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe('Context 214k of 300k, 86k to the line; cache warm (40 min to cold)')
    await ui.unmount()
  })

  test('the Svg is interactive, so the look can react to the pointer', LOOK('thermal'), async ($, on) => {
    mock.clock(on, { now: NOW })
    world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...backdrop('thermal'), surface: 'desktop' })
    expect((await ui.find({ type: 'Svg' }))?.props?.isInteractive).toBe(true)
    await ui.unmount()
  })
})

const ui_text = async (ui: { find: (q: { type: string }) => Promise<{ text?: string } | undefined> }) => (await ui.find({ type: 'Text' }))?.text

describe('the one-time ask', () => {
  const keys = ['look-balance', 'look-meniscus', 'look-thermal', 'look-keep']

  test('a low-priority band row names the looks; nothing sets by itself', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await text(ui, /^Tare has looks:$/)).toBeDefined()
    for (const key of keys) expect(await ui.find({ key }), key).toBeDefined()
    expect(await ui.find({ key: 'look-keep' })).toMatchObject({ props: { label: "Keep the app's look" } })
    expect([w.sets.length, w.configs.length, w.clears]).toEqual([0, 0, 0])
    await ui.unmount()
  })

  test('Keep the app\'s look answers it for good: recorded, no look set, the row gone, here and in a later session', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    await ui.press({ key: 'look-keep' })
    await ui.unmount()
    expect(w.store.get('lookAsked')).toEqual({ answer: 'keep', at: NOW })
    expect([w.sets.length, w.configs.length]).toEqual([0, 0])
    const again = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await again.find({ key: 'look-keep' })).toBeUndefined()
    await again.unmount()
    // A new session reads the answer from the store.
    await $.session.start(START)
    const fresh = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await fresh.find({ key: 'look-keep' })).toBeUndefined()
    await fresh.unmount()
  })

  test('pressing a look records the answer and sets that look', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    await ui.press({ key: 'look-thermal' })
    await ui.unmount()
    expect(w.store.get('lookAsked')).toEqual({ answer: 'thermal', at: NOW })
    expect(w.sets).toHaveLength(1)
    expect(w.configs).toEqual([{ key: 'tare.lookTheme', value: 'thermal' }])
  })

  test('already answered in another session: not shown; a tick learns an answer given elsewhere', LOOK('none'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    w.store.set('lookAsked', { answer: 'keep', at: NOW })
    await clock.advance(30_000)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ key: 'look-keep' })).toBeUndefined()
    await ui.unmount()
  })

  test('not shown where no look draws, with a look already chosen, or while a survey holds the band', LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ key: 'look-keep' })).toBeUndefined()
    await ui.unmount()
  })

  test('a survey holds the band', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'desktop' })
    expect(await ui.find({ key: 'look-keep' })).toBeUndefined()
    await ui.unmount()
  })
})

describe('a pick in one live session reaches the others', () => {
  test('a newer mirrored pick is followed on the next tick', LOOK('none'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    w.store.set('look', { look: 'meniscus', at: NOW + 1000, via: 'config' })
    await clock.advance(30_000)
    expect(w.sets).toHaveLength(1)
    // Followed once: the same record is not acted on again.
    await clock.advance(5 * MINUTE)
    expect(w.sets).toHaveLength(1)
    // Another session keeps the app's look: Tare's own look is cleared here.
    w.store.set('look', { look: 'none', at: NOW + 6 * MINUTE, via: 'config' })
    await clock.advance(30_000)
    expect(w.clears).toBe(1)
  })

  test("not over another plugin's look", LOOK('none'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    w.owner = 'neon'
    await $.session.start(START)
    w.store.set('look', { look: 'meniscus', at: NOW + 1000, via: 'config' })
    await clock.advance(30_000)
    expect(w.sets).toHaveLength(0)
  })

  test('a record older than this session is not followed; a stale mirror is rewritten from the option', LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { look: { look: 'thermal', at: NOW - MINUTE, via: 'config' } })
    await $.session.start(START)
    expect(w.sets).toHaveLength(1)
    expect(w.store.get('look')).toEqual({ look: 'balance', at: NOW, via: 'config' })
  })

  test("a choice the store holds alone (a managed setting) is the choice at start", LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { look: { look: 'thermal', at: NOW - MINUTE, via: 'store' } })
    await $.session.start(START)
    expect(w.sets).toHaveLength(1)
    expect(w.store.get('look')).toEqual({ look: 'thermal', at: NOW - MINUTE, via: 'store' })
  })
})

describe('the ask counts any answer', () => {
  test('/tare theme <look> answers the ask, so going back to none never asks again', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    await $.command.run(tare('theme balance'))
    expect(w.store.get('lookAsked')).toEqual({ answer: 'balance', at: NOW })
    await $.command.run(tare('theme none'))
    // the first answer stands
    expect(w.store.get('lookAsked')).toEqual({ answer: 'balance', at: NOW })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ key: 'look-keep' })).toBeUndefined()
    await ui.unmount()
  })

  test("the app's own look kept by command is the answer keep", LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    await $.command.run(tare('theme none'))
    expect(w.store.get('lookAsked')).toEqual({ answer: 'keep', at: NOW })
  })
})

describe('/tare theme demo', () => {
  test('cooling at 2 minutes left: the backdrop shows it, the sound follows, and off returns to the real state', LOOK('thermal'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    w.ledger = ledger({ ctx: 214_000, cacheAt: NOW, ttl: '1h' })
    await $.session.start(START)
    const before = w.sets.length
    expect((await $.command.run(tare('theme demo cooling'))).text ?? '').toContain('demo cooling')
    const ui = await $.ui.mount({ ...backdrop('thermal'), surface: 'desktop' })
    expect((await ui.find({ type: 'Svg' }))?.props?.alt).toContain('cache cooling (2 min to cold)')
    expect(w.sets.length).toBe(before + 1)
    await $.command.run(tare('theme demo off'))
    expect((await ui.find({ type: 'Svg' }))?.props?.alt).toBe('Context 214k of 300k, 86k to the line; cache warm (60 min to cold)')
    await ui.unmount()
  })

  test('over is 332k with the cache warm; cold has no minutes left; warm is a plain frame', LOOK('balance'), async ($, on) => {
    mock.clock(on, { now: NOW })
    world(on)
    await $.session.start(START)
    const said: string[] = []
    for (const word of ['over', 'cold', 'warm']) {
      await $.command.run(tare(`theme demo ${word}`))
      const ui = await $.ui.mount({ ...backdrop('balance'), surface: 'desktop' })
      said.push(String((await ui.find({ type: 'Svg' }))?.props?.alt))
      await ui.unmount()
    }
    expect(said[0]).toBe('Context 332k, 32k past the 300k line; cache warm (38 min to cold)')
    expect(said[1]).toMatch(/cache cold$/)
    expect(said[2]).toMatch(/cache warm \(38 min to cold\)$/)
  })

  test('with no look showing it says to pick one, and a bad word says the list', LOOK('none'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    expect((await $.command.run(tare('theme demo cooling'))).text).toContain('no look to demo')
    expect((await $.command.run(tare('theme demo boil'))).text).toContain('warm|cooling|cold|over|off')
    expect(w.sets).toHaveLength(0)
  })

  test('the real state does not undo a demo until off', LOOK('balance'), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    w.ledger = ledger({ ctx: 100_000, cacheAt: NOW, ttl: '1h' })
    await $.session.start(START)
    await $.command.run(tare('theme demo over'))
    await clock.advance(5 * MINUTE)
    const ui = await $.ui.mount({ ...backdrop('balance'), surface: 'desktop' })
    expect((await ui.find({ type: 'Svg' }))?.props?.alt).toContain('332k')
    await $.command.run(tare('theme demo off'))
    expect((await ui.find({ type: 'Svg' }))?.props?.alt).toContain('100k')
    await ui.unmount()
  })
})

describe('/tare check has a look group', () => {
  test('rows for the ask, each look in the demo states, the pane in light and dark, and sound; /tare theme demo is named', () => {
    const rows = CHECKS.filter(c => c.feature === 'look')
    expect(rows.map(c => c.id)).toEqual(['look/ask', 'look/balance', 'look/meniscus', 'look/thermal', 'look/pane', 'look/sound'])
    for (const c of rows) expect(c.how.kind).toBe('look')
    const hints = rows.map(c => (c.how.kind === 'look' ? c.how.hint : '')).join('\n')
    for (const word of ['warm', 'cooling', 'cold', 'over', 'off']) expect(hints).toContain(word)
    expect(hints).toContain('/tare theme demo')
    expect(hints).toContain('lookAsked')
  })
})

describe('the accessor the band calls (themeGauge reads which look shows, gaugeOf is the pure part)', () => {
  const state = { ...EMPTY_STATE, ctx: 214_300, calls: [200_000, 214_300] }

  test("the look's gauge for the state it is given: the exact context, not the published step", () => {
    const node = gaugeOf('meniscus', state)
    expect(node?.type).toBe('Svg')
    if (node?.type !== 'Svg') return
    expect(node.props.alt).toBe('Context 214k of 300k, 86k to the line')
    expect(node.props.source).toContain('hairline')
    expect(gaugeOf('thermal', state)).not.toEqual(node)
    expect(gaugeOf('balance', state)?.type).toBe('Svg')
  })

  test("null for none: the shared ruler is the band's", () => {
    expect(gaugeOf('none', state)).toBeNull()
  })
})

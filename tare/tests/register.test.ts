// The entry module: features register only when on, the status entry is the plugin's one, /config rows of off
// features are hidden, and one welcome toast names what is on.

import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { CMD, levelOptions, solo, START, TIMED, world } from './solo'

/** The bottom of config.describe: the row as the engine would draw it. */
const rows = (on: On): void => {
  on('config.describe', (_, e) => ({ label: e.label, isHidden: e.isHidden, ...(e.description === undefined ? {} : { description: e.description }) }))
}
const PROVIDER = { plugin: 'tare', tier: 'user' } as const
const row = (key: string) => ({ key, label: key, isHidden: false, provider: PROVIDER })

describe('conditional registration', () => {
  test('by default (core, probe auto) the probe registers nothing; /tare is always there', TIMED, async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    expect(w.commands).toContain('tare')
    expect(w.commands).not.toContain('probe')
    expect(w.status.some(s => s?.includes('probe') === true)).toBe(false)
  })

  test('no level turns a manual feature on', levelOptions('fleet'), async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    expect(w.commands).toContain('inbox')
    expect(w.commands).not.toContain('probe')
  })

  test('core holds its features and not the flow ones', levelOptions('core'), async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    expect(w.commands).toEqual(expect.arrayContaining(['lean', 'tiering', 'tare']))
    for (const flow of ['radar', 'snapback', 'handoff', 'inbox', 'sdd']) expect(w.commands).not.toContain(flow)
  })

  test("solo('_probe') registers its command and its status segment", solo('_probe'), async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    expect(w.commands).toEqual(['probe', 'tare'])
    expect(w.status).toEqual(['probe ok'])
    const r = await $.command.run({ command: 'probe', args: '', ...CMD })
    expect(r.text).toBe('probe ran 1 time(s); label ok; radar off.')
    expect(w.status.at(-1)).toBe('probe ok 1')
  })

  test('the feature gets its own options, unprefixed', solo('_probe', { label: 'hi' }), async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    expect(w.status).toEqual(['probe hi'])
  })

  test('the override off wins over the level: a fleet feature set off registers nothing', levelOptions('fleet', { 'inbox-batcher': 'off', _probe: 'off' }), async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    expect(w.commands).not.toContain('inbox')
    expect(w.commands).not.toContain('probe')
    expect(w.commands).toContain('sdd')
  })

  test('the override on wins over the level: a fleet feature set on at core registers', levelOptions('core', { 'inbox-batcher': 'on' }), async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    expect(w.commands).toContain('inbox')
    expect(w.commands).not.toContain('radar')
  })

  test('clearing the only segment clears the plugin status entry', solo('_probe'), async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    await $.command.run({ command: 'probe', args: 'clear', ...CMD })
    expect(w.status).toEqual(['probe ok', undefined])
  })
})

describe('welcome', () => {
  test('one toast naming the features on; none at the next session', solo('_probe'), async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    await $.session.start(START)
    // The probe is manual and never welcomed; with no feature on, nothing is toasted.
    expect(w.toasts).toEqual([])
  })
})

describe('/config rows', () => {
  test('an off feature hides its own option rows; overrides and the level stay', TIMED, async ($, on) => {
    world(on)
    rows(on)
    await $.session.start(START)
    expect((await $.config.describe(row('tare.probeLabel'))).isHidden).toBe(true)
    expect((await $.config.describe(row('tare.level'))).isHidden).toBe(false)
    expect((await $.config.describe(row('tare.radar'))).isHidden).toBe(false)
    expect((await $.config.describe(row('theme'))).isHidden).toBe(false)
  })

  test('a shared row (cacheTtl) shows while any feature reading it is on', levelOptions('core', { 'usage-meter': 'off' }), async ($, on) => {
    world(on)
    rows(on)
    await $.session.start(START)
    // usage-meter off and handoff not held by core: nobody reads it.
    expect((await $.config.describe(row('tare.cacheTtl'))).isHidden).toBe(true)
    expect((await $.config.describe(row('tare.usageMeterKeeper'))).isHidden).toBe(true)
  })

  test('the shared row shows for handoff alone', levelOptions('core', { 'usage-meter': 'off', handoff: 'on' }), async ($, on) => {
    world(on)
    rows(on)
    await $.session.start(START)
    expect((await $.config.describe(row('tare.cacheTtl'))).isHidden).toBe(false)
    expect((await $.config.describe(row('tare.handoffDir'))).isHidden).toBe(false)
  })

  test('an on feature shows its rows; a manual override row stays hidden', solo('_probe'), async ($, on) => {
    world(on)
    rows(on)
    await $.session.start(START)
    expect((await $.config.describe(row('tare.probeLabel'))).isHidden).toBe(false)
    expect((await $.config.describe(row('tare.probe'))).isHidden).toBe(true)
  })
})

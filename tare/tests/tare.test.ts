// The /tare command: the overview, and /tare level through the config API or the words to do it by hand.

import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { ConfigSetResult, On } from 'claude-code'

import { CATALOG } from '../hooks/catalog'
import { HELP, LEVEL_KEY, overviewText, parseArgs, VERSION } from '../hooks/tare'
import { CMD, levelOptions, solo, START, TIMED, world } from './solo'

const run = async ($: Engine, args: string): Promise<string> => (await $.command.run({ command: 'tare', args, ...CMD })).text ?? ''

/** The bottom of config.set: records the call and answers as given. */
const configSet = (on: On, answer: (key: string, value: unknown) => ConfigSetResult): { key: string; value: unknown }[] => {
  const calls: { key: string; value: unknown }[] = []
  on('config.set', (_, e) => {
    calls.push({ key: e.key, value: e.value })
    return answer(e.key, e.value)
  })
  return calls
}

describe('parseArgs', () => {
  test('reads show, set, a bad level and help', () => {
    expect(parseArgs('')).toEqual({ kind: 'show' })
    expect(parseArgs('level')).toEqual({ kind: 'show' })
    expect(parseArgs(' LEVEL  Flow ')).toEqual({ kind: 'set', level: 'flow' })
    expect(parseArgs('level turbo')).toEqual({ kind: 'bad', text: 'turbo' })
    expect(parseArgs('level flow now')).toEqual({ kind: 'bad', text: 'flow now' })
    expect(parseArgs('radar on')).toEqual({ kind: 'help' })
    expect(parseArgs('check')).toEqual({ kind: 'check', sub: 'open' })
    expect(parseArgs(' Check RESULTS ')).toEqual({ kind: 'check', sub: 'results' })
    expect(parseArgs('check clear')).toEqual({ kind: 'check', sub: 'clear' })
    expect(parseArgs('check now')).toEqual({ kind: 'help' })
    expect(parseArgs('doctor')).toEqual({ kind: 'doctor' })
    expect(parseArgs('doctor please')).toEqual({ kind: 'help' })
  })
})

describe('/tare', () => {
  test('shows the level and each feature with why it is on or off', TIMED, async ($, on) => {
    world(on)
    await $.session.start(START)
    const text = await run($, '')
    expect(text).toStartWith(`tare ${VERSION} at level core`)
    expect(text).toContain('on  usage-meter (from core): cost in the status entry')
    expect(text).toContain('off radar (from flow)')
    expect(text).toContain('off sdd (from fleet)')
    expect(text).not.toContain('_probe')
  })

  test('an override shows as such; a manual feature shows only when on', solo('_probe'), async ($, on) => {
    world(on)
    await $.session.start(START)
    const text = await run($, '')
    expect(text).toContain('off usage-meter (override off)')
    expect(text).toContain('on  _probe (override on)')
  })

  test('at flow the flow features are on', levelOptions('flow', { handoff: 'off' }), async ($, on) => {
    world(on)
    await $.session.start(START)
    const text = await run($, 'level')
    expect(text).toStartWith(`tare ${VERSION} at level flow`)
    expect(text).toContain('on  radar (from flow): zero-token watcher')
    expect(text).toContain('off handoff (override off)')
  })

  // "Does this setting apply here?": the options this load of the plugin got, as it got them.
  test('lists the options this session loaded that differ from their defaults, or says none', levelOptions('flow', { handoff: 'off' }), async ($, on) => {
    world(on)
    await $.session.start(START)
    expect(await run($, '')).toEndWith('options this session loaded, where not the default: handoff=off, level=flow')
    expect(overviewText(CATALOG, {})).toEndWith('options this session loaded, where not the default: none')
    // The engine hands over every option with its default filled in: those are not news.
    expect(overviewText(CATALOG, { turfMinutes: 16, turfGit: 'note', level: 'core', checksEditTimeoutSeconds: 45 })).toEndWith(
      'options this session loaded, where not the default: checksEditTimeoutSeconds=45, turfMinutes=16',
    )
  })
})

describe('/tare level', () => {
  test('sets the option through the config API', TIMED, async ($, on) => {
    world(on)
    const calls = configSet(on, (_, value) => ({ value: value as string }))
    await $.session.start(START)
    expect(await run($, 'level flow')).toBe('level set to flow; tare reloads with it.')
    expect(calls).toEqual([{ key: LEVEL_KEY, value: 'flow' }])
  })

  test('the level in force needs no change', levelOptions('flow'), async ($, on) => {
    world(on)
    const calls = configSet(on, (_, value) => ({ value: value as string }))
    await $.session.start(START)
    expect(await run($, 'level flow')).toBe('already at level flow.')
    expect(calls).toEqual([])
  })

  test('a deny says what to run by hand', TIMED, async ($, on) => {
    world(on)
    configSet(on, () => ({ deny: 'a managed setting owns it' }))
    await $.session.start(START)
    expect(await run($, 'level fleet')).toBe(
      'level not changed (a managed setting owns it). Run /config tare.level=fleet, or pick Level under tare in /config; tare reloads with the new level.',
    )
  })

  test('a config API that throws says what to run by hand', TIMED, async ($, on) => {
    world(on)
    configSet(on, () => {
      throw new Error('no row tare.level')
    })
    await $.session.start(START)
    const text = await run($, 'level flow')
    expect(text).toStartWith('level not changed (')
    expect(text).toContain('Run /config tare.level=flow')
  })

  test('a word that is no level is refused with the help', TIMED, async ($, on) => {
    world(on)
    await $.session.start(START)
    expect(await run($, 'level turbo')).toBe(`"turbo" is not a level. ${HELP}`)
    expect(HELP).toBe('/tare shows what is on; /tare level <core|flow|fleet> sets the level; /tare check opens the surface check (results, clear); /tare doctor checks the setup.')
  })
})

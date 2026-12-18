import { describe, expect, test } from 'claude-code/testing'

import { CATALOG, SHARED_OPTIONS } from '../hooks/catalog'
import { enabled, featuresAt, holds, idOf, isLevel, levelOf, overrideOf, ownOptions, prefixed, verdict } from '../hooks/levels'
import type { CatalogEntry } from '../hooks/levels'

const F = (name: string, level: CatalogEntry['level'], options: string[] = []): CatalogEntry => ({
  name,
  id: idOf(name),
  title: name,
  level,
  blurb: '',
  options,
  shared: [],
  skills: [],
})

const SAMPLE = [F('usage-meter', 'core'), F('radar', 'flow', ['gitSeconds']), F('inbox-batcher', 'fleet'), F('_probe', 'manual')]

describe('levels', () => {
  test('a level holds its own features and every lower level', () => {
    expect(holds('core', 'core')).toBe(true)
    expect(holds('core', 'flow')).toBe(false)
    expect(holds('flow', 'core')).toBe(true)
    expect(holds('flow', 'fleet')).toBe(false)
    expect(holds('fleet', 'core')).toBe(true)
    expect(holds('fleet', 'flow')).toBe(true)
    expect(holds('fleet', 'fleet')).toBe(true)
  })

  test('manual is held by no level', () => {
    expect(holds('core', 'manual')).toBe(false)
    expect(holds('fleet', 'manual')).toBe(false)
  })

  test('featuresAt is cumulative and keeps catalog order', () => {
    expect(featuresAt('core', SAMPLE)).toEqual(['usage-meter'])
    expect(featuresAt('flow', SAMPLE)).toEqual(['usage-meter', 'radar'])
    expect(featuresAt('fleet', SAMPLE)).toEqual(['usage-meter', 'radar', 'inbox-batcher'])
  })

  test('the real catalog: core six, flow fourteen, fleet eighteen', () => {
    expect(featuresAt('core', CATALOG)).toEqual(['look', 'usage-meter', 'lean-gate', 'tiering-guard', 'sessions', 'feedback'])
    expect(featuresAt('flow', CATALOG)).toEqual(['look', 'usage-meter', 'lean-gate', 'tiering-guard', 'sessions', 'feedback', 'radar', 'turf', 'fanout', 'papercut', 'checks', 'shadow-undo', 'condense', 'handoff'])
    expect(featuresAt('fleet', CATALOG)).toHaveLength(18)
    expect(featuresAt('fleet', CATALOG).slice(14)).toEqual(['inbox-batcher', 'board', 'fleet-skills', 'sdd'])
  })

  test('levelOf defaults to core for unset and unknown values', () => {
    expect(levelOf({})).toBe('core')
    expect(levelOf({ level: 'flow' })).toBe('flow')
    expect(levelOf({ level: 'FLOW' })).toBe('core')
    expect(levelOf({ level: 3 })).toBe('core')
    expect(isLevel('fleet')).toBe(true)
    expect(isLevel('manual')).toBe(false)
  })

  test('overrideOf reads on and off, anything else is auto', () => {
    expect(overrideOf({ radar: 'on' }, 'radar')).toBe('on')
    expect(overrideOf({ radar: 'off' }, 'radar')).toBe('off')
    expect(overrideOf({ radar: 'auto' }, 'radar')).toBe('auto')
    expect(overrideOf({ radar: true }, 'radar')).toBe('auto')
    expect(overrideOf({}, 'radar')).toBe('auto')
  })
})

describe('enabled', () => {
  const radar = F('radar', 'flow')
  const meter = F('usage-meter', 'core')
  const probe = F('_probe', 'manual')

  test('auto follows the level', () => {
    expect(enabled(radar, { level: 'core' })).toBe(false)
    expect(enabled(radar, { level: 'flow' })).toBe(true)
    expect(enabled(radar, { level: 'fleet', radar: 'auto' })).toBe(true)
    expect(enabled(meter, {})).toBe(true)
  })

  test('on and off win over the level', () => {
    expect(enabled(radar, { level: 'core', radar: 'on' })).toBe(true)
    expect(enabled(meter, { level: 'fleet', usageMeter: 'off' })).toBe(false)
  })

  test('a manual feature is on only when its override says on', () => {
    expect(enabled(probe, { level: 'fleet' })).toBe(false)
    expect(enabled(probe, { level: 'core', probe: 'on' })).toBe(true)
  })

  test('verdict says what decided', () => {
    expect(verdict(radar, { level: 'flow' })).toEqual({ isOn: true, why: 'level' })
    expect(verdict(radar, { level: 'flow', radar: 'off' })).toEqual({ isOn: false, why: 'override' })
  })
})

describe('option names', () => {
  test('ids are camelCase folder names without a leading underscore', () => {
    expect(idOf('usage-meter')).toBe('usageMeter')
    expect(idOf('inbox-batcher')).toBe('inboxBatcher')
    expect(idOf('fleet-skills')).toBe('fleetSkills')
    expect(idOf('sdd')).toBe('sdd')
    expect(idOf('_probe')).toBe('probe')
  })

  test('the catalog ids are the override option names the plugin declares', () => {
    expect(CATALOG.filter(f => f.level !== 'manual').map(f => f.id)).toEqual([
      'look',
      'usageMeter',
      'leanGate',
      'tieringGuard',
      'sessions',
      'feedback',
      'radar',
      'turf',
      'fanout',
      'papercut',
      'checks',
      'shadowUndo',
      'condense',
      'handoff',
      'inboxBatcher',
      'board',
      'fleetSkills',
      'sdd',
    ])
  })

  test('a feature option is prefixed with its id, and ownOptions strips the prefix', () => {
    expect(prefixed('radar', 'gitSeconds')).toBe('radarGitSeconds')
    const radar = F('radar', 'flow', ['gitSeconds', 'wake'])
    expect(ownOptions({ level: 'flow', radarGitSeconds: 10, radarWake: false, usageMeterKeeper: 'auto' }, radar)).toEqual({
      gitSeconds: 10,
      wake: false,
    })
    expect(ownOptions({}, radar)).toEqual({})
  })
})

describe('naming rule and shared options', () => {
  test('one rule: options.json names are bare and the plugin prefixes them once (handoff dir is handoffDir)', () => {
    const handoff = CATALOG.find(f => f.name === 'handoff')
    expect(handoff?.options).toContain('dir')
    expect(handoff?.options.some(o => o.startsWith('handoff'))).toBe(false)
    for (const f of CATALOG) for (const o of f.options) expect(o.startsWith(f.id) && /[A-Z]/.test(o.charAt(f.id.length))).toBe(false)
  })

  test('the cache TTL is one shared option both the meter and handoff read, by its own name', () => {
    expect(SHARED_OPTIONS).toEqual([{ name: 'cacheTtl', usedBy: ['usage-meter', 'handoff'] }])
    const handoff = CATALOG.find(f => f.name === 'handoff')
    const meter = CATALOG.find(f => f.name === 'usage-meter')
    if (handoff === undefined || meter === undefined) throw new Error('catalog')
    expect(ownOptions({ handoffDir: 'notes', cacheTtl: '5m', usageMeterKeeper: 'auto' }, handoff)).toEqual({ dir: 'notes', cacheTtl: '5m' })
    expect(ownOptions({ cacheTtl: '1h', usageMeterKeeper: 'auto' }, meter)).toEqual({ keeper: 'auto', cacheTtl: '1h' })
    expect(meter.options).not.toContain('cacheTtl')
  })
})

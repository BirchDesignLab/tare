// The one-time store migration: lean-gate's and usage-meter's old store files carried into tare's one store, once,
// never over a value tare has, never touching the old files.

import { describe, expect, mock, test } from 'claude-code/testing'
import type { FsEntry, On } from 'claude-code'

import { dropSiblings, isOldStore, isSiblingKey, MIGRATED_KEY, migrationText, planMigration } from '../hooks/shared/migrate'
import { levelOptions, START } from './solo'

const STORE_DIR = 'C:/Users/dev/.claude/plugins/store'

const LEAN_OLD = {
  on: {
    global: ['mod:usage-meter', 'plugin:usage-meter', 'mod:tiering-guard', 'plugin:superpowers', 'mcp:claude_ai_Gmail', 'plugin:lean-sessions', 'mod:sdd-kit'],
    repos: { 'C:/git/demo': ['plugin:radar', 'plugin:caveman'] },
    off: { global: ['mod:coach', 'skills:user'], repos: { 'C:/git/demo': ['mod:suite', 'mcp:x'] } },
  },
  defaults: 3,
  modes: { 'sess-a': { late: false, told: true, at: 1 } },
  toldHidden: { x: 1 },
  'last:C:/git/demo': { a: 1 },
}
const METER_OLD = { learnedTtl: { ttl: '1h', at: 5, gapMs: 700_000 }, hours: [1, 2, 3], welcomed: true }

type Seen = { written: string[]; read: string[]; toasts: string[]; store: Map<string, unknown> }

/** The disk beneath tare: the store folder's files, read-only; what tare reads and writes is recorded. */
const disk = (on: On, files: Record<string, unknown>, store: Record<string, unknown> = {}): Seen => {
  const seen: Seen = { written: [], read: [], toasts: [], store: new Map(Object.entries(store)) }
  // tare's own store, in memory and open to the test.
  on('store.get', (_, e) => ({ value: seen.store.get(e.key) }))
  on('store.set', (_, e) => {
    seen.store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    seen.store.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...seen.store.keys()] }))
  mock.clock(on, { now: 1_792_700_000_000 })
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\Users\\dev' : undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('fs.list', (_, e) => {
    const listing: FsEntry[] = e.path.replace(/\\/g, '/') === STORE_DIR ? Object.keys(files).map(name => ({ name, kind: 'file', size: 1, mtimeMs: 0, isLink: false })) : []
    return { value: listing }
  })
  on('fs.read', (_, e) => {
    const path = e.path.replace(/\\/g, '/')
    seen.read.push(path)
    const name = path.startsWith(`${STORE_DIR}/`) ? path.slice(STORE_DIR.length + 1) : ''
    const found = files[name]
    if (found === undefined) throw new Error(`ENOENT: ${e.path}`)
    return { value: typeof found === 'string' ? found : JSON.stringify(found) }
  })
  on('fs.write', (_, e) => {
    seen.written.push(e.path)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  return seen
}

/** Only the probe on: the migration is the entry module's, whatever features are on. */
const ENTRY_ONLY = levelOptions('core', { 'usage-meter': 'off', 'lean-gate': 'off', 'tiering-guard': 'off', sessions: 'off', look: 'off', feedback: 'off' })

describe('pure', () => {
  test('old store names: the plugin, then the generic-build-tools or tare marketplace, then a hash', () => {
    expect(isOldStore('lean-gate_generic-build-tools-45743a15ea0a.json', 'lean-gate')).toBe(true)
    expect(isOldStore('usage-meter_tare-81f9a10e0e30.json', 'usage-meter')).toBe(true)
    expect(isOldStore('usage-meter_generic-build-tools-81f9.json', 'lean-gate')).toBe(false)
    expect(isOldStore('lean-gate_other-market-1.json', 'lean-gate')).toBe(false)
    expect(isOldStore('lean-gate_generic-build-tools-1.txt', 'lean-gate')).toBe(false)
  })

  test('sibling keys are the old marketplace plugins by mod: or plugin:; others stay', () => {
    for (const key of ['mod:usage-meter', 'plugin:lean-sessions', 'mod:sdd-kit', 'plugin:coach', 'mod:suite']) expect(isSiblingKey(key)).toBe(true)
    for (const key of ['plugin:superpowers', 'mcp:radar', 'skills:user', 'mod:anthropic-skills', 3]) expect(isSiblingKey(key)).toBe(false)
  })

  test('dropSiblings takes them out of global, every repo and both off lists', () => {
    expect(dropSiblings(LEAN_OLD.on)).toEqual({
      global: ['plugin:superpowers', 'mcp:claude_ai_Gmail'],
      repos: { 'C:/git/demo': ['plugin:caveman'] },
      off: { global: ['skills:user'], repos: { 'C:/git/demo': ['mcp:x'] } },
    })
  })

  test('the plan copies only keys tare lacks, the first old store that has one wins, and says what it carried', () => {
    const plan = planMigration(
      [
        { plugin: 'usage-meter', values: { hours: [9] } },
        { plugin: 'usage-meter', values: METER_OLD },
        { plugin: 'lean-gate', values: LEAN_OLD },
      ],
      key => key === 'modes',
    )
    expect(plan.set.map(([k]) => k)).toEqual(['on', 'defaults', 'learnedTtl', 'hours'])
    expect(plan.set.find(([k]) => k === 'hours')?.[1]).toEqual([9])
    expect(plan.said).toEqual(["lean-gate's on/off list", "usage-meter's learned cache TTL", "usage-meter's usual hours"])
    expect(migrationText(plan.said)).toBe(
      "carried over from the old plugins: lean-gate's on/off list, usage-meter's learned cache TTL, usage-meter's usual hours (their files are left as they were).",
    )
    expect(migrationText([])).toBeUndefined()
  })
})

describe('at session start', () => {
  test('carries lean-gate and usage-meter values into the store once, in the welcome toast, and leaves the old files alone', ENTRY_ONLY, async ($, on) => {
    const seen = disk(on, {
      'lean-gate_generic-build-tools-45743a15ea0a.json': LEAN_OLD,
      'usage-meter_generic-build-tools-81f9a10e0e30.json': METER_OLD,
      'radar_generic-build-tools-3894db97a850.json': { told: 1 },
      'cc-plugin-agents-md_builtin-b049b47b3618.json': { on: 'not ours' },
    })
    await $.session.start(START)
    expect(seen.store.get('on')).toEqual(dropSiblings(LEAN_OLD.on))
    expect(seen.store.get('defaults')).toBe(3)
    expect(seen.store.get('modes')).toEqual(LEAN_OLD.modes)
    expect(seen.store.get('learnedTtl')).toEqual(METER_OLD.learnedTtl)
    expect(seen.store.get('hours')).toEqual([1, 2, 3])
    // Not asked for: lean-gate's toldHidden and last:<repo>, usage-meter's welcomed.
    expect(seen.store.get('toldHidden')).toBeUndefined()
    expect(seen.store.get('last:C:/git/demo')).toBeUndefined()
    expect(seen.store.get(MIGRATED_KEY)).toBe(1)
    expect(seen.toasts).toEqual([
      "carried over from the old plugins: lean-gate's on/off list, lean-gate's session modes, usage-meter's learned cache TTL, usage-meter's usual hours (their files are left as they were).",
    ])
    expect(seen.read.some(p => p.includes('radar_') || p.includes('cc-plugin-agents-md'))).toBe(false)
    expect(seen.written.filter(p => p.includes('/plugins/store/'))).toEqual([])

    // Already migrated: the next session reads nothing and says nothing.
    seen.read.length = 0
    await $.session.start(START)
    expect(seen.read).toEqual([])
    expect(seen.toasts).toHaveLength(1)
  })

  test('a tare-era store file counts too, and a value tare already has is never overwritten', ENTRY_ONLY, async ($, on) => {
    const seen = disk(on, { 'usage-meter_tare-81f9a10e0e30.json': METER_OLD, 'lean-gate_tare-1.json': 'not json' }, { hours: [7, 7] })
    await $.session.start(START)
    expect(seen.store.get('hours')).toEqual([7, 7])
    expect(seen.store.get('learnedTtl')).toEqual(METER_OLD.learnedTtl)
    expect(seen.store.get('on')).toBeUndefined()
    expect(seen.toasts).toEqual(["carried over from the old plugins: usage-meter's learned cache TTL (their files are left as they were)."])
  })

  test('nothing to migrate: no toast, and the flag is set so it never looks again', ENTRY_ONLY, async ($, on) => {
    const seen = disk(on, { 'radar_generic-build-tools-1.json': { told: 1 } })
    await $.session.start(START)
    expect(seen.toasts).toEqual([])
    expect(seen.store.get(MIGRATED_KEY)).toBe(1)
  })

  test('already migrated: the old files are not read again', ENTRY_ONLY, async ($, on) => {
    const seen = disk(on, { 'lean-gate_generic-build-tools-1.json': LEAN_OLD }, { [MIGRATED_KEY]: 1 })
    await $.session.start(START)
    expect(seen.read).toEqual([])
    expect(seen.store.get('on')).toBeUndefined()
    expect(seen.toasts).toEqual([])
  })

  test("runs before the features: lean-gate's first session starts from the carried list", levelOptions('core', { 'usage-meter': 'off', 'tiering-guard': 'off', sessions: 'off', look: 'off', feedback: 'off' }), async ($, on) => {
    const seen = disk(on, { 'lean-gate_generic-build-tools-1.json': LEAN_OLD })
    on('session.id', () => ({ value: 'sess-1' }))
    on('session.repo', () => ({ value: null }))
    on('command.list', () => ({ value: [] }))
    on('tool.list', () => ({ value: [] }))
    on('settings.read', () => ({ value: {} }))
    await $.session.start(START)
    // lean-gate stores DEFAULT_ON (empty) at a first session with no list; here it kept the carried one.
    expect(seen.store.get('on')).toEqual(dropSiblings(LEAN_OLD.on))
  })
})

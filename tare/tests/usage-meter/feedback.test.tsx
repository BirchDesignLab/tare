// usage-meter's feedback signals: a held Keep warm that did not hold, a priced cache miss, a refused Compact.
// Tare with usage-meter and feedback on; the world is the one cache.test.tsx uses, cut down.

import type { ModelUsage, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { Hold } from '../../hooks/features/usage-meter/state'
import { also, MOUNT_MS, solo } from '../solo'

const MINUTE = 60_000
const OCT_22 = Date.UTC(2026, 9, 22, 18, 0)
const HOLD_PATH = 'C:\\Users\\dev\\.claude\\usage-meter\\keeper\\sess-1.json'
const COLD: ModelUsage = { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 20_000, cache_creation_input_tokens: 280_000 }
const WARM: ModelUsage = { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 295_000, cache_creation_input_tokens: 5000 }
const WALK = { timeoutMs: 15_000 }
const BOTH = { timeoutMs: MOUNT_MS, options: { ...also(solo('usage-meter'), 'feedback').options } }
const FIVE = { timeoutMs: MOUNT_MS, options: { ...BOTH.options, cacheTtl: '5m' } }
const BAND = {
  plugin: 'tare',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: { hasSurvey: false, isWorking: false, isCollapsed: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
} as const

const world = (on: On, files: Map<string, string>, toasts: string[]) => {
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: 'C:\\git\\demo' }))
  on('session.repo', () => ({ value: null }))
  on('session.version', () => ({ value: { version: '2.1.308' } }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('settings.read', () => ({ value: { promptCacheTtl: '1h' } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.exists', (_, e) => ({ value: files.has(e.path) }))
  on('fs.read', (_, e) => {
    const text = files.get(e.path)

    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)

    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
}

const answering = (on: On, usages: ModelUsage[]) =>
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: { ...(usages.shift() ?? WARM), model: 'claude-opus-5-5' },
    }
  })

const step = async ($: Engine, turnId: string) => {
  await $.turn.start({ text: 'go', turnId })
  const stream = $.turn.step({ turnId, index: 0, model: 'claude-opus-5-5', effort: 'high', messageCount: 1 })
  let read = await stream.next()
  while (read.done !== true) read = await stream.next()
  await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId, reason: 'answer' })
}

/** The records written to the feedback files, parsed. */
const written = (files: Map<string, string>): Record<string, unknown>[] =>
  [...files.entries()]
    .filter(([path]) => path.includes('feedback'))
    .flatMap(([, text]) => text.split('\n').filter(l => l !== ''))
    .map(l => JSON.parse(l) as Record<string, unknown>)

test('a Keep warm with nothing to fork writes keeper:nothing-to-fork', FIVE, async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD])
  on('model.fork', () => ({ value: { isAnswered: false, reason: 'nothing-to-fork' as const } }))

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  files.set(HOLD_PATH, JSON.stringify({ hold: 'warm', at: OCT_22 + 10_000 } satisfies Hold))
  await clock.advance(4.5 * MINUTE)
  const got = written(files).filter(r => r.source === 'tare/usage-meter')
  expect(got).toHaveLength(1)
  expect(got[0]).toMatchObject({ signature: 'keeper:nothing-to-fork', tool: 'tare', vendor: 'claude', session: 'sess-1' })
})

test('a Keep warm ping that missed the cache writes keeper:missed; one that held writes nothing', FIVE, async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD])
  const forks: ModelUsage[] = [COLD, WARM]
  on('model.fork', () => ({ value: { isAnswered: true, text: 'ok', usage: forks.shift() ?? WARM } }))

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  files.set(HOLD_PATH, JSON.stringify({ hold: 'warm', at: OCT_22 + 10_000 } satisfies Hold))
  await clock.advance(4.5 * MINUTE)
  expect(written(files).map(r => r.signature)).toEqual(['keeper:missed'])
})

test('a ping that fails writes keeper:error', FIVE, async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD])
  on('model.fork', () => ({ deny: 'overloaded' }))

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  files.set(HOLD_PATH, JSON.stringify({ hold: 'warm', at: OCT_22 + 10_000 } satisfies Hold))
  await clock.advance(4.5 * MINUTE)
  const sigs = written(files).map(r => r.signature)
  expect(sigs).toContain('keeper:error')
  expect(sigs).not.toContain('keeper:missed')
})

test('a rebuild after the TTL lapsed writes cache:ttl with its cost in cents; an unclassified miss writes nothing', { ...BOTH, timeoutMs: 15_000 }, async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD, COLD, COLD])

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(5 * MINUTE)
  await step($, 't2') // inside the TTL: unknown cause, not mapped
  expect(written(files)).toEqual([])
  await clock.advance(61 * MINUTE)
  await step($, 't3')
  const got = written(files)
  expect(got).toHaveLength(1)
  expect(got[0]).toMatchObject({ signature: 'cache:ttl', source: 'tare/usage-meter' })
  const detail = got[0]?.detail as { cents: number; tokensK: number }
  expect(detail.cents).toBeGreaterThan(50)
  expect(detail.tokensK).toBe(280)
})

test('a Compact the engine refuses writes toast:compact-refused', { ...BOTH, timeoutMs: 15_000 }, async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, toasts)
  answering(on, [COLD])
  on('command.run', { command: 'compact' }, () => {
    throw new Error('past a Stop')
  })
  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'terminal', isInteractive: true })
  await step($, 't1')
  await clock.advance(20_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'compact-handover' })
  await ui.unmount()
  await clock.advance(1)
  expect(toasts.some(t => t.startsWith('Compact refused:'))).toBe(true)
  const got = written(files)
  expect(got).toHaveLength(1)
  expect(got[0]).toMatchObject({ signature: 'toast:compact-refused', source: 'tare/usage-meter' })
  expect(JSON.stringify(got[0])).not.toContain('Stop')
})

test('with feedback off the meter writes no signal', { ...solo('usage-meter'), ...WALK }, async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD, COLD])
  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(61 * MINUTE)
  await step($, 't2')
  expect(written(files)).toEqual([])
})

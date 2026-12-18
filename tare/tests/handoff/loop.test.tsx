// handoff's compaction-loop breaker: tare with handoff on and every other feature off.

import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { solo } from '../solo'

const ROOT = 'C:/git/demo'
const SUMMARY = [{ role: 'user', text: 'Summary: radar built.', toolUses: [] }]

type W = { aborts: string[]; notes: string[]; toasts: string[] }

const world = (on: On, notify: 'sent' | 'no-surface' = 'sent'): W => {
  const w: W = { aborts: [], notes: [], toasts: [] }
  mock.store(on, { welcomed: ['handoff'] })
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.root', () => ({ value: ROOT }))
  on('settings.read', () => ({ value: {} }))
  on('fs.read', () => ({ deny: 'ENOENT' }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__tare__${e.name}` } }))
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.compact', () => ({ messages: SUMMARY }) as never)
  on('turn.abort', (_, e) => {
    w.aborts.push(e.turnId)
    return { value: undefined }
  })
  on('ui.notify', (_, e) => {
    w.notes.push(e.text)
    return { value: notify === 'sent' ? { isSent: true as const, channel: 'kitty' as const } : { isSent: false as const, reason: 'no-surface' as const } }
  })
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  return w
}

const begin = async ($: Engine, on: On, notify?: 'sent' | 'no-surface') => {
  const clock = mock.clock(on, { now: Date.UTC(2026, 11, 1, 12, 0) })
  const w = world(on, notify)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't1' })
  const compact = async (trigger: 'auto' | 'manual' | 'plugin' = 'auto', agentId?: string) => {
    await $.session.compact({ trigger, messages: [{ role: 'user', text: 'build radar', toolUses: [] }], ...(agentId === undefined ? {} : { agentId }) } as never)
    await clock.advance(1)
  }
  const calls = async (n: number, agentId?: string) => {
    for (let i = 0; i < n; i++) await $.tool.call({ tool: 'Read', file_path: `${ROOT}/a.ts`, ...(agentId === undefined ? {} : { agentId }) } as never)
  }
  return { w, compact, calls }
}

test('the third auto compaction under 10 calls apart, no prompt between: the turn ends and a notification names /handoff transcript', solo('handoff', { loopCompactions: 3 }), async ($, on) => {
  const { w, compact, calls } = await begin($, on)
  await compact()
  await calls(4)
  await compact()
  await calls(9)
  expect(w.aborts).toEqual([])
  await compact()
  expect(w.aborts).toEqual(['t1'])
  expect(w.notes).toHaveLength(1)
  expect(w.notes[0]).toContain('/handoff transcript')
  expect(w.toasts).toEqual([])
})

test('with no surface for a notification, a toast says it instead', solo('handoff', { loopCompactions: 3 }), async ($, on) => {
  const { w, compact } = await begin($, on, 'no-surface')
  for (let i = 0; i < 3; i++) await compact()
  expect(w.aborts).toEqual(['t1'])
  expect(w.toasts.at(-1)).toContain('/handoff transcript')
})

// #29: a compaction a plugin asks for ($.session.compact()) carries trigger `plugin`; /compact typed, or sent by
// $.command.run, carries `manual`. Neither is the engine compacting a full context on its own.
test('a plugin or a manual compaction never counts toward the loop, however close together', solo('handoff', { loopCompactions: 3 }), async ($, on) => {
  const { w, compact } = await begin($, on)
  for (const trigger of ['plugin', 'manual', 'plugin', 'manual', 'plugin', 'plugin'] as const) await compact(trigger)
  expect(w.aborts).toEqual([])
  expect(w.notes).toEqual([])
  await compact()
  await compact()
  expect(w.aborts).toEqual([])
})

test('ten calls between compactions, a manual compaction, or a subagent compaction do not count', solo('handoff', { loopCompactions: 3 }), async ($, on) => {
  const { w, compact, calls } = await begin($, on)
  await compact()
  await calls(10)
  await compact()
  await compact('manual')
  await compact()
  await compact('auto', 'agent-1')
  await compact('auto', 'agent-1')
  await calls(20, 'agent-1')
  await compact()
  expect(w.aborts).toEqual([])
  await compact()
  expect(w.aborts).toEqual(['t1'])
})

test("a prompt the person types resets the count; a model's prompt does not", solo('handoff', { loopCompactions: 3 }), async ($, on) => {
  const { w, compact } = await begin($, on)
  await compact()
  await compact()
  await $.prompt.submit({ text: 'keep going', wait: false, origin: { kind: 'composer' } })
  await compact()
  await compact()
  expect(w.aborts).toEqual([])
  await $.prompt.submit({ text: 'lane note', wait: false, origin: { kind: 'model' } } as never)
  await compact()
  expect(w.aborts).toEqual(['t1'])
})

test('off by default (loopCompactions 0): no compaction run ends a turn', solo('handoff'), async ($, on) => {
  const { w, compact } = await begin($, on)
  for (let i = 0; i < 5; i++) await compact()
  expect(w.aborts).toEqual([])
  expect(w.notes).toEqual([])
})

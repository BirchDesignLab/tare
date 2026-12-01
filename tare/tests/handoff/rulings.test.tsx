// handoff's rulings: tare with handoff on and every other feature off.

import type { ModelUsage, On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { addRuling, MAX_CHARS, MAX_RULINGS, rulingsSection, withRulings } from '../../hooks/features/handoff/rulings'
import { also, solo } from '../solo'

const ROOT = 'C:/git/demo'
const RULINGS = 'C:/Users/dev/.claude/tare/rulings'
const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
const WARM: ModelUsage = { input_tokens: 354, output_tokens: 4551, cache_read_input_tokens: 288_808, cache_creation_input_tokens: 13_261 }
const REPLY = ['<!-- file: 12-01-26-rules -->', '# Handoff 12-01-26: rules', '', '## Open', '', '1. Nothing.', '', '## Resume prompt', '', '```', 'Read {{HANDOFF}}.', '```'].join('\n')

type W = { files: Map<string, string>; instructions: (string | undefined)[]; forks: string[]; id: { value: string }; registered: string[] }

const world = (on: On, commands: { name: string; source: string; plugin?: string }[] = []): W => {
  const w: W = { files: new Map(), instructions: [], forks: [], id: { value: 'sess-1' }, registered: [] }
  mock.store(on, { welcomed: ['handoff'] })
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.repo', () => ({ value: { root: ROOT, remote: null, internal: false, name: null } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: `${ROOT}\nmaster\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.id', () => ({ value: w.id.value }))
  on('session.root', () => ({ value: ROOT }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.messages', () => ({ value: [] }))
  on('settings.read', () => ({ value: {} }))
  const key = (path: string) => path.replace(/\\/g, '/')
  on('fs.read', (_, e) => {
    const text = w.files.get(key(e.path))
    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    w.files.set(key(e.path), e.text)
    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('command.list', () => ({ value: commands as never }))
  on('command.register', (_, e) => {
    w.registered.push(e.name)
    return { value: { command: e.name } }
  })
  on('tool.register', (_, e) => ({ value: { tool: `mcp__tare__${e.name}` } }))
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('session.compact', (_, e) => {
    w.instructions.push(e.instructions)
    return { messages: [{ role: 'user', text: 'Summary.', toolUses: [] }] } as never
  })
  on('model.fork', (_, e) => {
    w.forks.push(e.prompt)
    return { value: { isAnswered: true, text: REPLY, usage: WARM } }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  return w
}

const begin = async ($: Engine, on: On, commands?: { name: string; source: string; plugin?: string }[]) => {
  const clock = mock.clock(on, { now: Date.UTC(2026, 11, 1, 12, 0) })
  const w = world(on, commands)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  return { w, clock }
}

const rule = async ($: Engine, args: string, command = 'rule') => (await $.command.run({ command, args, ...CMD })).text
const read = ($: Engine) => $.tool.call({ tool: 'Read', file_path: `${ROOT}/a.ts` } as never)

describe('pure parts', () => {
  test('a ruling is cut at 300 characters, the list holds 30, the section numbers them verbatim', solo('handoff'), () => {
    expect(addRuling([], 'x'.repeat(MAX_CHARS + 5))).toEqual({ list: ['x'.repeat(MAX_CHARS)], cut: 5 })
    const full = Array.from({ length: MAX_RULINGS }, (_, i) => `r${i}`)
    expect(addRuling(full, 'one more')).toBe('full')
    expect(rulingsSection(['Use pnpm, never npm.', 'No new deps.'])).toBe('## Rulings\n\n1. Use pnpm, never npm.\n2. No new deps.')
    expect(rulingsSection([])).toBe('')
  })

  test('a handoff that left the rulings out gets the section before Open; one that kept them is left alone', solo('handoff'), () => {
    const body = '# Handoff\n\n## Open\n\n1. x\n'
    expect(withRulings(body, ['No new deps.'])).toBe('# Handoff\n\n## Rulings\n\n1. No new deps.\n\n## Open\n\n1. x\n')
    const kept = '# Handoff\n\n## Rulings\n\n1. No new deps.\n\n## Open\n'
    expect(withRulings(kept, ['No new deps.'])).toBe(kept)
    expect(withRulings(body, [])).toBe(body)
  })
})

test('/rule adds, lists numbered, drops; kept per session under tare/rulings; a long one is cut and says so', solo('handoff'), async ($, on) => {
  const { w } = await begin($, on)
  expect(await rule($, 'list')).toBe('no rulings yet: /rule <text> records one.')
  expect(await rule($, 'Use pnpm, never npm.')).toBe('ruling 1 recorded. /rule list shows them.')
  expect(await rule($, `${'y'.repeat(310)}`)).toBe('ruling 2 recorded, cut to 300 characters (10 left out). /rule list shows them.')
  expect(await rule($, 'list')).toBe(`rulings (2 of 30):\n1. Use pnpm, never npm.\n2. ${'y'.repeat(300)}`)
  expect(JSON.parse(w.files.get(`${RULINGS}/sess-1.json`) ?? '{}').rulings).toHaveLength(2)
  expect(await rule($, 'drop 3')).toBe('no ruling 3: /rule list shows 2.')
  expect(await rule($, 'drop 1')).toBe('ruling 1 dropped: "Use pnpm, never npm." 1 left.')
  expect(await rule($, '')).toBe(`rulings (1 of 30):\n1. ${'y'.repeat(300)}`)
})

test('a full list refuses the 31st and says how to make room', solo('handoff'), async ($, on) => {
  const { w } = await begin($, on)
  w.files.set(`${RULINGS}/sess-1.json`, JSON.stringify({ v: 1, rulings: Array.from({ length: 30 }, (_, i) => `r${i}`) }))
  expect(await rule($, 'one more')).toBe('the list is full (30 rulings): /rule drop <n> makes room.')
})

test('a compaction gets the rulings verbatim; the first main tool result after it gets one line restating them, the next none', solo('handoff'), async ($, on) => {
  const { w } = await begin($, on)
  await rule($, 'Use pnpm, never npm.')
  expect((await read($)).context ?? []).toEqual([])
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'build', toolUses: [] }] } as never)
  expect(w.instructions[0]).toContain('## Rulings\n\n1. Use pnpm, never npm.')
  await $.tool.call({ tool: 'Read', file_path: `${ROOT}/a.ts`, agentId: 'agent-1' } as never)
  const after = await read($)
  expect(after.context).toHaveLength(1)
  expect(after.context?.[0]).toContain('1. Use pnpm, never npm.')
  expect((await read($)).context ?? []).toEqual([])
})

test('with no rulings a compaction and its next result are as before', solo('handoff'), async ($, on) => {
  const { w } = await begin($, on)
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'build', toolUses: [] }] } as never)
  expect(w.instructions[0] ?? '').not.toContain('## Rulings')
  expect((await read($)).context ?? []).toEqual([])
})

test('a handoff carries the rulings in the fork prompt and the saved file', solo('handoff'), async ($, on) => {
  const { w, clock } = await begin($, on)
  await rule($, 'No new deps.')
  await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(60_000)
  await $.command.run({ command: 'handoff', args: '', ...CMD })
  await clock.advance(1)
  expect(w.forks[0]).toContain('## Rulings\n\n1. No new deps.')
  expect(w.files.get(`${ROOT}/docs/handoffs/12-01-26-rules.md`) ?? '').toContain('## Rulings\n\n1. No new deps.\n\n## Open')
})

test('a saved handoff is published: the sessions presence file carries its path and time', also(solo('handoff'), 'sessions'), async ($, on) => {
  const { w, clock } = await begin($, on)
  await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(60_000)
  await $.command.run({ command: 'handoff', args: '', ...CMD })
  await clock.advance(20_000)
  const own = JSON.parse(w.files.get('C:/Users/dev/.claude/tare/sessions/2026-12/sess-1.json') ?? '{}') as { pub?: { handoff?: { path: string; at: number } } }
  expect(own.pub?.handoff?.path).toBe(`${ROOT}/docs/handoffs/12-01-26-rules.md`)
  expect(typeof own.pub?.handoff?.at).toBe('number')
})

test('/clear: the rulings follow into the new conversation, and its first tool result restates them', solo('handoff'), async ($, on) => {
  const { w } = await begin($, on)
  await rule($, 'No new deps.')
  await $.session.end({ sessionId: 'sess-1', reason: 'clear', resume: { id: 'sess-1' } } as never)
  w.id.value = 'sess-2'
  expect((await read($)).context?.[0]).toContain('1. No new deps.')
  expect(await rule($, 'list')).toBe('rulings (1 of 30):\n1. No new deps.')
  expect(w.files.has(`${RULINGS}/sess-2.json`)).toBe(true)
})

test('rule is free: registered as rule; taken by another plugin: registered as ruling', solo('handoff'), async ($, on) => {
  const { w } = await begin($, on, [{ name: 'rule', source: 'plugin', plugin: 'other' }])
  expect(w.registered).toContain('ruling')
  expect(w.registered).not.toContain('rule')
  expect(await rule($, 'No new deps.', 'ruling')).toBe('ruling 1 recorded. /ruling list shows them.')
})

test('free: registered as rule', solo('handoff'), async ($, on) => {
  const { w } = await begin($, on, [{ name: 'rule', source: 'plugin', plugin: 'tare' }])
  expect(w.registered).toContain('rule')
})

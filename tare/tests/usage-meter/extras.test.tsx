import type { ModelUsage, On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { solo } from '../solo'

import { ledgerSummary, overBudget, questionOf, receiptText } from '../../hooks/features/usage-meter/extras'
import { applyStep, newLedger } from '../../hooks/features/usage-meter/ledger'

const OCT_22 = Date.UTC(2026, 9, 22, 18, 0)
const LEDGER_PATH = 'C:\\Users\\dev\\.claude\\usage-meter\\2026-10\\sess-1.json'
const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
// About $0.06 a call on Opus 5.5 at the 1h rate.
const WARM: ModelUsage = { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 195_000, cache_creation_input_tokens: 5000 }

describe('extras, pure', () => {
  test('a receipt leaves out what is zero', solo('usage-meter'), () => {
    expect(receiptText({ calls: 7, cost: 0.84, polls: 2, errors: 1, rebuild: 0 })).toBe('7 calls · $0.84 · 2 polls · 1 error')
    expect(receiptText({ calls: 1, cost: 0.06, polls: 0, errors: 0, rebuild: 1.2 }, 'budget')).toBe(
      '1 call · $0.06 · cache rebuilt $1.20 · stopped: budget',
    )
  })

  test('the budget stop is off at 0 and names the limit it passed', solo('usage-meter'), () => {
    expect(overBudget({ calls: 500, cost: 90 }, { usd: 0, calls: 0 })).toBeUndefined()
    expect(overBudget({ calls: 3, cost: 5.2 }, { usd: 5, calls: 0 })).toBe('$5.20 since your last prompt (budget $5.00)')
    expect(overBudget({ calls: 40, cost: 1 }, { usd: 5, calls: 40 })).toBe('40 calls since your last prompt (budget 40)')
  })

  test('the question drops the subcommand and outer quotes', solo('usage-meter'), () => {
    expect(questionOf('ask "why was Tuesday expensive?"')).toBe('why was Tuesday expensive?')
    expect(questionOf('ask   what cost most')).toBe('what cost most')
    expect(questionOf('ask')).toBe('')
  })

  test('the summary names days with weekdays, sessions with their repo and waste', solo('usage-meter'), () => {
    let l = newLedger({ sessionId: 's1', path: '/m/2026-10/s1.json', startedAt: OCT_22, cwd: 'C:/git/demo' })
    l = applyStep(l, { at: OCT_22, day: '2026-10-20', kind: 'main', model: 'claude-opus-5-5', usage: WARM, cost: 4.5 })
    const text = ledgerSummary([l], '2026-10-22')
    expect(text).toContain('Today: 2026-10-22 (Thu)')
    expect(text).toContain('2026-10-20 Tue $4.50 1 calls 1 sessions')
    expect(text).toContain('opus-5-5 $4.50')
    expect(text).toContain('2026-10-20 Tue demo $4.50 1 calls peak 200k opus-5-5')
    expect(text).toContain('2026-10-20 Tue: demo $4.50 (1 calls, peak 200k, opus-5-5)')
  })
})

type World = { files: Map<string, string>; logs: string[]; notes: string[]; aborts: string[]; asked: string[] }

const world = (on: On): World => {
  const w: World = { files: new Map(), logs: [], notes: [], aborts: [], asked: [] }
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('turn.abort', (_, e) => {
    w.aborts.push(e.turnId)

    return { value: undefined }
  })
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: 'C:\\git\\demo' }))
  on('session.repo', () => ({ value: null }))
  on('session.version', () => ({ value: { version: '2.1.308' } }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('settings.read', () => ({ value: { promptCacheTtl: '1h' } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.exists', (_, e) => ({ value: w.files.has(e.path.replace(/\//g, '\\')) }))
  on('fs.read', (_, e) => {
    const text = w.files.get(e.path.replace(/\//g, '\\'))

    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    w.files.set(e.path.replace(/\//g, '\\'), e.text)

    return { value: undefined }
  })
  on('fs.list', (_, e) => ({
    value: [...w.files.keys()]
      .filter(path => path.startsWith(`${e.path.replace(/\//g, '\\')}\\`))
      .map(path => ({ name: path.split('\\').at(-1) ?? '', kind: 'file' as const, size: 0, mtimeMs: 0, isLink: false })),
  }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', (_, e) => {
    if (e.to !== 'debug') w.logs.push(e.text)

    return { value: undefined }
  })
  on('ui.notify', (_, e) => {
    w.notes.push(e.text)

    return { value: { isSent: true, channel: 'kitty' as const } }
  })
  on('ui.panes', () => ({ value: [] }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: { stdout: '', stderr: '', interrupted: false } }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn' as const, usage: { ...WARM, model: 'claude-opus-5-5' } }
  })

  return w
}

const steps = async ($: Engine, turnId: string, n: number) => {
  for (let index = 0; index < n; index++) {
    const stream = $.turn.step({ turnId, index, model: 'claude-opus-5-5', effort: 'high', messageCount: 1 })
    let read = await stream.next()
    while (read.done !== true) read = await stream.next()
  }
}

const START = { cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true } as const

test('a receipt after each main turn in a terminal: its calls, cost, polls and errors', solo('usage-meter'), async ($, on) => {
  const w = world(on)
  mock.clock(on, { now: OCT_22 })
  await $.session.start({ ...START, surface: 'terminal' })
  await $.turn.start({ text: 'go', turnId: 't1' })
  await steps($, 't1', 2)
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
  expect(w.logs).toHaveLength(1)
  expect(w.logs[0]).toMatch(/^usage-meter: 2 calls · \$0\.\d\d · 1 poll$/)
})

test('receipts off: no line', solo('usage-meter', { receipts: false }), async ($, on) => {
  const w = world(on)
  mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await steps($, 't1', 1)
  await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
  expect(w.logs).toEqual([])
})

test('the budget stop ends the turn past N calls, once, and the next unprompted turn too; a prompt resets it', solo('usage-meter', { stopTurnCalls: 3 }), async ($, on) => {
  const w = world(on)
  const clock = mock.clock(on, { now: OCT_22 })
  await $.session.start({ ...START, surface: 'terminal' })
  await $.prompt.submit({ text: 'run the suite', origin: { kind: 'composer' }, wait: false })
  await $.turn.start({ text: 'run the suite', turnId: 't1' })
  await steps($, 't1', 2)
  expect(w.aborts).toEqual([])
  await steps($, 't1', 2)
  await clock.advance(1)
  expect(w.aborts).toEqual(['t1'])
  expect(w.notes).toEqual(['Turn stopped: 3 calls since your last prompt (budget 3). Send a prompt to go on.'])
  await $.turn.complete({ answer: '', durationMs: 1000, isAborted: true, turnId: 't1', reason: 'aborted' })
  expect(w.logs.at(-1)).toMatch(/stopped: budget$/)

  // A task notification wakes the loop: still no prompt from the person, so that turn stops too.
  await $.turn.start({ text: '', turnId: 't2' })
  await clock.advance(1)
  expect(w.aborts).toEqual(['t1', 't2'])
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: true, turnId: 't2', reason: 'aborted' })
  expect(w.notes).toHaveLength(1)

  await $.prompt.submit({ text: 'go on', origin: { kind: 'composer' }, wait: false })
  await $.turn.start({ text: 'go on', turnId: 't3' })
  await steps($, 't3', 2)
  await clock.advance(1)
  expect(w.aborts).toEqual(['t1', 't2'])
})

test('after a budget stop, a slash command the person types counts as going on', solo('usage-meter', { stopTurnCalls: 3 }), async ($, on) => {
  const w = world(on)
  const clock = mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  await $.prompt.submit({ text: 'run the suite', origin: { kind: 'composer' }, wait: false })
  await $.turn.start({ text: 'run the suite', turnId: 't1' })
  await steps($, 't1', 4)
  await clock.advance(1)
  expect(w.aborts).toEqual(['t1'])
  await $.turn.complete({ answer: '', durationMs: 1000, isAborted: true, turnId: 't1', reason: 'aborted' })

  await $.prompt.submit({ text: '/review', origin: { kind: 'composer' }, command: { name: 'review', args: '' }, wait: false })
  await $.turn.start({ text: '/review', turnId: 't2' })
  await steps($, 't2', 1)
  await clock.advance(1)
  expect(w.aborts).toEqual(['t1'])
})

test('the budget stop is off by default', solo('usage-meter'), async ($, on) => {
  const w = world(on)
  const clock = mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await steps($, 't1', 30)
  await clock.advance(1)
  expect(w.aborts).toEqual([])
})

test('/meter ask sends Haiku the ledger summary and answers with its text and price', solo('usage-meter'), async ($, on) => {
  const w = world(on)
  mock.clock(on, { now: OCT_22 })
  on('model.complete', (_, e) => {
    w.asked.push(`${e.model}|${typeof e.prompt === 'string' ? e.prompt : ''}`)

    return { value: { isAnswered: true, text: 'Tuesday ran 1 session at $0.12.', usage: { input_tokens: 1200, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  await $.session.start(START)
  expect((await $.command.run({ command: 'meter', args: 'ask', ...CMD })).text).toBe('Usage: /meter ask "why was Tuesday expensive?"')
  await $.turn.start({ text: 'go', turnId: 't1' })
  await steps($, 't1', 2)
  await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
  const answer = await $.command.run({ command: 'meter', args: 'ask "why was Thursday expensive?"', ...CMD })
  expect(w.files.has(LEDGER_PATH)).toBe(true)
  expect(w.asked).toHaveLength(1)
  expect(w.asked[0]).toMatch(/^haiku\|<ledger>\nToday: 2026-10-22 \(Thu\)/)
  expect(w.asked[0]).toContain('Question: why was Thursday expensive?')
  expect(answer.text).toMatch(/^Tuesday ran 1 session at \$0\.12\.\n\n\(Haiku over 1 ledgers, 1k in, about \$0\.\d+\.\)$/)
})

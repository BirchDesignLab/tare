// checks' done gate: the command the person set runs when a main turn that edited a file ends with an answer, and a
// failure starts at most `doneRetries` follow-up turns per prompt the person typed. Each loop-safety rule has a test.

import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { asksPerson, doneConfigOf, followUpText, parseDone } from '../../hooks/features/checks/done'
import { solo } from '../solo'

describe('the done setting', () => {
  test('a JSON array of strings, the program first; empty is inert; anything else is an error', () => {
    expect(parseDone('')).toEqual({})
    expect(parseDone('  ')).toEqual({})
    expect(parseDone('["npm", "test"]')).toEqual({ argv: ['npm', 'test'] })
    expect(parseDone('npm test').error).toContain('JSON')
    expect(parseDone('{"a": 1}').error).toContain('array')
    expect(parseDone('[]').error).toContain('array')
    expect(parseDone('["npm", 3]').error).toContain('array')
    expect(parseDone('[" ", "x"]').error).toContain('array')
  })

  test('the timeout defaults to 120 s within 1 s and ten minutes; retries default to 1, whole, 0 to 5', () => {
    expect(doneConfigOf({}).timeoutMs).toBe(120_000)
    expect(doneConfigOf({ doneTimeoutSeconds: 30 }).timeoutMs).toBe(30_000)
    expect(doneConfigOf({ doneTimeoutSeconds: 0 }).timeoutMs).toBe(120_000)
    expect(doneConfigOf({ doneTimeoutSeconds: 9999 }).timeoutMs).toBe(600_000)
    expect(doneConfigOf({}).retries).toBe(1)
    expect(doneConfigOf({ doneRetries: 0 }).retries).toBe(0)
    expect(doneConfigOf({ doneRetries: 2.7 }).retries).toBe(2)
    expect(doneConfigOf({ doneRetries: 50 }).retries).toBe(5)
    expect(doneConfigOf({ doneRetries: -1 }).retries).toBe(1)
  })

  test('an answer whose last line asks something is a question to the person', () => {
    expect(asksPerson('Done. Tests pass.')).toBe(false)
    expect(asksPerson('I changed a.ts.\n\nShould I also update b.ts?')).toBe(true)
    expect(asksPerson('Which one do you want? **A** or **B**?**\n')).toBe(true)
    expect(asksPerson('Why did it fail? The cache.')).toBe(false)
    expect(asksPerson('')).toBe(false)
  })

  test('the follow-up says the work was reported done while the check fails, with the tail', () => {
    const t = followUpText(['npm', 'test'], 1, 'boom', 1)
    expect(t).toContain('reported done')
    expect(t).toContain('`npm test`')
    expect(t).toContain('exit 1')
    expect(t).toContain('boom')
  })
})

// ---- the gate mounted with the engine beneath it ----

const ROOT = 'C:\\git\\demo'
const FILE = `${ROOT}\\src\\a.ts`
const START = { cwd: ROOT, surface: 'desktop', isInteractive: true } as const
const NPM = JSON.stringify(['npm', 'test'])
const T0 = 1_792_700_000_000
const OUTPUT = Array.from({ length: 50 }, (_, i) => `out ${i + 1}`).join('\n')

type Answer = { exitCode: number; stdout?: string; stderr?: string } | Error
type W = {
  runs: { argv: readonly string[]; cwd: string | undefined; timeoutMs: number | undefined }[]
  toasts: string[]
  submits: string[]
  answer: () => Answer
  /** While set, every run waits on it: a gate in flight. */
  hold: Promise<void> | undefined
  clock: ReturnType<typeof mock.clock>
  /** session.cwd refuses: the folder cannot be known. */
  noCwd: boolean
}

const world = (on: On, over: Partial<W> = {}): W => {
  const clock = mock.clock(on, { now: T0 })
  const w: W = { runs: [], toasts: [], submits: [], answer: () => ({ exitCode: 0 }), hold: undefined, clock, noCwd: false, ...over }
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.cwd', () => (w.noCwd ? ({ deny: 'no folder' } as never) : { value: ROOT }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    if (e.origin.kind === 'plugin') w.submits.push(e.text)
    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', () => ({ result: { filePath: 'f' } }) as never)
  on('process.run', async (_, e) => {
    w.runs.push({ argv: e.argv, cwd: e.init?.cwd, timeoutMs: e.init?.timeoutMs })
    if (w.hold !== undefined) await w.hold
    const a = w.answer()
    // A rejection, as the engine's own would be (a hook that throws is skipped, and the real program would run).
    if (a instanceof Error) return { deny: a.message } as never
    return { value: { exitCode: a.exitCode, stdout: a.stdout ?? '', stderr: a.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } } as never
  })
  return w
}

type Turn = { edit?: boolean; reason?: string; answer?: string; agentId?: string; editByAgent?: boolean }
let seq = 0

/** One turn: its start, an Edit unless told not to, its end; then whatever the end set off runs. */
async function turn($: any, w: W, t: Turn = {}): Promise<void> {
  const turnId = `t${++seq}`
  const agent = t.agentId === undefined ? {} : { agentId: t.agentId }
  await $.turn.start({ text: '', turnId, ...agent })
  if (t.edit !== false) {
    const by = t.editByAgent === true ? { agentId: 'agent-x' } : agent
    await $.tool.call({ tool: 'Edit', file_path: FILE, old_string: 'a', new_string: 'b', ...by })
  }
  const reason = t.reason ?? 'answer'
  const end = { answer: t.answer ?? 'Done.', durationMs: 1, isAborted: reason === 'aborted', turnId, reason, ...agent }
  await $.turn.complete(reason === 'refusal' ? { ...end, refusal: { category: null, explanation: null } } : end)
  await w.clock.settle()
}

/** The person types a prompt. */
const typed = ($: any) => $.prompt.submit({ text: 'make it work', wait: false, origin: { kind: 'composer' } })

const failing = (): Answer => ({ exitCode: 1, stdout: OUTPUT })

test('inert until done is set: a turn that edited runs nothing', solo('checks'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await typed($)
  await turn($, w)
  expect(w.runs).toEqual([])
  expect(w.submits).toEqual([])
})

test('a passing check after a turn that edited: argv in the session folder with the timeout, a toast, no turn', solo('checks', { done: NPM }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await typed($)
  await turn($, w)
  expect(w.runs).toEqual([{ argv: ['npm', 'test'], cwd: ROOT, timeoutMs: 120_000 }])
  expect(w.toasts.filter(t => t.includes('passed'))).toHaveLength(1)
  expect(w.submits).toEqual([])
})

test('a turn that edited nothing runs nothing', solo('checks', { done: NPM }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await typed($)
  await turn($, w, { edit: false })
  expect(w.runs).toEqual([])
})

test('a turn that ended any other way runs nothing: interrupted, an error, a refusal, a question to the person', solo('checks', { done: NPM }), async ($, on) => {
  const w = world(on, { answer: failing })
  await $.session.start(START)
  await typed($)
  await turn($, w, { reason: 'aborted' })
  await turn($, w, { reason: 'error' })
  await turn($, w, { reason: 'refusal' })
  await turn($, w, { answer: 'I changed a.ts. Shall I run the tests too?' })
  expect(w.runs).toEqual([])
  expect(w.submits).toEqual([])
})

test("a subagent's turn runs nothing, and a subagent's edit does not count for the main turn", solo('checks', { done: NPM }), async ($, on) => {
  const w = world(on, { answer: failing })
  await $.session.start(START)
  await typed($)
  await turn($, w, { agentId: 'agent-1' })
  await turn($, w, { editByAgent: true })
  expect(w.runs).toEqual([])
})

test('a failure starts one follow-up turn with the last 40 lines; at doneRetries the person is told once and no more turns start', solo('checks', { done: NPM }), async ($, on) => {
  const w = world(on, { answer: failing })
  await $.session.start(START)
  await typed($)
  await turn($, w)
  expect(w.submits).toHaveLength(1)
  const text = w.submits[0] ?? ''
  expect(text).toContain('reported done')
  expect(text).toContain('out 50')
  expect(text).toContain('out 11\n')
  expect(text).not.toContain('out 10\n')
  // The follow-up turn the gate started edits and still fails: its own prompt did not reset the count.
  await turn($, w)
  expect(w.runs).toHaveLength(2)
  expect(w.submits).toHaveLength(1)
  expect(w.toasts.filter(t => t.includes('still fails'))).toHaveLength(1)
  // Another turn that is not the person's (a wake-up, say) fails again: no turn, no second toast.
  await turn($, w)
  expect(w.runs).toHaveLength(3)
  expect(w.submits).toHaveLength(1)
  expect(w.toasts.filter(t => t.includes('still fails'))).toHaveLength(1)
  // The person types again: a fresh allowance.
  await typed($)
  await turn($, w)
  expect(w.submits).toHaveLength(2)
})

test('doneRetries counts across the follow-up turns themselves', solo('checks', { done: NPM, doneRetries: 2 }), async ($, on) => {
  const w = world(on, { answer: failing })
  await $.session.start(START)
  await typed($)
  for (let i = 0; i < 5; i++) await turn($, w)
  expect(w.runs).toHaveLength(5)
  expect(w.submits).toHaveLength(2)
  expect(w.toasts.filter(t => t.includes('still fails'))).toHaveLength(1)
})

test('doneRetries 0 starts no turn and says so once', solo('checks', { done: NPM, doneRetries: 0 }), async ($, on) => {
  const w = world(on, { answer: failing })
  await $.session.start(START)
  await typed($)
  await turn($, w)
  await turn($, w)
  expect(w.submits).toEqual([])
  expect(w.toasts.filter(t => t.includes('fails'))).toHaveLength(1)
})

test('a timeout is said once and never starts a turn; nor does a command that cannot start', solo('checks', { done: NPM, doneTimeoutSeconds: 30 }), async ($, on) => {
  const w = world(on, { answer: () => new Error('process timed out after 30000 ms') })
  await $.session.start(START)
  await typed($)
  await turn($, w)
  await turn($, w)
  expect(w.runs[0]?.timeoutMs).toBe(30_000)
  expect(w.runs).toHaveLength(2)
  expect(w.submits).toEqual([])
  expect(w.toasts.filter(t => t.includes('timed out'))).toHaveLength(1)
  w.answer = () => new Error('spawn npm ENOENT')
  await turn($, w)
  await turn($, w)
  expect(w.submits).toEqual([])
  expect(w.toasts.filter(t => t.includes('could not start'))).toHaveLength(1)
})

test('nothing runs while another run of the gate is in flight; a prompt typed meanwhile cancels the follow-up', solo('checks', { done: NPM }), async ($, on) => {
  let release = () => {}
  const w = world(on, { answer: failing })
  w.hold = new Promise<void>(r => (release = r))
  await $.session.start(START)
  await typed($)
  await turn($, w)
  expect(w.runs).toHaveLength(1)
  // The person types and that turn ends while the first run is still going: no second run.
  await typed($)
  await turn($, w)
  expect(w.runs).toHaveLength(1)
  release()
  w.hold = undefined
  await w.clock.settle()
  // The failure belongs to a prompt the person has moved on from: told, no turn.
  expect(w.submits).toEqual([])
  expect(w.toasts.some(t => t.includes('fail'))).toBe(true)
  // The gate is free again.
  await turn($, w)
  expect(w.runs).toHaveLength(2)
  expect(w.submits).toHaveLength(1)
})

test('a broken done setting is toasted at session start and runs nothing', solo('checks', { done: 'npm test' }), async ($, on) => {
  const w = world(on, { answer: failing })
  await $.session.start(START)
  await typed($)
  await turn($, w)
  expect(w.runs).toEqual([])
  expect(w.toasts.filter(t => t.includes('checksDone'))).toHaveLength(1)
})

test('whatever goes wrong inside, the turn ends as it would have', solo('checks', { done: NPM }), async ($, on) => {
  const w = world(on, { answer: failing, noCwd: true })
  // No session.start: the folder comes from session.cwd, which refuses, so the run throws inside the gate.
  await typed($)
  await $.turn.start({ text: '', turnId: 'x1' })
  await $.tool.call({ tool: 'Edit', file_path: FILE, old_string: 'a', new_string: 'b' })
  const done = await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 'x1', reason: 'answer' })
  await w.clock.settle()
  expect(done.text).toBe('')
  expect(w.runs).toEqual([])
  expect(w.submits).toEqual([])
  // The gate is not left stuck in flight.
  w.noCwd = false
  await turn($, w)
  expect(w.runs).toHaveLength(1)
  expect(w.submits).toHaveLength(1)
})

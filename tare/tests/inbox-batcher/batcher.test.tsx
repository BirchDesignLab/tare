import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { checkLane, digestText, isLaneMessage, isUrgent, labelOf, noteText, parseGit } from '../../hooks/features/inbox-batcher/inbox'
import { solo } from '../solo'

const T0 = Date.parse('2026-10-23T12:00:00Z')
const SHA = 'c81aad28f3305006a57d9e0f71e702e6a37b662f'
const OTHER = '627acf9213118b6d8c7771503b24a4fcfd4bdd84'

const lane = (name: string, ask = 'push request', head = SHA): string =>
  [
    `LANE: ${name}`,
    'BRANCH: feat/x',
    `HEAD: ${head}`,
    'STATE: tests green',
    `ASK: ${ask}`,
    'OPTIONS:',
    ' 1. push (recommended): CI runs',
    ' 2. wait: nothing',
    'EVIDENCE: out/test.log',
  ].join('\n')

describe('inbox', () => {
  test('urgent: an ASK of blocked, a capital URGENT or BLOCKED, an [urgent] tag', solo('inbox-batcher'), () => {
    expect(isUrgent(lane('a', 'blocked'))).toBe(true)
    expect(isUrgent('URGENT: the build is red on main')).toBe(true)
    expect(isUrgent('[urgent] look')).toBe(true)
    expect(isUrgent(lane('a'))).toBe(false)
    expect(isUrgent('nothing blocked here')).toBe(false)
  })

  test('labels from the LANE line, the envelope, or the first words', solo('inbox-batcher'), () => {
    expect(labelOf(lane('parser'))).toBe('parser')
    expect(labelOf('<message from="local_abc">hi</message>')).toBe('local_abc')
    expect(labelOf('<cross-session-message from="uds:\\\\.\\pipe\\x" from-name="lane-b" from-mode="prompting">\nhi')).toBe('lane-b')
    expect(labelOf('done with the docs')).toBe('done with the docs')
  })

  test('the digest lists each message with its sender and age', solo('inbox-batcher'), () => {
    const d = digestText(
      [
        { at: T0, text: lane('a'), label: 'a', urgent: false },
        { at: T0 + 4 * 60_000, text: 'URGENT x', label: 'b', urgent: true },
      ],
      T0 + 9 * 60_000,
    )
    expect(d).toStartWith('inbox-batcher digest: 2 peer messages held while this session was idle (oldest 9m ago).')
    expect(d).toContain('[1] from a, 9m ago\nLANE: a')
    expect(d).toContain('[2] from b, 5m ago (URGENT)\nURGENT x')
  })

  test('the lane check: a full message is clean, gaps and git disagreements are named', solo('inbox-batcher'), () => {
    const git = { branch: 'feat/x', head: SHA }
    expect(isLaneMessage(lane('a'))).toBe(true)
    expect(isLaneMessage('thanks, merged')).toBe(false)
    expect(checkLane(lane('a'), git)).toEqual({ missing: [], wrong: [] })
    expect(checkLane(lane('a', 'finished, next job'), git)).toEqual({ missing: [], wrong: [] })
    expect(checkLane('LANE: a\nASK: ruling needed', git)).toEqual({ missing: ['BRANCH', 'HEAD', 'OPTIONS'], wrong: [] })
    const c = checkLane(lane('a', 'push request', OTHER).replace('feat/x', 'main'), git)
    expect(c.wrong).toEqual(['BRANCH says main, git says feat/x', 'HEAD says 627acf9, git says c81aad2'])
    expect(checkLane(lane('a', 'push request', 'c81aad2'), git).wrong).toEqual(['HEAD c81aad2 is not a full sha'])
    expect(noteText({ missing: ['OPTIONS'], wrong: [] }, git)).toBe('[inbox-batcher check: missing OPTIONS.]')
    expect(noteText({ missing: ['HEAD'], wrong: [] }, git)).toBe(`[inbox-batcher check: missing HEAD. git: BRANCH feat/x, HEAD ${SHA}.]`)
    expect(parseGit(`${SHA}\nfeat/x\n`)).toEqual({ head: SHA, branch: 'feat/x' })
    expect(parseGit('fatal: not a git repository')).toBeNull()
  })
})

type World = { submits: string[]; statuses: (string | undefined)[]; queued: string[]; sent: string[]; toasts: string[]; kept: Record<string, unknown>
  /** Store writes of a held message throw (set) or fail (delete): the disk is gone. */
  failSet: boolean
  failDelete: boolean
  /** Store writes of a held message wait for this: a kill while the write is still going. */
  gate: Promise<void> | null
  /** Runs when a prompt reaches the engine, as a digest or the user's own: what a kill there would find, or the engine refusing. */
  atPrompt: ((e: { origin: { kind: string } }) => void | Promise<void>) | null
}

const START = { cwd: 'C:/repo', surface: 'terminal', isInteractive: true } as const
const PROMPT = { text: 'hi', wait: false, origin: { kind: 'composer' } } as const
const PEER = { kind: 'peer-send-message' } as const
const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const

const world = (on: On, id = 'S1', stored: string[] = [], store: Record<string, unknown> = {}): World => {
  const w: World = { submits: [], statuses: [], queued: [], sent: [], toasts: [], kept: { managers: stored, ...store }, failSet: false, failDelete: false, gate: null, atPrompt: null }
  // Above the store in memory: what the plugin keeps there, as the test reads it.
  on('store.set', {}, async (_, e, next) => {
    if (e.key.startsWith('inboxBatcherHeld')) {
      await w.gate
      if (w.failSet) throw new Error('disk full')
    }
    w.kept[e.key] = e.value
    return next(e)
  })
  on('store.delete', {}, (_, e, next) => {
    if (w.failDelete) throw new Error('disk gone')
    delete w.kept[e.key]
    return next(e)
  })
  mock.store(on, { managers: stored, ...store })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: id }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.status', (_, e) => {
    w.statuses.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('prompt.submit', async (_, e) => {
    await w.atPrompt?.(e)
    if (e.origin.kind === 'plugin') w.submits.push(e.text)
    return { text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }
  })
  on('session.receive', (_, e) => {
    w.queued.push(e.text)
    return { text: e.text }
  })
  on('session.send', (_, e) => {
    w.sent.push(e.text)
    return { isDelivered: true }
  })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: `${SHA}\nfeat/x\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  return w
}

const inbox = (args: string) => ({ command: 'inbox', args, ...CMD })

test('off by default: peer messages arrive as they come', solo('inbox-batcher'), async ($, on) => {
  mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  const r = await $.session.receive({ origin: PEER, text: lane('a') })
  expect(r.consumed).toBeUndefined()
  expect(w.queued).toHaveLength(1)
  expect(w.statuses.at(-1)).toBeUndefined()
})

test('a manager holds while idle and delivers one digest when the oldest reaches the hold time', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  expect((await $.command.run(inbox('on'))).text).toContain('this session is a manager')

  expect((await $.session.receive({ origin: PEER, text: lane('a') })).consumed).toBe('inbox-batcher: held for the next digest')
  await clock.advance(3 * 60_000)
  await $.session.receive({ origin: { kind: 'peer' }, text: lane('b') })
  expect(w.queued).toEqual([])
  expect(w.statuses.at(-1)).toBe('inbox 2 held · digest 7m')

  await clock.advance(6 * 60_000)
  expect(w.submits).toEqual([])
  await clock.advance(60_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('2 peer messages held')
  expect(w.submits[0]).toContain('[1] from a, 10m ago')
  expect(w.submits[0]).toContain('[2] from b, 7m ago')
  expect(w.statuses.at(-1)).toBe('inbox batching')
})

test('urgent or blocked delivers at once, with what was already held', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  await $.session.receive({ origin: PEER, text: lane('a') })
  await $.session.receive({ origin: PEER, text: lane('b', 'blocked') })
  await clock.advance(1)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('[2] from b, just now (URGENT)')
})

test('the digest goes at once at maxHeld messages', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  for (const n of ['a', 'b', 'c']) await $.session.receive({ origin: PEER, text: lane(n) })
  await clock.advance(1)
  expect(w.submits).toEqual([])
  await $.session.receive({ origin: PEER, text: lane('d') })
  await clock.advance(1)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('4 peer messages')
})

test('mid-turn messages pass through; a turn the user starts carries what is held', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  await $.session.receive({ origin: PEER, text: lane('a') })

  const sent = await $.prompt.submit(PROMPT)
  expect(sent.context?.[0]).toStartWith('inbox-batcher: delivering held messages with this prompt: 1 peer message')
  await $.turn.start({ text: 'hi', turnId: 't1' })
  const r = await $.session.receive({ origin: PEER, text: lane('b') })
  expect(r.consumed).toBeUndefined()
  expect(w.queued).toHaveLength(1)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(20 * 60_000)
  expect(w.submits).toEqual([])
})

test('/inbox now delivers; /inbox off delivers and stops batching; a subagent message is never held', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  expect((await $.session.receive({ origin: PEER, text: 'x', agentId: 'ag1' })).consumed).toBeUndefined()
  expect((await $.session.receive({ origin: { kind: 'coordinator' }, text: 'y' })).consumed).toBeUndefined()

  await $.session.receive({ origin: PEER, text: lane('a') })
  expect((await $.command.run(inbox(''))).text).toContain('1 message held (a), digest in 10m.')
  expect((await $.command.run(inbox('now'))).text).toBe('delivering 1.')
  await clock.advance(1)
  await $.session.receive({ origin: PEER, text: lane('b') })
  expect((await $.command.run(inbox('off'))).text).toBe('off here: messages arrive as they come; delivering the 1 held.')
  await clock.advance(1)
  expect(w.submits).toHaveLength(2)
  await clock.advance(1)
  expect((await $.session.receive({ origin: PEER, text: lane('c') })).consumed).toBeUndefined()
})

test('a resumed manager keeps its mark', solo('inbox-batcher'), async ($, on) => {
  mock.clock(on, { now: T0 })
  const w = world(on, 'S2', ['S1', 'S2'])
  await $.session.start(START)
  expect((await $.session.receive({ origin: PEER, text: lane('a') })).consumed).toBeDefined()
  expect(w.queued).toEqual([])
})

// $.state is the session's, held by the process: what a manager holds is also kept in the store by session id,
// so a crash, an exit or a resume does not lose a message the sender was told was taken.
test('what a manager holds is kept in the store by session id, and cleared once delivered', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  await $.session.receive({ origin: PEER, text: lane('a') })
  expect(w.kept['inboxBatcherHeld:S1']).toEqual([{ at: T0, text: lane('a'), label: 'a', urgent: false }])
  await $.command.run(inbox('now'))
  await clock.advance(1)
  expect(w.submits).toHaveLength(1)
  expect(w.kept['inboxBatcherHeld:S1']).toBeUndefined()
  // A prompt the user types carries what is held: that clears it too.
  await $.session.receive({ origin: PEER, text: lane('b') })
  expect(w.kept['inboxBatcherHeld:S1']).toHaveLength(1)
  await $.prompt.submit(PROMPT)
  expect(w.kept['inboxBatcherHeld:S1']).toBeUndefined()
})

test('a new process for that session gets back what was held, and delivers it', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, 'S1', ['S1'], { 'inboxBatcherHeld:S1': [{ at: T0 - 20 * 60_000, text: lane('a'), label: 'a', urgent: false }] })
  await $.session.start(START)
  expect((await $.command.run(inbox(''))).text).toContain('1 message held (a)')
  await clock.advance(15_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('[1] from a, 20m ago')
  expect(w.kept['inboxBatcherHeld:S1']).toBeUndefined()
})

// The ack is the hook's return (consumed): the engine drops the message then. Until the write is done the message is only in memory.
test('a message is not taken until it is on disk', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  let release = (): void => {}
  w.gate = new Promise<void>(r => (release = r))
  let taken = false
  const p = $.session.receive({ origin: PEER, text: lane('a') }).then(r => ((taken = true), r))
  await clock.advance(1)
  expect(taken).toBe(false)
  expect(w.kept['inboxBatcherHeld:S1']).toBeUndefined()
  release()
  expect((await p).consumed).toBeDefined()
  expect(w.kept['inboxBatcherHeld:S1']).toHaveLength(1)
})

test('a store write that fails lets the message through unbatched, and it is not also held', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  w.failSet = true
  const r = await $.session.receive({ origin: PEER, text: lane('a') })
  expect(r.consumed).toBeUndefined()
  expect(w.queued).toEqual([lane('a')])
  w.failSet = false
  expect((await $.command.run(inbox(''))).text).toContain('Nothing held')
  await $.command.run(inbox('now'))
  await clock.advance(60 * 60_000)
  expect(w.submits).toEqual([])
  // The next message, with the disk back, is held as before.
  expect((await $.session.receive({ origin: PEER, text: lane('b') })).consumed).toBeDefined()
  expect(w.kept['inboxBatcherHeld:S1']).toHaveLength(1)
})

test("a prompt that carries the held messages leaves them on disk until it has entered, and keeps them if it fails", solo('inbox-batcher'), async ($, on) => {
  mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  await $.session.receive({ origin: PEER, text: lane('a') })
  let atEngine: unknown
  w.atPrompt = () => {
    atEngine = w.kept['inboxBatcherHeld:S1']
    throw new Error('refused')
  }
  await expect($.prompt.submit(PROMPT)).rejects.toThrow()
  expect(atEngine).toHaveLength(1)
  expect(w.kept['inboxBatcherHeld:S1']).toHaveLength(1)
  expect((await $.command.run(inbox(''))).text).toContain('1 message held')
  // Accepted this time: now they go.
  w.atPrompt = null
  const sent = await $.prompt.submit(PROMPT)
  expect(sent.context?.[0]).toContain('[1] from a')
  expect(w.kept['inboxBatcherHeld:S1']).toBeUndefined()
  expect((await $.command.run(inbox(''))).text).toContain('Nothing held')
})

test('a digest keeps its messages on disk until the engine has taken it, even as another message arrives', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  await $.session.receive({ origin: PEER, text: lane('a') })
  let atEngine: unknown
  w.atPrompt = async e => {
    if (e.origin.kind !== 'plugin') return
    await $.session.receive({ origin: PEER, text: lane('b') })
    atEngine = w.kept['inboxBatcherHeld:S1']
  }
  await $.command.run(inbox('now'))
  await clock.advance(1)
  expect(w.submits).toHaveLength(1)
  expect((atEngine as { label: string }[]).map(h => h.label)).toEqual(['a', 'b'])
})

test('a digest that went is not held again when the store will not update afterwards', solo('inbox-batcher'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.command.run(inbox('on'))
  await $.session.receive({ origin: PEER, text: lane('a') })
  w.failDelete = true
  await $.command.run(inbox('now'))
  await clock.advance(1)
  expect(w.submits).toHaveLength(1)
  expect((await $.command.run(inbox(''))).text).toContain('Nothing held')
  await clock.advance(60 * 60_000)
  expect(w.submits).toHaveLength(1)
})

test("a lane's message with gaps goes with a note, and the lane is told once beside its next prompt", solo('inbox-batcher'), async ($, on) => {
  mock.clock(on, { now: T0 })
  const w = world(on)
  await $.session.start(START)
  await $.session.send({ to: 'mgr', text: lane('a'), origin: { kind: 'model' } })
  expect(w.sent[0]).toBe(lane('a'))

  await $.session.send({ to: 'mgr', text: 'LANE: a\nHEAD: c81aad2\nASK: ruling needed', origin: { kind: 'model' } })
  expect(w.sent[1]).toEndWith(`[inbox-batcher check: missing BRANCH, OPTIONS; HEAD c81aad2 is not a full sha. git: BRANCH feat/x, HEAD ${SHA}.]`)
  const p = await $.prompt.submit(PROMPT)
  expect(p.context?.[0]).toContain('your last lane message went with a note (it lacked BRANCH, OPTIONS; HEAD c81aad2 is not a full sha)')
  expect((await $.prompt.submit(PROMPT)).context).toBeUndefined()

  // Plain messages and a manager's own replies are not checked.
  await $.session.send({ to: 'mgr', text: 'thanks', origin: { kind: 'model' } })
  expect(w.sent[2]).toBe('thanks')
  await $.command.run(inbox('on'))
  await $.session.send({ to: 'lane', text: 'ASK: go', origin: { kind: 'model' } })
  expect(w.sent[3]).toBe('ASK: go')
})

const BAND = {
  plugin: 'tare',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
} as const

describe('demo', () => {
  const IDS = 'demo ids: band, status, off'
  // Stands for the engine and any mod beneath the band.
  const beneath = (on: On): void => {
    on('ui.render', ($, e) => {
      const { Text } = $.ui.resolve(e)
      return <Text>beneath</Text>
    })
  }

  test('demo alone or an unknown id answers the ids', solo('inbox-batcher'), async ($, on) => {
    mock.clock(on, { now: T0 })
    world(on)
    await $.session.start(START)
    expect((await $.command.run(inbox('demo'))).text).toBe(IDS)
    expect((await $.command.run(inbox('demo zebra'))).text).toBe(IDS)
  })

  test('band: two sample messages, digest in 7m, labelled demo; Deliver now toasts and clears; nothing is held or delivered', solo('inbox-batcher'), async ($, on) => {
    mock.clock(on, { now: T0 })
    const w = world(on)
    beneath(on)
    await $.session.start(START)
    expect((await $.command.run(inbox('demo band'))).text).toContain('demo band')

    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...BAND, surface })
      expect((await ui.find({ type: 'Text', text: /held/ }))?.text).toBe('2 messages held (lane-a, lane-b), digest in 7m. (demo)')
      expect(await ui.find({ key: 'inbox-now' })).toBeDefined()
      if (surface === 'desktop') await ui.press({ key: 'inbox-now' })
      await ui.unmount()
    }
    expect(w.toasts).toEqual(['on at core: inbox-batcher. /tare says what each does.', 'demo: Deliver now would send the 2 held messages as one digest.'])
    const after = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await after.find({ key: 'inbox-now' })).toBeUndefined()
    await after.unmount()

    expect(w.submits).toEqual([])
    expect((await $.command.run(inbox(''))).text).toStartWith('Off in this session')
  })

  test('status: the entry shows the sample until demo off restores the real one; the mark is untouched', solo('inbox-batcher'), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    const w = world(on)
    await $.session.start(START)
    expect(w.statuses.at(-1)).toBeUndefined()
    expect((await $.command.run(inbox('demo status'))).text).toContain('demo status')
    expect(w.statuses.at(-1)).toBe('inbox 2 held · digest 7m')
    // A real manager's tick does not overwrite it.
    await $.command.run(inbox('on'))
    await clock.advance(30_000)
    expect(w.statuses.at(-1)).toBe('inbox 2 held · digest 7m')

    expect((await $.command.run(inbox('demo off'))).text).toBe('demo off: the sample band and status are cleared.')
    expect(w.statuses.at(-1)).toBe('inbox batching')
    expect((await $.command.run(inbox('demo off'))).text).toBe('demo off: nothing to clear.')
    expect(w.submits).toEqual([])
  })

  test('demo off clears the band and the status together', solo('inbox-batcher'), async ($, on) => {
    mock.clock(on, { now: T0 })
    const w = world(on)
    beneath(on)
    await $.session.start(START)
    await $.command.run(inbox('demo band'))
    await $.command.run(inbox('demo status'))
    await $.command.run(inbox('demo off'))
    expect(w.statuses.at(-1)).toBeUndefined()
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ key: 'inbox-now' })).toBeUndefined()
    await ui.unmount()
  })
})


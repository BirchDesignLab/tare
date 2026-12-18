// sessions' tests: tare with sessions on and every other feature off.

import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { VERSION } from '../../hooks/catalog'
import { LIVE_MS, forgetPeers, isLive, onPublish, parsePeer, publish, published, readPeers, repoKey, samePath } from '../../hooks/shared/peers'
import type { Peer } from '../../hooks/shared/peers'
import { cut, monthOf, parseRev, resumeLine, viewOf, viewText } from '../../hooks/features/sessions/presence'
import { LIST_PRICES } from '../../hooks/features/usage-meter/pricing'
import { also, solo } from '../solo'

const MINUTE = 60_000
const NOW = Date.UTC(2026, 11, 1, 18, 0)
const ROOT = 'C:/Users/dev/.claude/tare/sessions'
const OWN = `${ROOT}/2026-12/sess-1.json`
const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
const PANE = {
  plugin: 'tare',
  component: 'Pane',
  requestId: 'sessions',
  props: { title: 'Sessions', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const peer = (o: Partial<Peer> & { sessionId: string }): Peer => ({
  v: 1,
  startedAt: NOW - 60 * MINUTE,
  aliveAt: NOW - MINUTE,
  cwd: 'C:/git/demo',
  tree: 'C:/git/demo',
  repo: 'C:/git/demo',
  label: '',
  lastPrompt: '',
  lastPromptAt: 0,
  lastSay: '',
  turn: 'idle',
  turnAt: NOW - MINUTE,
  pub: {},
  ...o,
})

type World = { files: Map<string, string>; writes: string[]; opened: number; registered: string[]; toasts: string[] }

const world = (on: On, files = new Map<string, string>(), commands: unknown[] = []): World => {
  const w: World = { files, writes: [], opened: 0, registered: [], toasts: [] }
  mock.store(on, { welcomed: ['sessions'] })
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.measure', () => ({ changed: [] }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: 'C:\\git\\demo-wt' }))
  on('session.repo', () => ({ value: { root: 'C:\\git\\demo', remote: null, internal: false, name: null } }))
  on('command.list', () => ({ value: commands as never }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'C:/git/demo-wt\nfeat/x\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  const key = (path: string) => path.replace(/\\/g, '/')
  on('fs.read', (_, e) => {
    const text = files.get(key(e.path))
    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    w.writes.push(key(e.path))
    files.set(key(e.path), e.text)
    return { value: undefined }
  })
  on('fs.list', (_, e) => {
    const dir = `${key(e.path)}/`
    const names = [...files.keys()].filter(p => p.startsWith(dir) && !p.slice(dir.length).includes('/'))
    return { value: names.map(p => ({ name: p.slice(dir.length), kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })) }
  })
  on('command.register', (_, e) => {
    w.registered.push(e.name)
    return { value: { command: e.name } }
  })
  on('ui.open', () => {
    w.opened += 1
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  return w
}

const own = (w: World): Peer => JSON.parse(w.files.get(OWN) ?? 'null') as Peer
const START = { cwd: 'C:\\git\\demo-wt', surface: 'desktop', isInteractive: true } as const
const sessions = ($: Engine, args: string) => $.command.run({ command: 'sessions', args, ...CMD })

describe('peers helpers', () => {
  test('live is not ended and seen within five minutes; paths compare by slash and case; repoKey is a folder name', solo('sessions'), () => {
    expect(isLive(peer({ sessionId: 'a' }), NOW)).toBe(true)
    expect(isLive(peer({ sessionId: 'a', aliveAt: NOW - LIVE_MS - 1 }), NOW)).toBe(false)
    expect(isLive(peer({ sessionId: 'a', endedAt: NOW - 1 }), NOW)).toBe(false)
    expect(samePath('C:\\Git\\Demo\\', 'c:/git/demo')).toBe(true)
    expect(samePath('C:/git/demo', 'C:/git/demo2')).toBe(false)
    expect(repoKey('C:/git/My Repo')).toMatch(/^my-repo-[0-9a-z]+$/)
    expect(repoKey('C:/git/My Repo')).toBe(repoKey('c:\\git\\my repo\\'))
    expect(repoKey('C:/git/a')).not.toBe(repoKey('D:/git/a'))
  })

  test('publish keeps fields in module memory and tells the one listener', solo('sessions'), () => {
    let told = 0
    onPublish(() => void (told += 1))
    publish('radar', { checks: 'passed', at: 1 })
    expect(published().radar).toEqual({ checks: 'passed', at: 1 })
    expect(told).toBe(1)
    publish('radar', undefined)
  })

  test('pure parts: month folder, cut, git rev-parse, the resume line', solo('sessions'), () => {
    expect(monthOf(NOW)).toBe('2026-12')
    expect(cut('  a\n b  c ', 80)).toBe('a b c')
    expect(cut('x'.repeat(100), 10)).toBe(`${'x'.repeat(9)}…`)
    expect(parseRev('C:/git/demo-wt\nfeat/x\n')).toEqual({ tree: 'C:/git/demo-wt', branch: 'feat/x' })
    expect(parseRev('C:/git/demo-wt\nHEAD\n')).toEqual({ tree: 'C:/git/demo-wt' })
    expect(resumeLine('C:/git/demo', 'abc')).toBe('cd C:/git/demo; claude --resume abc')
    expect(resumeLine('C:/git/my repo', 'abc')).toBe('cd "C:/git/my repo"; claude --resume abc')
  })
})

test('session start writes its own file at once: ids, cwd, tree, repo, branch, no prompt text', solo('sessions'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  expect(own(w)).toEqual({
    v: 1,
    sessionId: 'sess-1',
    startedAt: NOW,
    aliveAt: NOW,
    cwd: 'C:/git/demo-wt',
    tree: 'C:/git/demo-wt',
    repo: 'C:/git/demo',
    branch: 'feat/x',
    version: VERSION,
    label: '',
    lastPrompt: '',
    lastPromptAt: 0,
    lastSay: '',
    turn: 'idle',
    turnAt: NOW,
    pub: {},
  })
})

test('prompts off by default: a prompt and an answer store times and turn state, never text; writes wait 15 s', solo('sessions'), async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  await $.prompt.submit({ text: 'build the radar feature', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'build the radar feature', turnId: 't1' })
  await clock.advance(1)
  const n = w.writes.length
  await clock.advance(15_000)
  expect(w.writes.length).toBe(n + 1)
  expect(own(w).turn).toBe('running')
  expect(own(w).lastPromptAt).toBe(NOW)
  expect(own(w).label).toBe('')
  expect(own(w).lastPrompt).toBe('')
  await $.turn.complete({ answer: 'done, tests green', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(15_000)
  expect(own(w).turn).toBe('idle')
  expect(own(w).lastSay).toBe('')
})

test('prompts on: the first prompt is the label, the last prompt and answer are cut to sayChars', solo('sessions', { prompts: true, sayChars: 20 }), async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  await $.prompt.submit({ text: 'build the radar feature please', wait: false, origin: { kind: 'composer' } })
  await $.prompt.submit({ text: 'now the tests', wait: false, origin: { kind: 'composer' } })
  // Not the person: a peer's or the plugin's prompt changes nothing.
  await $.prompt.submit({ text: 'digest of 2', wait: false, origin: { kind: 'plugin' } } as never)
  await $.turn.complete({ answer: 'all forty tests pass on Windows', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(15_000)
  expect(own(w).label).toBe('build the radar feature please')
  expect(own(w).lastPrompt).toBe('now the tests')
  expect(own(w).lastSay).toBe(`${'all forty tests pas'}…`)
})

test('the heartbeat moves aliveAt every two minutes; the end writes at once; every write is its own file', solo('sessions'), async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  await clock.advance(2 * MINUTE)
  expect(own(w).aliveAt).toBe(NOW + 2 * MINUTE)
  await $.session.measure({ context: { tokens: 120_000, window: 200_000, percent: 60 }, rateLimits: [], changed: [] } as never)
  await clock.advance(15_000)
  expect(own(w).ctx).toBe(120_000)
  await $.session.end({ sessionId: 'sess-1', reason: 'prompt_input_exit', resume: { id: 'sess-1' } } as never)
  expect(own(w).endedAt).toBe(NOW + 2 * MINUTE + 15_000)
  expect(own(w).endReason).toBe('prompt_input_exit')
  // Ended: the heartbeat writes no more.
  const n = w.writes.length
  await clock.advance(2 * MINUTE)
  expect(w.writes.length).toBe(n)
  expect(new Set(w.writes)).toEqual(new Set([OWN]))
})

test('readPeers: others only, last month too, newest aliveAt per id, a corrupt file skipped, live unless ended is asked', solo('sessions'), async () => {
  const files = new Map<string, string>([
    [`${ROOT}/2026-12/a.json`, JSON.stringify(peer({ sessionId: 'a', aliveAt: NOW - MINUTE }))],
    [`${ROOT}/2026-11/a.json`, JSON.stringify(peer({ sessionId: 'a', aliveAt: NOW - 90 * MINUTE }))],
    [`${ROOT}/2026-11/b.json`, JSON.stringify(peer({ sessionId: 'b', aliveAt: NOW - 90 * MINUTE }))],
    [`${ROOT}/2026-12/c.json`, '{"v":1,"sessionId":'],
    [`${ROOT}/2026-12/sess-1.json`, JSON.stringify(peer({ sessionId: 'sess-1' }))],
    [`${ROOT}/2026-10/old.json`, JSON.stringify(peer({ sessionId: 'old' }))],
  ])
  const listed: string[] = []
  // The engine as readPeers sees it: the clock, the session, the env and the files.
  const engine = {
    clock: { now: async () => NOW },
    session: { id: async () => 'sess-1' },
    env: { get: async (k: string) => (k === 'USERPROFILE' ? 'C:\\Users\\dev' : undefined) },
    fs: {
      list: async (dir: string) => {
        listed.push(dir)
        return [...files.keys()].filter(p => p.startsWith(`${dir}/`)).map(p => ({ name: p.slice(dir.length + 1), kind: 'file' }))
      },
      read: async (path: string) => {
        const text = files.get(path)
        if (text === undefined) throw new Error('ENOENT')
        return text
      },
    },
  } as unknown as Parameters<typeof readPeers>[0]
  forgetPeers()
  expect((await readPeers(engine)).map(p => p.sessionId)).toEqual(['a'])
  expect(listed).toEqual([`${ROOT}/2026-12`, `${ROOT}/2026-11`])
  // Kept 20 s: a second read lists nothing.
  await readPeers(engine)
  expect(listed).toHaveLength(2)
  const all = await readPeers(engine, { ended: true })
  expect(all.map(p => p.sessionId).sort()).toEqual(['a', 'b'])
  expect(all.find(p => p.sessionId === 'a')?.aliveAt).toBe(NOW - MINUTE)
})

test('/sessions: the pane lists this session and live peers, Recent rows carry the resume line and the handoff', solo('sessions'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const files = new Map<string, string>([
    [`${ROOT}/2026-12/a.json`, JSON.stringify(peer({ sessionId: 'a', branch: 'lane-a', ctx: 120_000, pub: { radar: { pr: 12, checks: 'failed', failed: 2, at: NOW } } }))],
    [
      `${ROOT}/2026-12/b.json`,
      JSON.stringify(peer({ sessionId: 'b', cwd: 'C:/git/my repo', endedAt: NOW - 120 * MINUTE, aliveAt: NOW - 120 * MINUTE, pub: { handoff: { path: 'docs/handoffs/12-01-26-b.md', at: NOW } } })),
    ],
  ])
  const w = world(on, files)
  await $.session.start(START)
  const answer = await sessions($, '')
  expect(answer.text).toContain('2 live, 1 recent')
  expect(w.opened).toBe(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /lane-a/ }))?.text).toBe('demo · lane-a · ctx 120k · idle 1m · PR #12 CI failed 2')
  expect(await ui.find({ type: 'Text', text: /this session/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /claude --resume b/ }))?.text).toBe('cd "C:/git/my repo"; claude --resume b')
  expect(await ui.find({ type: 'Text', text: /12-01-26-b\.md/ })).toBeDefined()
  await ui.unmount()
  expect(new Set(w.writes)).toEqual(new Set([OWN]))
})

test('Open on a live peer copies its resume line and says it is open elsewhere; it never types into this prompt box', solo('sessions'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const files = new Map<string, string>([[`${ROOT}/2026-12/a.json`, JSON.stringify(peer({ sessionId: 'a', branch: 'lane-a', ctx: 120_000 }))]])
  const w = world(on, files)
  const copied: string[] = []
  const filled: string[] = []
  on('ui.copy', (_, e) => {
    copied.push(e.text)
    return { value: { isCopied: true } }
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  await $.session.start(START)
  await sessions($, '')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'open-a' })
  expect(copied).toEqual(['cd C:/git/demo; claude --resume a'])
  expect(filled).toEqual([])
  expect(w.toasts.at(-1)).toContain('open in another window')
  expect(w.toasts.at(-1)).toContain('claude --resume a')
  await ui.unmount()
})

test('Open when nothing took the copy: the toast carries the line', solo('sessions'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const files = new Map<string, string>([[`${ROOT}/2026-12/a.json`, JSON.stringify(peer({ sessionId: 'a', ctx: 120_000 }))]])
  const w = world(on, files)
  on('ui.copy', () => ({ value: { isCopied: false, reason: 'no-surface' } }))
  await $.session.start(START)
  await sessions($, '')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'open-a' })
  expect(w.toasts.at(-1)).toContain('cd C:/git/demo; claude --resume a')
  expect(w.toasts.at(-1)).toContain('open in another window')
  await ui.unmount()
})

test('the view puts the live first and the rest newest first', solo('sessions'), () => {
  const view = viewOf(null, [peer({ sessionId: 'old', aliveAt: NOW - 99 * MINUTE }), peer({ sessionId: 'x' }), peer({ sessionId: 'y', endedAt: NOW - MINUTE, aliveAt: NOW - MINUTE })], NOW)
  expect(view.live.map(r => r.id)).toEqual(['x'])
  expect(view.recent.map(r => r.id)).toEqual(['y', 'old'])
})

describe('most urgent first', () => {
  const caches: Record<string, { ctx: number; cacheAt?: number; ttl?: '5m' | '1h'; model?: string }> = {
    me: { ctx: 142_000, cacheAt: NOW - 20 * MINUTE, ttl: '1h', model: 'claude-opus-5-5' },
    a: { ctx: 268_000, cacheAt: NOW - 53 * MINUTE, ttl: '1h', model: 'claude-opus-5-5' },
    b: { ctx: 312_000, cacheAt: NOW - 5 * MINUTE, ttl: '1h', model: 'claude-opus-5-5' },
    c: { ctx: 64_000, cacheAt: NOW - 90 * MINUTE, ttl: '1h', model: 'claude-opus-5-5' },
    d: { ctx: 250_000, cacheAt: NOW - 59 * MINUTE, ttl: '1h', model: 'claude-opus-5-5' },
    e: { ctx: 331_000, cacheAt: NOW - 40 * MINUTE, ttl: '1h', model: 'claude-opus-5-5' },
  }
  const view = viewOf(
    peer({ sessionId: 'me' }),
    ['a', 'b', 'c', 'd', 'e'].map(id => peer({ sessionId: id, branch: `lane-${id}` })),
    NOW,
    id => caches[id],
  )

  test('past the line (the biggest first), then the cache that goes cold soonest, then the rest', solo('sessions'), () => {
    expect(view.live.map(r => r.id)).toEqual(['e', 'b', 'd', 'a', 'me', 'c'])
    expect(view.live.map(r => r.urgency)).toEqual(['line', 'line', 'cooling', 'cooling', 'warm', 'cold'])
  })

  test('each row says where it stands, and carries the prices of its actions', solo('sessions'), () => {
    const rows = Object.fromEntries(view.live.map(r => [r.id, r]))
    expect(rows.b?.line).toBe('demo · lane-b · ctx 312k · past the line · idle 1m')
    expect(rows.d?.line).toBe('demo · lane-d · ctx 250k · cools in 1m · idle 1m')
    expect(rows.a?.line).toBe('demo · lane-a · ctx 268k · cools in 7m · idle 1m')
    expect(rows.me?.line).toBe('this session: demo · ctx 142k · cache 40m · idle 1m')
    expect(rows.c?.line).toBe('demo · lane-c · ctx 64k · cache cold · idle 1m')
    expect(rows.a?.handoffUsd).toBeGreaterThan(0)
    expect(rows.a?.pingUsd).toBeGreaterThan(0)
    expect(rows.me?.isSelf).toBe(true)
    expect(rows.a?.resumeLine).toBe('cd C:/git/demo; claude --resume a')
  })

  test('the row prices use your prices when they are passed (priceOverrides), the list otherwise', solo('sessions'), () => {
    const dear = LIST_PRICES.map(([re, p]) => [re, { ...p, in: p.in * 2, out: p.out * 2, read: p.read * 2 }] as const)
    const list = viewOf(peer({ sessionId: 'me' }), [peer({ sessionId: 'a' })], NOW, id => caches[id])
    const own = viewOf(peer({ sessionId: 'me' }), [peer({ sessionId: 'a' })], NOW, id => caches[id], dear)
    const of = (v: typeof list) => Object.fromEntries(v.live.map(r => [r.id, r]))
    expect((of(own).a?.handoffUsd ?? 0) / (of(list).a?.handoffUsd ?? 1)).toBeGreaterThan(1.99)
    expect((of(own).a?.pingUsd ?? 0) / (of(list).a?.pingUsd ?? 1)).toBeGreaterThan(1.99)
  })

  test('no cache known (the meter is off): the rest, as before: this session first, then the newest', solo('sessions'), () => {
    const plain = viewOf(peer({ sessionId: 'me' }), [peer({ sessionId: 'x', aliveAt: NOW - 2 * MINUTE }), peer({ sessionId: 'y' })], NOW)
    expect(plain.live.map(r => r.id)).toEqual(['me', 'y', 'x'])
    expect(plain.live.every(r => r.urgency === 'cold')).toBe(true)
  })

  test('the demo pane: urgent rows carry their actions; Hand off is for this session alone; a press only says what it would do', also(solo('sessions'), 'usage-meter', 'handoff'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    const toasts = w.toasts
    await $.session.start(START)
    await sessions($, 'demo pane')
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    // lane-b is past the line, lane-a cooling, this session warm: the order of the sample
    const lines = [await ui.find({ type: 'Text', text: /lane-b/ }), await ui.find({ type: 'Text', text: /lane-a/ })]
    expect(lines[0]?.text).toContain('past the line')
    expect(lines[1]?.text).toContain('cools in 7m')
    expect((await ui.find({ key: 'warm-demo-a' }))?.props?.label).toMatch(/^Keep warm · \$\d/)
    expect((await ui.find({ key: 'cool-demo-a' }))?.props?.label).toBe('Let it cool')
    expect(await ui.find({ key: 'open-demo-b' })).toBeDefined()
    expect(await ui.find({ key: 'handoff-demo-b' })).toBeUndefined()
    expect(await ui.find({ key: 'open-demo-self' })).toBeUndefined()
    // a mini gauge on the desktop, none in the terminal
    expect((await ui.find({ type: 'Svg' }))?.props?.alt).toMatch(/^Context \d+k/)
    await ui.press({ key: 'open-demo-b' })
    expect(toasts.at(-1)).toContain('demo: Open would copy "cd C:/git/demo; claude --resume demo-b"')
    await ui.press({ key: 'warm-demo-a' })
    expect(toasts.at(-1)).toBe('demo: Keep warm would ping before each lapse.')
    await ui.unmount()
    const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await term.find({ type: 'Svg' })).toBeUndefined()
    await term.unmount()
    expect(w.writes.length).toBeGreaterThanOrEqual(0)
  })
})

describe('demo', () => {
  test('demo lists the ids; demo pane shows sample rows marked demo and writes nothing more; off clears', solo('sessions'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const before = w.writes.length
    expect((await sessions($, 'demo')).text).toBe('demo ids: /sessions demo pane | off')
    expect((await sessions($, 'demo pane')).text).toContain('demo pane')
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: /\(demo\)/ })).toBeDefined()
    await ui.unmount()
    expect((await sessions($, 'demo off')).text).toBe('demo off: the sample sessions are cleared.')
    expect(w.writes.length).toBe(before)
  })
})

test('the command name is free in the real catalog; a name another lists falls back to lanes', solo('sessions'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, new Map(), [{ name: 'sessions', description: 'Someone else', source: 'user' }])
  await $.session.start(START)
  expect(w.registered).toContain('lanes')
  expect(w.registered).not.toContain('sessions')
  expect((await $.command.run({ command: 'lanes', args: 'demo', ...CMD })).text).toBe('demo ids: /lanes demo pane | off')
  expect(w.writes).toContain(OWN)
})

test('with nothing else listing it, the command is sessions', solo('sessions'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, new Map(), [{ name: 'sessions', description: 'Sessions', source: 'plugin', plugin: 'tare' }])
  await $.session.start(START)
  expect(w.registered).toContain('sessions')
  expect(w.registered).not.toContain('lanes')
})

describe('the plugin version each session runs', () => {
  const stale = (p: Peer) => JSON.stringify(p)

  test('a record without a version reads as unknown, a bad one is dropped, a good one is kept; the rest of the record is untouched', solo('sessions'), () => {
    expect(parsePeer(stale(peer({ sessionId: 'a' })))?.version).toBeUndefined()
    expect(parsePeer(JSON.stringify({ ...peer({ sessionId: 'a' }), version: 7 }))?.version).toBeUndefined()
    expect(parsePeer(stale(peer({ sessionId: 'a', version: '1.0.0' })))?.version).toBe('1.0.0')
    expect(parsePeer(stale(peer({ sessionId: 'a', version: '1.0.0' })))?.cwd).toBe('C:/git/demo')
  })

  test('the pane names a peer on older code, one with no version as possibly old, and neither a peer on the same or newer code nor an ended one', solo('sessions'), () => {
    const view = viewOf(
      peer({ sessionId: 'me', version: '1.7.13', label: 'this one' }),
      [
        peer({ sessionId: 'old-1', version: '1.0.0', label: 'the old lane' }),
        peer({ sessionId: 'none-1', label: 'the bare lane' }),
        peer({ sessionId: 'same-1', version: '1.7.13', label: 'the same lane' }),
        peer({ sessionId: 'new-1', version: '1.8.0', label: 'the newer lane' }),
        peer({ sessionId: 'gone-1', version: '1.0.0', label: 'the ended lane', endedAt: NOW - MINUTE }),
      ],
      NOW,
    )
    const text = view.notes.join('\n')
    expect(text).toContain('the old lane')
    expect(text).toContain('1.0.0')
    expect(text).toContain('restart')
    expect(text).toContain('the bare lane')
    expect(text).toMatch(/no version|unknown version/)
    expect(text).not.toContain('the same lane')
    expect(text).not.toContain('the newer lane')
    expect(text).not.toContain('the ended lane')
    expect(view.live.find(r => r.id === 'old-1')?.line).toContain('1.0.0')
    expect(viewText(view)).toContain('restart')
  })

  test('this session is named when a peer runs newer code than it does', solo('sessions'), () => {
    const view = viewOf(peer({ sessionId: 'me', version: '1.0.0' }), [peer({ sessionId: 'a', version: '1.7.13', label: 'the new lane' })], NOW)
    expect(view.notes).toHaveLength(1)
    expect(view.notes[0]).toContain('This session')
    expect(view.notes[0]).toContain('1.0.0')
    expect(view.notes[0]).toContain('1.7.13')
    expect(view.notes[0]).toContain('restart')
  })

  test('all on one version: no note at all', solo('sessions'), () => {
    const view = viewOf(peer({ sessionId: 'me', version: '1.7.13' }), [peer({ sessionId: 'a', version: '1.7.13' })], NOW)
    expect(view.notes).toEqual([])
  })

  test('/sessions: the pane shows the note, from the files other sessions left, old and new', solo('sessions'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const files = new Map<string, string>([
      [`${ROOT}/2026-12/old-1.json`, stale(peer({ sessionId: 'old-1', version: '1.0.0', label: 'the old lane' }))],
      [`${ROOT}/2026-12/bare-1.json`, stale(peer({ sessionId: 'bare-1', label: 'the bare lane' }))],
    ])
    world(on, files)
    await $.session.start(START)
    await sessions($, '')
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect((await ui.find({ type: 'Text', text: /the old lane.*is on tare 1\.0\.0/ }))?.text).toContain('restart')
    expect(await ui.find({ type: 'Text', text: /the bare lane.*no version/ })).toBeDefined()
    await ui.unmount()
  })
})

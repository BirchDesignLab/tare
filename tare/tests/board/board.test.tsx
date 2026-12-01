// board's tests: tare with board on and every other feature off.

import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { repoKey } from '../../hooks/shared/peers'
import { isListed, markdownOf, merge, parsePosts, selectPosts, splitGlobs } from '../../hooks/features/board/rows'
import type { BoardPost } from '../../hooks/features/board/state'
import { solo } from '../solo'

const MINUTE = 60_000
const NOW = Date.UTC(2026, 11, 1, 18, 0)
const KEY = repoKey('C:/git/demo')
const DIR = `C:/Users/dev/.claude/tare/board/${KEY}`
const OWN = `${DIR}/sess-1.jsonl`
const POST = 'mcp__tare__board_post'
const READ = 'mcp__tare__board_read'
const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
const START = { cwd: 'C:\\git\\demo-wt', surface: 'desktop', isInteractive: true } as const
const PANE = {
  plugin: 'tare',
  component: 'Pane',
  requestId: 'board',
  props: { title: 'Board', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const post = (o: Partial<BoardPost> & { at: number; text: string }): BoardPost => ({ sessionId: 'a', label: 'lane a', branch: 'lane-a', kind: 'status', ...o })
const jsonl = (...posts: BoardPost[]): string => posts.map(p => `${JSON.stringify(p)}\n`).join('')

type World = { files: Map<string, string>; writes: string[]; tools: string[]; registered: string[]; opened: number; edits: number }

const world = (on: On, files = new Map<string, string>(), commands: unknown[] = []): World => {
  const w: World = { files, writes: [], tools: [], registered: [], opened: 0, edits: 0 }
  mock.store(on, { welcomed: ['board'] })
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: 'C:\\git\\demo-wt' }))
  // A worktree: the repo's root is the main checkout's.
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
  on('tool.register', (_, e) => {
    w.tools.push(`${e.name} ${e.isDeferred === true ? 'deferred' : 'in front'}`)
    return { value: { tool: `mcp__tare__${e.name}` } }
  })
  on('tool.call', () => {
    w.edits += 1
    return { result: { filePath: 'f' } } as never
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
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  return w
}

type CallInput = Parameters<Engine['tool']['call']>[0]
const call = async ($: Engine, tool: string, input: Record<string, unknown>): Promise<string> =>
  String((await $.tool.call({ tool, ...input } as unknown as CallInput)).result ?? '')
const board = ($: Engine, args: string) => $.command.run({ command: 'board', args, ...CMD })

describe('pure parts', () => {
  test('a torn last line and junk lines are skipped', () => {
    const text = `${jsonl(post({ at: 1, text: 'one' }), post({ at: 2, text: 'two' }))}not json\n{"at":3,"sessionId":"a","kind":"status","te`
    expect(parsePosts(text).map(p => p.text)).toEqual(['one', 'two'])
    expect(parsePosts('{"at":1,"sessionId":"a","kind":"shout","text":"x"}\n')).toEqual([])
  })

  test('merge orders every file by time; the since and kind filters and the limit keep the newest', () => {
    const merged = merge([[post({ at: 10, text: 'a1' }), post({ at: 30, text: 'a2' })], [post({ at: 20, text: 'b1', sessionId: 'b', kind: 'ruling' })]])
    expect(merged.map(p => p.text)).toEqual(['a1', 'b1', 'a2'])
    const now = 100 * MINUTE
    const timed = merge([[post({ at: now - 90 * MINUTE, text: 'old' }), post({ at: now - 20 * MINUTE, text: 'mid', kind: 'ruling' }), post({ at: now - MINUTE, text: 'new' })]])
    expect(selectPosts(timed, { now, sinceMinutes: 30, limit: 20 }).map(p => p.text)).toEqual(['mid', 'new'])
    expect(selectPosts(timed, { now, kind: 'ruling', limit: 20 }).map(p => p.text)).toEqual(['mid'])
    expect(selectPosts(timed, { now, limit: 2 }).map(p => p.text)).toEqual(['mid', 'new'])
  })

  test('globs: empty lists nothing; a bare name matches anywhere under the folder; a path glob from the folder', () => {
    expect(splitGlobs('')).toEqual([])
    expect(splitGlobs(' STATUS.md, docs/**/*.md ')).toEqual(['STATUS.md', 'docs/**/*.md'])
    expect(isListed([], 'C:/git/demo', 'C:\\git\\demo\\STATUS.md')).toBe(false)
    expect(isListed(['STATUS.md'], 'C:/git/demo', 'C:\\git\\demo\\STATUS.md')).toBe(true)
    expect(isListed(['status.md'], 'C:/git/demo', 'C:\\git\\demo\\sub\\STATUS.md')).toBe(true)
    expect(isListed(['STATUS.md'], 'C:/git/demo', 'C:\\git\\demo\\README.md')).toBe(false)
    expect(isListed(['docs/*.md'], 'C:/git/demo', 'C:\\git\\demo\\docs\\plan.md')).toBe(true)
    expect(isListed(['docs/*.md'], 'C:/git/demo', 'C:\\git\\demo\\other\\docs\\plan.md')).toBe(false)
  })

  test('the export is Markdown grouped by kind, rulings first, newest first within each', () => {
    const md = markdownOf([post({ at: NOW - MINUTE, text: 'tests green' }), post({ at: NOW, text: 'use plan B', kind: 'ruling' }), post({ at: NOW - 2 * MINUTE, text: 'started' })], 'demo', 0)
    expect(md.startsWith('# Board: demo')).toBe(true)
    expect(md.indexOf('## Rulings')).toBeLessThan(md.indexOf('## Status'))
    expect(md.indexOf('tests green')).toBeLessThan(md.indexOf('started'))
    expect(md).toContain('use plan B')
  })
})

test('both tools are registered deferred at session start, and the command name is free', solo('board'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  expect(w.tools.sort()).toEqual(['board_post deferred', 'board_read deferred'])
  expect(w.registered).toContain('board')
})

test('a post writes only this session’s own file, under the main checkout’s key; worktree and main share it', solo('board'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const other = jsonl(post({ at: NOW - MINUTE, text: 'main checkout here', sessionId: 'main' }))
  const files = new Map<string, string>([[`${DIR}/main.jsonl`, other]])
  const w = world(on, files)
  await $.session.start(START)
  expect(await call($, POST, { kind: 'status', text: 'lane K: tests written' })).toContain('posted')
  expect(await call($, POST, { kind: 'ruling', text: 'x'.repeat(3000) })).toContain('posted')
  expect(new Set(w.writes)).toEqual(new Set([OWN]))
  expect(files.get(`${DIR}/main.jsonl`)).toBe(other)
  const mine = parsePosts(files.get(OWN) ?? '')
  expect(mine).toHaveLength(2)
  expect(mine[0]).toMatchObject({ at: NOW, sessionId: 'sess-1', label: 'demo-wt', branch: 'feat/x', kind: 'status', text: 'lane K: tests written' })
  expect(mine[1]?.text.length).toBe(2000)
  // The reader sees the main checkout's post beside this worktree's.
  const read = await call($, READ, {})
  expect(read).toContain('main checkout here')
  expect(read.indexOf('main checkout here')).toBeLessThan(read.indexOf('lane K: tests written'))
})

test('a bad kind or empty text is refused without a write', solo('board'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  expect(await call($, POST, { kind: 'shout', text: 'x' })).toContain('kind')
  expect(await call($, POST, { kind: 'note', text: '  ' })).toContain('text')
  expect(w.writes).toEqual([])
})

test('board_read merges, filters by since and kind, and skips a torn line', solo('board'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const files = new Map<string, string>([
    [`${DIR}/a.jsonl`, `${jsonl(post({ at: NOW - 90 * MINUTE, text: 'long ago' }), post({ at: NOW - 10 * MINUTE, text: 'a recent' }))}{"at":`],
    [`${DIR}/b.jsonl`, jsonl(post({ at: NOW - 5 * MINUTE, text: 'b ruled', sessionId: 'b', kind: 'ruling' }))],
  ])
  world(on, files)
  await $.session.start(START)
  const all = await call($, READ, {})
  expect(all.indexOf('long ago')).toBeLessThan(all.indexOf('a recent'))
  expect(all.indexOf('a recent')).toBeLessThan(all.indexOf('b ruled'))
  const since = await call($, READ, { sinceMinutes: 30 })
  expect(since).not.toContain('long ago')
  expect(since).toContain('a recent')
  expect(await call($, READ, { kind: 'ruling' })).not.toContain('a recent')
})

test('with files empty an Edit of STATUS.md runs; listed, it is refused with the post instruction', solo('board'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  const ran = await $.tool.call({ tool: 'Edit', file_path: 'C:\\git\\demo-wt\\STATUS.md', old_string: 'a', new_string: 'b' })
  expect(ran.deny).toBeUndefined()
  expect(w.edits).toBe(1)
})

test('listed files: Edit and Write on a match are denied, anything else runs', solo('board', { files: 'STATUS.md' }), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  const denied = await $.tool.call({ tool: 'Edit', file_path: 'C:\\git\\demo-wt\\STATUS.md', old_string: 'a', new_string: 'b' })
  expect(denied.deny).toContain('board_post')
  expect((await $.tool.call({ tool: 'Write', file_path: 'C:\\git\\demo-wt\\STATUS.md', content: 'x' })).deny).toContain('board_post')
  expect(w.edits).toBe(0)
  expect((await $.tool.call({ tool: 'Edit', file_path: 'C:\\git\\demo-wt\\README.md', old_string: 'a', new_string: 'b' })).deny).toBeUndefined()
  expect(w.edits).toBe(1)
})

test('/board post writes a note (or the kind named first); /board export writes Markdown; /board opens the pane', solo('board'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const files = new Map<string, string>([[`${DIR}/b.jsonl`, jsonl(post({ at: NOW - MINUTE, text: 'b ruled', sessionId: 'b', kind: 'ruling' }))]])
  const w = world(on, files)
  await $.session.start(START)
  expect((await board($, 'post check the migration first')).text).toContain('posted')
  await board($, 'post ruling ship it Friday')
  const mine = parsePosts(files.get(OWN) ?? '')
  expect(mine.map(p => [p.kind, p.text])).toEqual([
    ['note', 'check the migration first'],
    ['ruling', 'ship it Friday'],
  ])
  expect((await board($, 'export notes/board.md')).text).toContain('board.md')
  const md = files.get('C:/git/demo-wt/notes/board.md') ?? ''
  expect(md).toContain('## Rulings')
  expect(md).toContain('b ruled')
  expect((await board($, '')).text).toContain('3 posts')
  expect(w.opened).toBe(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /ship it Friday/ })).toBeDefined()
  await ui.press({ key: 'kind-ruling' })
  expect(await ui.find({ type: 'Text', text: /check the migration first/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /b ruled/ })).toBeDefined()
  await ui.unmount()
})

describe('demo', () => {
  test('demo lists the ids; demo pane shows sample posts marked demo and writes nothing; off clears', solo('board'), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    expect((await board($, 'demo')).text).toBe('demo ids: /board demo pane | off')
    expect((await board($, 'demo pane')).text).toContain('demo pane')
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: /\(demo\)/ })).toBeDefined()
    await ui.unmount()
    expect((await board($, 'demo off')).text).toBe('demo off: the sample posts are cleared.')
    expect(w.writes).toEqual([])
  })
})

test('a name another lists falls back to tareboard', solo('board'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, new Map(), [{ name: 'board', description: 'Someone else', source: 'user' }])
  await $.session.start(START)
  expect(w.registered).toContain('tareboard')
  expect(w.registered).not.toContain('board')
})

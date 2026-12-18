// turf's tests: tare with turf on (and sessions beside it, which carries turf's fields to the presence file).

import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { classifyGit } from '../../hooks/features/turf/git'
import { canonical, inTree, namesPath, relPath, shellDir, touch } from '../../hooks/features/turf/policy'
import { forgetPeers } from '../../hooks/shared/peers'
import type { Peer } from '../../hooks/shared/peers'
import { also, CMD, solo } from '../solo'

const MINUTE = 60_000
const NOW = Date.UTC(2026, 11, 1, 18, 0)
const ROOT = 'C:/Users/dev/.claude/tare/sessions'
const OWN = `${ROOT}/2026-12/sess-1.json`
const TREE = 'C:/git/demo-wt'
const START = { cwd: 'C:\\git\\demo-wt', surface: 'desktop', isInteractive: true } as const
/** The terminal shows an ask; the desktop app answers it unseen, so turf blocks there instead. */
const TERM = { ...START, surface: 'terminal' } as const
const FILE = 'C:\\git\\demo-wt\\src\\a.ts'

const turf = (opts: Parameters<typeof solo>[1] = {}) => also(solo('turf', opts), 'sessions')

const peer = (o: Partial<Peer> & { sessionId: string }): Peer => ({
  v: 1,
  startedAt: NOW - 60 * MINUTE,
  aliveAt: NOW - MINUTE,
  cwd: TREE,
  tree: TREE,
  repo: 'C:/git/demo',
  branch: 'lane-a',
  label: '',
  lastPrompt: '',
  lastPromptAt: 0,
  lastSay: '',
  turn: 'running',
  turnAt: NOW - MINUTE,
  pub: {},
  ...o,
})

/** A peer in this tree that touched src/a.ts `ago` ms before NOW. */
const toucher = (ago: number, o: Partial<Peer> = {}): Peer => peer({ sessionId: 'a', pub: { turf: { touched: { 'src/a.ts': NOW - ago }, hits: 0 } }, ...o })

/** git's top level for a folder (`git -C <dir> rev-parse`), and the folder the session runs in now; reset by world(). */
let topOf: (dir: string) => string = () => TREE
let sessionCwd: string = START.cwd

type World = {
  files: Map<string, string>
  ran: string[]
  asked: string[]
  /** The option labels of each ask, in the order shown. */
  options: string[][]
  toasts: string[]
  status: (string | undefined)[]
  /** Tools the engine refuses. */
  refuse: Set<string>
  /** session.id throws once set (the engine failing under turf). */
  boom: boolean
}

/** `answer`: the person's pick, or null for nobody to ask. */
const world = (on: On, peers: Peer[] = [], answer: () => string | null = () => null): World => {
  forgetPeers()
  topOf = dir => (inTree(TREE, dir) ? TREE : dir)
  sessionCwd = START.cwd
  const w: World = { files: new Map(), ran: [], asked: [], options: [], toasts: [], status: [], refuse: new Set(), boom: false }
  for (const p of peers) w.files.set(`${ROOT}/2026-12/${p.sessionId}.json`, JSON.stringify(p))
  mock.store(on, { welcomed: ['sessions', 'turf'] })
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('session.id', () => {
    if (w.boom) throw new Error('boom')
    return { value: 'sess-1' }
  })
  on('session.cwd', () => ({ value: sessionCwd }))
  on('session.info', () => ({ value: { platform: sessionCwd.startsWith('/') ? 'linux' : 'windows' } as never }))
  on('session.repo', () => ({ value: { root: 'C:\\git\\demo', remote: null, internal: false, name: null } }))
  on('command.list', () => ({ value: [] as never }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('process.run', (_, e) => {
    const c = e.argv.indexOf('-C')
    const dir = c === -1 ? TREE : String(e.argv[c + 1]).replace(/\\/g, '/').replace(/\/$/, '')
    const top = topOf(dir)
    const prefix = relPath(top, dir.replace('C:/junction', TREE))
    const second = e.argv.includes('--show-prefix') ? (prefix ? prefix + '/' : '') : 'feat/x'
    return { value: { exitCode: top ? 0 : 1, stdout: `${top}\n${second}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const key = (path: string) => path.replace(/\\/g, '/')
  on('fs.read', (_, e) => {
    const text = w.files.get(key(e.path))
    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    w.files.set(key(e.path), e.text)
    return { value: undefined }
  })
  on('fs.list', (_, e) => {
    const dir = `${key(e.path)}/`
    const names = [...w.files.keys()].filter(p => p.startsWith(dir) && !p.slice(dir.length).includes('/'))
    return { value: names.map(p => ({ name: p.slice(dir.length), kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })) }
  })
  on('ui.status', (_, e) => {
    w.status.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('tool.call', (_, e) => {
    if (e.tool === 'AskUserQuestion') {
      const question = e.questions[0]?.question ?? ''
      w.asked.push(question)
      w.options.push((e.questions[0]?.options ?? []).map(o => (typeof o === 'string' ? o : o.label)))
      const pick = answer()
      return pick === null ? { deny: 'nobody to ask' } : { result: { questions: e.questions, answers: { [question]: pick } } }
    }
    if (w.refuse.has(e.tool)) return { deny: 'refused' }
    w.ran.push(e.tool === 'Bash' ? `Bash ${e.command}` : e.tool)
    return { result: {}, text: 'ok' } as never
  })
  return w
}

type Out = { deny?: string; context?: readonly string[] }
const edit = async ($: Engine, file = FILE): Promise<Out> => (await $.tool.call({ tool: 'Edit', file_path: file, old_string: 'a', new_string: 'b' } as never)) as Out
const bash = async ($: Engine, command: string): Promise<Out> => (await $.tool.call({ tool: 'Bash', command } as never)) as Out
const said = (o: Out): string => (o.context ?? []).filter(l => l.startsWith('turf')).join('\n')
const own = (w: World): Peer => JSON.parse(w.files.get(OWN) ?? 'null') as Peer

describe('pure parts', () => {
  test('the git commands that can take a peer’s work, and the ones that cannot', solo('turf'), () => {
    const risky = [
      'git stash',
      'git stash push -m wip',
      'git stash pop',
      'git reset --hard HEAD~1',
      'git clean -fd',
      'git clean --force',
      'git checkout -- src/a.ts',
      'git checkout .',
      'git restore src/a.ts',
      'git pull --rebase',
      'git rebase main',
      'git add -A',
      'git add .',
      'git add -u',
      'git commit -am "wip"',
      'git commit --all -m x',
      'git switch main',
      'git checkout main',
      'cd sub && git -C .. stash',
      'git --no-pager reset --hard',
    ]
    for (const c of risky) expect(classifyGit(c), c).not.toBeNull()
    const safe = [
      'git stash list',
      'git stash show -p',
      'git reset HEAD src/a.ts',
      'git clean -n',
      'git pull',
      'git add src/a.ts',
      'git commit -m "x"',
      'git status',
      'git log --oneline',
      'git diff',
      'git checkout',
      'git rebase --abort',
      'echo git stash',
      'git commit -m "git stash"',
    ]
    for (const c of safe) expect(classifyGit(c), c).toBeNull()
  })

  test('paths: relative to the tree, newest 300 kept, named in a command as a whole path', solo('turf'), () => {
    expect(relPath(TREE, 'C:\\Git\\demo-wt\\src\\a.ts')).toBe('src/a.ts')
    expect(relPath(TREE, 'C:/git/demo-wt2/src/a.ts')).toBeUndefined()
    expect(relPath(TREE, 'D:/elsewhere/a.ts')).toBeUndefined()
    let m: Record<string, number> = {}
    for (let i = 0; i < 305; i++) m = touch(m, `f${i}`, i)
    m = touch(m, 'f10', 999)
    expect(Object.keys(m)).toHaveLength(300)
    expect(m.f0).toBeUndefined()
    expect(m.f10).toBe(999)
    expect(Object.keys(m).at(-1)).toBe('f10')
    expect(namesPath('sed -i s/a/b/ src/a.ts', 'src/a.ts')).toBe(true)
    expect(namesPath('rm "src\\a.ts"', 'src/a.ts')).toBe(true)
    expect(namesPath('rm src/a.tsx', 'src/a.ts')).toBe(false)
    expect(namesPath('rm lib/src/a.ts', 'src/a.ts')).toBe(false)
  })
})

test('publish reaches the presence file: an Edit puts the path and its time under pub.turf', turf(), async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  expect((await edit($)).deny).toBeUndefined()
  await $.tool.call({ tool: 'Write', file_path: 'C:/git/demo-wt/README.md', content: 'x' } as never)
  // Outside the tree: not recorded.
  await edit($, 'C:/elsewhere/b.ts')
  await clock.advance(15_000)
  expect(own(w).pub.turf).toEqual({ touched: { 'src/a.ts': NOW, 'README.md': NOW }, hits: 0 })
})

// A peer reads presence files at most 20 s stale. With the write also put off 15 s, an edit within about 35 s of a
// peer's went unseen; a touch is what turf is for, so it goes to the file at once.
test('a touch reaches the presence file at once, not with the next 15 s write', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  await edit($)
  expect(own(w).pub.turf).toEqual({ touched: { 'src/a.ts': NOW }, hits: 0 })
})

// #35: presence was read from a 20 s cache, so a peer's edit a few seconds before this one went unseen.
test("a write is checked against presence no more than a second old, not the 20 s cache", turf(), async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, [peer({ sessionId: 'a' })])
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  expect(said(await edit($, 'C:\\git\\demo-wt\\src\\b.ts'))).toBe('') // reads presence: the peer has touched nothing
  await clock.advance(5_000)
  const touched = peer({ sessionId: 'a', aliveAt: NOW + 4_000, pub: { turf: { touched: { 'src/a.ts': NOW + 4_000 }, hits: 0 } } })
  w.files.set(`${ROOT}/2026-12/a.json`, JSON.stringify(touched))
  const note = said(await edit($))
  expect(note).toContain('lane-a')
  expect(note).toContain('src/a.ts')
})

test('a failed or refused write is not recorded; shell writes are checked, not recorded', turf(), async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  w.refuse.add('Edit')
  await $.session.start(START)
  await edit($)
  await bash($, 'echo x > src/b.ts')
  await clock.advance(15_000)
  expect(own(w).pub.turf).toBeUndefined()
})

test('sessions off: turf is inert and says so once', solo('turf'), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, [toucher(3 * MINUTE)])
  await $.session.start(START)
  expect(said(await edit($))).toBe('')
  expect(said(await bash($, 'git stash'))).toBe('')
  expect(w.toasts.filter(t => t.includes('turf'))).toHaveLength(1)
  expect(w.toasts.find(t => t.includes('turf'))).toContain('sessions')
})

test('a live peer in this tree touched the path: one note naming it, once per path per turn', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, [toucher(3 * MINUTE)])
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  const first = said(await edit($))
  expect(first).toContain('lane-a')
  expect(first).toContain('src/a.ts')
  expect(first).toContain('3m ago')
  expect(first).toContain('re-read')
  expect(said(await edit($))).toBe('')
  await $.turn.start({ text: 'again', turnId: 't2' })
  expect(said(await edit($))).toContain('lane-a')
  expect(w.ran.filter(t => t === 'Edit')).toHaveLength(3)
  expect(w.status.at(-1)).toBe('1 peer here')
})

test('no note for a peer in another worktree, a stale touch, or an ended peer', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [
    toucher(3 * MINUTE, { sessionId: 'b', tree: 'C:/git/demo' }),
    toucher(20 * MINUTE, { sessionId: 'c' }),
    toucher(3 * MINUTE, { sessionId: 'd', endedAt: NOW - MINUTE }),
  ])
  await $.session.start(START)
  expect(said(await edit($))).toBe('')
})

test('edits off: no note', turf({ edits: 'off' }), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [toucher(3 * MINUTE)])
  await $.session.start(START)
  expect(said(await edit($))).toBe('')
})

test('a shell command naming a peer’s path gets the note; a read-only one does not', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [toucher(3 * MINUTE)])
  await $.session.start(START)
  expect(said(await bash($, 'cat src/a.ts'))).toBe('')
  expect(said(await bash($, 'sed -i s/a/b/ src/a.ts'))).toContain('src/a.ts')
})

test('git: a command that can take a peer’s work gets a note while a peer is live in this tree; a safe one none', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, [peer({ sessionId: 'a', label: 'build the radar' })])
  await $.session.start(START)
  expect(said(await bash($, 'git stash list'))).toBe('')
  const note = said(await bash($, 'git stash'))
  expect(note).toContain('build the radar')
  expect(note).toContain('stash')
  expect(said(await bash($, 'git stash'))).toBe('')
  expect(w.ran).toEqual(['Bash git stash list', 'Bash git stash', 'Bash git stash'])
})

test('git: no note when the only live peer works in another tree', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [peer({ sessionId: 'a', tree: 'C:/git/demo' })])
  await $.session.start(START)
  expect(said(await bash($, 'git reset --hard'))).toBe('')
})

const NESTED = `${TREE}/sandbox/wt/orch`
const nestedTop = (dir: string): string => (dir.toLowerCase().startsWith(NESTED.toLowerCase()) ? NESTED : TREE)

test('presence follows the tree without carrying touches across', turf(), async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  topOf = nestedTop
  await $.session.start(START)
  await edit($, TREE + '/old.ts')
  sessionCwd = NESTED
  await edit($, NESTED + '/src/a.ts')
  expect(own(w).tree).toBe(TREE)
  expect(own(w).pub.turf).toEqual({ touched: { 'old.ts': NOW }, hits: 0 })
  await $.turn.start({ text: 'go', turnId: 't1' })
  await clock.advance(15_000)
  expect(own(w).tree).toBe(NESTED)
  expect(own(w).pub.turf).toEqual({ touched: { 'src/a.ts': NOW }, hits: 0 })
  sessionCwd = TREE
  await $.turn.start({ text: 'back', turnId: 't2' })
  await clock.advance(15_000)
  expect(own(w).pub.turf).toEqual({ touched: { 'old.ts': NOW }, hits: 0 })
})

test('parent targets from a nested tree check the parent', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [toucher(MINUTE, { label: 'parent' }), toucher(MINUTE, { sessionId: 'b', label: 'nested', tree: NESTED })])
  topOf = nestedTop
  await $.session.start(START)
  sessionCwd = NESTED
  expect(said(await edit($))).toContain('parent')
  expect(said(await bash($, 'git -C ../../.. stash'))).toContain('parent')
})

test('tree lookups retry failures', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [peer({ sessionId: 'b', label: 'nested', tree: NESTED })])
  await $.session.start(START)
  topOf = dir => (dir === NESTED ? '' : TREE)
  const cmd = 'git -C sandbox/wt/orch stash'
  expect(said(await bash($, cmd))).toBe('')
  topOf = nestedTop
  expect(said(await bash($, cmd))).toContain('nested')
})

test('tree lookups expire successes', turf(), async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on, [peer({ sessionId: 'b', label: 'nested', tree: NESTED })])
  await $.session.start(START)
  const reset = 'git -C sandbox/wt/orch/src reset --hard'
  expect(said(await bash($, reset))).toBe('')
  topOf = nestedTop
  expect(said(await bash($, reset))).toBe('')
  await clock.advance(MINUTE)
  expect(said(await bash($, reset))).toContain('nested')
})

test('tree cache evicts old folders', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [peer({ sessionId: 'b', label: 'nested', tree: NESTED })])
  await $.session.start(START)
  const cmd = 'git -C sandbox/wt/orch stash'
  expect(said(await bash($, cmd))).toBe('')
  topOf = nestedTop
  for (let i = 0; i < 256; i++) await bash($, 'git -C dir' + i + ' stash')
  expect(said(await bash($, cmd))).toContain('nested')
})

test('git approvals and notes stay in their tree', turf({ git: 'ask' }), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, [peer({ sessionId: 'a', label: 'parent' }), peer({ sessionId: 'b', tree: NESTED, label: 'nested' })], () => 'Run')
  topOf = nestedTop
  await $.session.start(TERM)
  expect(said(await bash($, 'git stash'))).toContain('parent')
  expect(said(await bash($, 'git -C sandbox/wt/orch stash'))).toContain('nested')
  expect(said(await bash($, 'git -C ./sandbox/wt/orch/ stash'))).toBe('')
  expect(w.asked).toHaveLength(2)
})

test('Git Bash edits and junctions use the git root and prefix', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, [toucher(MINUTE, { tree: 'c:\\GIT\\demo-wt\\' })])
  topOf = dir => (dir.startsWith('C:/junction') || inTree(TREE, dir) ? TREE : '')
  await $.session.start(START)
  expect(said(await edit($, '/c/git/demo-wt/src/A.ts'))).toContain('lane-a')
  await $.turn.start({ text: 'again', turnId: 't2' })
  expect(said(await edit($, 'C:/junction/src/a.ts'))).toContain('lane-a')
  expect(own(w).pub.turf).toEqual({ touched: { 'src/a.ts': NOW }, hits: 2 })
})

test('Linux sibling trees and files keep case', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [toucher(MINUTE, { tree: '/c/Repo', label: 'upper' }), toucher(MINUTE, { sessionId: 'b', tree: '/c/repo', label: 'lower' })])
  sessionCwd = '/c/Repo'
  topOf = dir => (dir.startsWith('/c/Repo') ? '/c/Repo' : '/c/repo')
  await $.session.start({ ...START, cwd: sessionCwd })
  expect(said(await edit($, '/c/Repo/src/A.ts'))).toBe('')
  expect(said(await edit($, '/c/Repo/src/a.ts'))).toContain('upper')
  expect(said(await edit($, '/c/repo/src/a.ts'))).toContain('lower')
  expect(canonical('/Users/Dev/', 'macos')).toBe('/users/dev')
  expect(canonical('/c/Repo/', 'linux')).toBe('/c/Repo')
})

test('colon paths have distinct keys and slash aliases share one', turf(), async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, [
    peer({ sessionId: 'a', tree: '/repo', pub: { turf: { touched: { 'x:y': NOW } } } }),
    peer({ sessionId: 'b', tree: '/repo:x', pub: { turf: { touched: { y: NOW } } } }),
  ])
  sessionCwd = '/repo'
  topOf = dir => dir
  await $.session.start({ ...START, cwd: sessionCwd })
  expect(said(await edit($, '/repo/x:y'))).toContain('x:y')
  expect(said(await edit($, '/repo:x/y'))).toContain('touched y')
  w.files.set(ROOT + '/2026-12/b.json', JSON.stringify(peer({ sessionId: 'b', tree: '/repo:x/', pub: { turf: { touched: { y: NOW } } } })))
  await clock.advance(2_000)
  expect(said(await edit($, '/repo:x/y'))).toBe('')
})

test('each risky link uses its own git directory', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [peer({ sessionId: 'a', label: 'parent' }), peer({ sessionId: 'b', tree: NESTED, label: 'nested' })])
  topOf = nestedTop
  await $.session.start(START)
  const note = said(await bash($, 'git status && git -C sandbox/wt/orch stash'))
  expect(note).toContain('nested')
  expect(note).not.toContain('parent')
  const lines = said(await bash($, 'git -C "sandbox/wt/orch" reset --hard; git stash'))
  expect(lines.split('\n')[0]).toContain('nested')
  expect(lines.split('\n')[1]).toContain('parent')
  expect(said(await bash($, 'git status && cd sandbox && git -C wt -C orch clean -fd'))).toContain('nested')
})

test('git in a worktree nested in this checkout\'s folder names only that tree\'s peers, never this one\'s', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [peer({ sessionId: 'a', label: 'kit 1.7.1' }), peer({ sessionId: 'b', label: 'orch lane', tree: NESTED })])
  topOf = nestedTop
  await $.session.start(START)
  const nested = said(await bash($, 'cd sandbox/wt/orch && git switch -c engine-wave origin/main'))
  expect(nested).toContain('orch lane')
  expect(nested).not.toContain('kit 1.7.1')
  const viaC = said(await bash($, `git -C ${NESTED} stash`))
  expect(viaC).toContain('orch lane')
  expect(viaC).not.toContain('kit 1.7.1')
  // this checkout's own tree still names its own peer, and only it
  const own = said(await bash($, 'git reset --hard'))
  expect(own).toContain('kit 1.7.1')
  expect(own).not.toContain('orch lane')
})

test('the session\'s tree follows the folder it runs in now: moved into a nested worktree, the checkout\'s peers are not named', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [peer({ sessionId: 'a', label: 'kit 1.7.1' })])
  topOf = nestedTop
  await $.session.start(START)
  sessionCwd = NESTED
  expect(said(await bash($, 'git stash'))).toBe('')
})

test('an edit in a nested worktree names that tree\'s peer, never this one\'s, and is not recorded as this tree\'s path', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, [toucher(MINUTE, { label: 'kit 1.7.1' }), toucher(MINUTE, { sessionId: 'b', label: 'orch lane', tree: NESTED })])
  topOf = nestedTop
  await $.session.start(START)
  const note = said(await edit($, `${NESTED}/src/a.ts`))
  expect(note).toContain('orch lane')
  expect(note).not.toContain('kit 1.7.1')
  expect(Object.keys((own(w).pub.turf as { touched?: Record<string, number> } | undefined)?.touched ?? {})).toEqual([])
  // this tree's own file still names this tree's peer
  const here = said(await edit($))
  expect(here).toContain('kit 1.7.1')
  expect(here).not.toContain('orch lane')
})

test('a peer not seen for longer than the live limit is not named', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [peer({ sessionId: 'a', label: 'gone quiet', aliveAt: NOW - 6 * MINUTE })])
  await $.session.start(START)
  expect(said(await bash($, 'git reset --hard'))).toBe('')
})

test('git ask: the person picks; nobody to ask refuses naming the peer and # turf-ok, which lets one through', turf({ git: 'ask' }), async ($, on) => {
  mock.clock(on, { now: NOW })
  let pick: string | null = "Don't run"
  const w = world(on, [peer({ sessionId: 'a' })], () => pick)
  await $.session.start(TERM)
  expect((await bash($, 'git reset --hard')).deny).toContain("Don't run")
  pick = null
  const refused = (await bash($, 'git reset --hard')).deny ?? ''
  expect(refused).toContain('lane-a')
  expect(refused).toContain('# turf-ok')
  expect((await bash($, 'git reset --hard # turf-ok')).deny).toBeUndefined()
  pick = 'Run'
  expect((await bash($, 'git clean -fd')).deny).toBeUndefined()
  expect(w.asked).toHaveLength(3)
  expect(w.ran).toEqual(['Bash git reset --hard # turf-ok', 'Bash git clean -fd'])
})

test('edits ask: Skip refuses; nobody to ask refuses once, the retry on that path runs', turf({ edits: 'ask' }), async ($, on) => {
  mock.clock(on, { now: NOW })
  let pick: string | null = 'Skip'
  const w = world(on, [toucher(3 * MINUTE)], () => pick)
  await $.session.start(START)
  expect((await edit($)).deny).toContain('Skip')
  pick = null
  const refused = (await edit($)).deny ?? ''
  expect(refused).toContain('lane-a')
  expect(refused).toContain('src/a.ts')
  expect((await edit($)).deny).toBeUndefined()
  expect(w.ran.filter(t => t === 'Edit')).toHaveLength(1)
})

test('ask lists the safe choice first: an answer given unseen picks the first option, and that refuses', turf({ edits: 'ask', git: 'ask' }), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, [toucher(3 * MINUTE)], () => 'x')
  await $.session.start(TERM)
  await edit($)
  await bash($, 'git stash')
  expect(w.options).toEqual([['Skip', 'Change it anyway'], ["Don't run", 'Run']])
})

describe('turfGit ask in the desktop app: a block, and a pass only the person can grant', () => {
  const allow = ($: Engine, origin: string = 'composer') =>
    $.command.run({ command: 'turf', args: 'allow', ...CMD, origin: { kind: origin } } as never)

  test('blocks without asking: names the peer and the files at risk, tells the model to stop and ask in chat; # turf-ok does not lift it', turf({ git: 'ask' }), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, [toucher(3 * MINUTE)], () => 'Run')
    await $.session.start(START)
    const out = (await bash($, 'git stash')).deny ?? ''
    expect(out).toContain('lane-a')
    expect(out).toContain('src/a.ts')
    expect(out).toMatch(/stop and ask the user in chat/i)
    expect(out).toMatch(/do not retry/i)
    expect(out).toContain('/turf allow')
    expect(out).not.toContain('# turf-ok')
    expect((await bash($, 'git stash # turf-ok')).deny).toContain('lane-a')
    expect(w.asked).toEqual([])
    expect(w.ran).toEqual([])
  })

  test('the person’s /turf allow lets the next git command through once, with a note; a second is blocked again', turf({ git: 'ask' }), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, [toucher(3 * MINUTE)])
    await $.session.start(START)
    expect((await bash($, 'git stash')).deny).toBeDefined()
    expect((await allow($)).text ?? '').toMatch(/next/)
    const passed = await bash($, 'git stash')
    expect(passed.deny).toBeUndefined()
    expect(said(passed)).toContain('lane-a')
    expect((await bash($, 'git reset --hard')).deny).toContain('lane-a')
    expect(w.ran).toEqual(['Bash git stash'])
  })

  test('typed in the desktop app (an sdk host) counts as the person', turf({ git: 'ask' }), async ($, on) => {
    mock.clock(on, { now: NOW })
    world(on, [toucher(3 * MINUTE)])
    await $.session.start(START)
    expect((await allow($, 'sdk')).text ?? '').toMatch(/granted/)
    expect((await bash($, 'git stash')).deny).toBeUndefined()
  })

  test('a pass covers a whole chain and is spent by it', turf({ git: 'ask' }), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, [toucher(3 * MINUTE)])
    await $.session.start(START)
    await allow($)
    expect((await bash($, 'git stash && git reset --hard')).deny).toBeUndefined()
    expect((await bash($, 'git stash')).deny).toBeDefined()
    expect(w.ran).toEqual(['Bash git stash && git reset --hard'])
  })

  test('a pass expires after about two minutes', turf({ git: 'ask' }), async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, [toucher(3 * MINUTE)])
    await $.session.start(START)
    await allow($)
    await clock.advance(2 * MINUTE + 5_000)
    expect((await bash($, 'git stash')).deny).toContain('lane-a')
    expect(w.ran).toEqual([])
    await allow($)
    await clock.advance(MINUTE)
    expect((await bash($, 'git stash')).deny).toBeUndefined()
  })

  test('only the person can grant it: a model-run /turf allow grants nothing', turf({ git: 'ask' }), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, [toucher(3 * MINUTE)])
    await $.session.start(START)
    expect(((await allow($, 'model')).text ?? '')).toMatch(/only/i)
    expect((await bash($, 'git stash')).deny).toContain('lane-a')
    expect(w.ran).toEqual([])
  })

  test('no peer at risk, no block', turf({ git: 'ask' }), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, [])
    await $.session.start(START)
    expect((await bash($, 'git stash')).deny).toBeUndefined()
    expect(w.asked).toEqual([])
    expect(w.ran).toEqual(['Bash git stash'])
  })

  test('note and off behave as before; /turf allow says it is not guarding', turf({ git: 'note' }), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, [toucher(3 * MINUTE)])
    await $.session.start(START)
    expect(said(await bash($, 'git stash'))).toContain('lane-a')
    expect((await allow($)).text ?? '').toMatch(/turfGit/)
    expect(w.ran).toEqual(['Bash git stash'])
  })

  test('off checks nothing', turf({ git: 'off' }), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, [toucher(3 * MINUTE)])
    await $.session.start(START)
    expect((await bash($, 'git stash')).deny).toBeUndefined()
    expect(w.ran).toEqual(['Bash git stash'])
  })

  test('the terminal keeps the ask, and no /turf allow is needed there', turf({ git: 'ask' }), async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, [toucher(3 * MINUTE)], () => 'Run')
    await $.session.start(TERM)
    expect((await bash($, 'git stash')).deny).toBeUndefined()
    expect(w.asked).toHaveLength(1)
    expect((await allow($)).text ?? '').toMatch(/no pass needed/i)
  })
})

test('a throw inside turf fails open: the call runs', turf({ edits: 'ask', git: 'ask' }), async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, [toucher(3 * MINUTE)])
  await $.session.start(START)
  w.boom = true
  forgetPeers()
  expect((await edit($)).deny).toBeUndefined()
  expect((await bash($, 'git stash')).deny).toBeUndefined()
  expect(w.ran).toEqual(['Edit', 'Bash git stash'])
})

describe('the folder a shell command works in', () => {
  test('a leading cd, pushd or Set-Location, or git -C, names it; resolved against the session folder; Git Bash drive paths too', solo('turf'), () => {
    expect(shellDir('git stash', TREE)).toBeNull()
    expect(shellDir('cd C:\\git\\other && git stash', TREE)).toBe('C:/git/other')
    expect(shellDir('cd /c/git/other && git add -A', TREE)).toBe('C:/git/other')
    expect(shellDir('cd "C:/git/my repo"; git reset --hard', TREE)).toBe('C:/git/my repo')
    expect(shellDir('Set-Location -Path C:\\git\\other; git stash', TREE)).toBe('C:/git/other')
    expect(shellDir('pushd ../other && git stash', TREE)).toBe('C:/git/other')
    expect(shellDir('cd src && git stash', TREE)).toBe(`${TREE}/src`)
    expect(shellDir('git -C C:/git/other stash', TREE)).toBe('C:/git/other')
  })

  test('a cd partway through a chain, before the first git word, names the folder; one after it does not', solo('turf'), () => {
    expect(shellDir('cp a b && node -e "x" && cd /c/git/other && git fetch && git switch -c x', TREE)).toBe('C:/git/other')
    expect(shellDir('cd /c/git/one; echo hi || cd /c/git/two && git stash', TREE)).toBe('C:/git/two')
    expect(shellDir('echo "a && b" && cd /c/git/other && git stash', TREE)).toBe('C:/git/other')
    expect(shellDir('git stash && cd /c/git/other && git status', TREE)).toBeNull()
    expect(shellDir('cp a b && git fetch && cd /c/git/other', TREE)).toBeNull()
    expect(shellDir('cp a b && cd src && git stash', TREE)).toBe(`${TREE}/src`)
    expect(inTree(TREE, shellDir('make && cd src/lib && git stash', TREE) ?? '')).toBe(true)
    expect(shellDir('cd /c/git/other && git -C ../third stash', TREE)).toBe('C:/git/third')
    expect(shellDir('cd /c/git/other && git -C C:/git/third stash', TREE)).toBe('C:/git/third')
  })

  test('inTree: the tree itself or below it, any case', solo('turf'), () => {
    expect(inTree(TREE, 'c:/GIT/demo-wt')).toBe(true)
    expect(inTree(TREE, `${TREE}/src`)).toBe(true)
    expect(inTree(TREE, 'C:/git/demo-wt-2')).toBe(false)
    expect(inTree(TREE, 'C:/git/other')).toBe(false)
  })
})

test('git in another folder (cd there first, or git -C) says nothing about this tree’s peers; inside the tree it still does', turf(), async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, [peer({ sessionId: 'a', label: 'build the radar' })])
  await $.session.start(START)
  expect(said(await bash($, 'cd /c/git/other && git stash'))).toBe('')
  expect(said(await bash($, 'git -C C:\\git\\other reset --hard'))).toBe('')
  expect(said(await bash($, 'cd src && git stash'))).toContain('build the radar')
})

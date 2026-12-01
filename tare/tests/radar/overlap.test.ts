import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { parseDirtyZ, parseWorktrees } from '../../hooks/features/radar/overlap'
import { pubOf, publishRemote, resetPub } from '../../hooks/features/radar/pub'
import type { Pr, Remote } from '../../hooks/features/radar/watch'
import { published } from '../../hooks/shared/peers'
import { also, solo } from '../solo'

const T0 = Date.parse('2026-12-01T12:00:00Z')
const OID = 'c81aad28f3305006a57d9e0f71e702e6a37b662f'
const GIT_OUT = [`# branch.oid ${OID}`, '# branch.head feat/x', '# branch.upstream origin/feat/x', '# branch.ab +0 -0', ''].join('\n')
const START = { cwd: 'C:\\git\\demo', surface: 'terminal', isInteractive: true } as const

const tree = (path: string, branch: string | null): string =>
  [`worktree ${path}`, 'HEAD 0123456789abcdef0123456789abcdef01234567', branch === null ? 'detached' : `branch refs/heads/${branch}`, ''].join('\n')

const WORKTREES = [tree('C:/git/demo', 'feat/x'), tree('C:/git/demo-y', 'feat/y'), tree('C:/git/demo-z', null)].join('\n')

type Fake = {
  argvs: string[][]
  /** Refs `git rev-parse --verify` finds. */
  bases: string[]
  worktrees: string
  /** `git diff --name-only <base>...<ref>` by ref. */
  diffs: Record<string, string>
  /** `git status --porcelain -z` by the worktree it runs in. */
  dirty: Record<string, string>
  /** `git worktree list`: throws, or never answers. */
  listMode: 'ok' | 'throw' | 'hang'
  pr: Pr | null
}

const world = (on: On, env: Record<string, string> = {}): Fake => {
  const f: Fake = {
    argvs: [],
    bases: ['origin/HEAD'],
    worktrees: WORKTREES,
    diffs: { HEAD: 'src/shared.ts\nsrc/x.ts\n', 'feat/y': 'src/shared.ts\nsrc/y.ts\n' },
    dirty: { 'C:/git/demo': '', 'C:/git/demo-y': ' M src/dirty.ts\0R  src/moved.ts\0src/was.ts\0' },
    listMode: 'ok',
    pr: null,
  }
  mock.store(on)
  mock.env(on, env)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.turns', () => ({ value: 1 }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => ({ text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }))
  on('tool.call', () => ({ result: { stdout: 'engine', stderr: '', interrupted: false } as never }))
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    f.argvs.push(argv)
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const fail = (stderr: string) => ({ value: { exitCode: 1, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    const line = argv.join(' ')
    if (argv[0] === 'gh') {
      if (argv[1] === 'api') return ok('me\n')
      if (argv[1] === 'pr' && f.pr !== null) return ok(rawPr(f.pr))
      if (argv[1] === 'pr') return fail('no pull requests found for branch "feat/x"')
      return ok('[]')
    }
    if (line.includes('status --porcelain=v2')) return ok(GIT_OUT)
    if (line.includes('rev-parse --show-toplevel')) return ok('C:/git/demo\n')
    if (line.includes('rev-parse --verify')) {
      const ref = (argv.at(-1) ?? '').replace('^{commit}', '')
      return f.bases.includes(ref) ? ok(`${OID}\n`) : fail('')
    }
    if (line.includes('worktree list')) {
      if (f.listMode === 'throw') throw new Error('process timed out after 5000 ms')
      if (f.listMode === 'hang') return new Promise<never>(() => undefined)
      return ok(f.worktrees)
    }
    if (line.includes('diff --name-only')) return ok(f.diffs[(argv.at(-1) ?? '').split('...')[1] ?? ''] ?? '')
    if (line.includes('status --porcelain -z')) return ok(f.dirty[argv[argv.indexOf('-C') + 1] ?? ''] ?? '')
    return fail('unexpected')
  })
  return f
}

const rawPr = (p: Pr): string =>
  JSON.stringify({
    number: p.number,
    title: p.title,
    url: p.url,
    state: p.state,
    isDraft: p.isDraft,
    headRefOid: p.headOid,
    reviewDecision: p.reviewDecision,
    checks: p.checks.map(c => ({ n: c.name, w: c.workflow, s: c.bucket === 'pending' ? 'IN_PROGRESS' : 'COMPLETED', c: c.bucket === 'pass' ? 'SUCCESS' : c.bucket === 'fail' ? 'FAILURE' : '', a: c.startedAt, z: c.completedAt, l: c.link })),
    notes: [],
  })

const pr = (buckets: ('pass' | 'fail' | 'pending')[]): Pr => ({
  number: 41,
  title: 't',
  url: 'u',
  state: 'OPEN',
  isDraft: false,
  headOid: OID,
  reviewDecision: '',
  checks: buckets.map((bucket, i) => ({ name: `c${i}`, workflow: 'ci', bucket, startedAt: '', completedAt: '', link: '' })),
  notes: [],
})

const edit = (file: string) => ({ tool: 'Edit', file_path: file, old_string: 'a', new_string: 'b' }) as const
const radarCmd = { command: 'radar', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
const OFF = { provider: 'off' } as const
const worktreeReads = (f: Fake): number => f.argvs.filter(a => a.includes('worktree')).length

describe('parsing', () => {
  test('worktree list --porcelain reads as path and branch; detached has none', solo('radar'), () => {
    const t = parseWorktrees(`${WORKTREES}\nworktree C:/git/gone\nHEAD 00\nbranch refs/heads/old\nprunable gitdir file points to non-existent location\n`)
    expect(t.map(x => [x.path, x.branch, x.prunable])).toEqual([
      ['C:/git/demo', 'feat/x', false],
      ['C:/git/demo-y', 'feat/y', false],
      ['C:/git/demo-z', null, false],
      ['C:/git/gone', 'old', true],
    ])
  })

  test('status -z names: both sides of a rename', solo('radar'), () => {
    expect(parseDirtyZ(' M src/a.ts\0R  src/new.ts\0src/old.ts\0?? notes.md\0')).toEqual(['src/a.ts', 'src/new.ts', 'src/old.ts', 'notes.md'])
    expect(parseDirtyZ('')).toEqual([])
  })

  test("radar's pub: PR, checks running, failed and passed; runs without a PR", solo('radar'), () => {
    const r = (p: Pr | null, runs: Remote['runs'] = []): Remote => ({ branch: 'feat/x', oid: OID, pr: p, runs })
    expect(pubOf(null, T0)).toEqual({ at: T0 })
    expect(pubOf(r(pr(['pass', 'pending', 'fail'])), T0)).toEqual({ pr: 41, checks: 'running', failed: 1, at: T0 })
    expect(pubOf(r(pr(['pass', 'fail'])), T0)).toEqual({ pr: 41, checks: 'failed', failed: 1, at: T0 })
    expect(pubOf(r(pr(['pass'])), T0)).toEqual({ pr: 41, checks: 'passed', failed: 0, at: T0 })
    expect(pubOf(r(pr([])), T0)).toEqual({ pr: 41, at: T0 })
    const run = { id: 1, name: 'ci', status: 'completed', conclusion: 'failure', headSha: OID, url: '', createdAt: '' }
    expect(pubOf(r(null, [run]), T0)).toEqual({ checks: 'failed', failed: 1, at: T0 })
  })
})

describe('overlap in a session', () => {
  test('the first Edit on a file another worktree changed gets one line, once per file', solo('radar', OFF), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    const f = world(on)
    await $.session.start(START)
    await clock.advance(5_000)
    // The first reads are radar's own; the worktrees wait a minute.
    expect(worktreeReads(f)).toBe(0)
    await clock.advance(70_000)
    expect(worktreeReads(f)).toBe(1)
    // Only the branch's worktree: detached and own are skipped.
    expect(f.argvs.filter(a => a.includes('diff')).map(a => a.at(-1))).toEqual(['origin/HEAD...HEAD', 'origin/HEAD...feat/y'])

    const first = await $.tool.call(edit('C:\\git\\demo\\src\\shared.ts'))
    expect(first.context?.length).toBe(1)
    expect(first.context?.[0]).toContain('src/shared.ts')
    expect(first.context?.[0]).toContain('feat/y')
    expect(first.context?.[0]).toContain('C:/git/demo-y')
    expect((await $.tool.call(edit('C:/git/demo/src/shared.ts'))).context).toBeUndefined()
    // Uncommitted names count, a rename's both sides too; a file nobody else touched gets nothing.
    expect((await $.tool.call({ tool: 'Write', file_path: 'C:/git/demo/src/dirty.ts', content: 'x' })).context?.[0]).toContain('feat/y')
    expect((await $.tool.call(edit('C:/git/demo/src/was.ts'))).context?.[0]).toContain('feat/y')
    expect((await $.tool.call(edit('C:/git/demo/src/x.ts'))).context).toBeUndefined()
    expect((await $.tool.call(edit('C:/elsewhere/src/shared.ts'))).context).toBeUndefined()

    const report = (await $.command.run(radarCmd)).text
    expect(report).toContain('Overlap: 1 file changed here is also changed in another worktree')
  })

  test('the worktrees are read at most every 10 minutes', solo('radar', OFF), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    const f = world(on)
    await $.session.start(START)
    await clock.advance(5 * 60_000)
    expect(worktreeReads(f)).toBe(1)
    await clock.advance(6 * 60_000)
    expect(worktreeReads(f)).toBe(2)
  })

  test('a /clear is a new session: it is told again', solo('radar', OFF), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    world(on)
    await $.session.start(START)
    await clock.advance(75_000)
    expect((await $.tool.call(edit('C:/git/demo/src/shared.ts'))).context?.length).toBe(1)
    await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
    expect((await $.tool.call(edit('C:/git/demo/src/shared.ts'))).context?.length).toBe(1)
  })

  test('the base option is used; with no base found, overlap stays quiet', solo('radar', { ...OFF, overlapBase: 'develop' }), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    const f = world(on)
    f.bases = ['origin/HEAD', 'main']
    await $.session.start(START)
    await clock.advance(75_000)
    expect(f.argvs.filter(a => a.includes('--verify')).map(a => a.at(-1))).toEqual(['develop^{commit}'])
    expect(f.argvs.some(a => a.includes('diff'))).toBe(false)
    expect((await $.tool.call(edit('C:/git/demo/src/shared.ts'))).context).toBeUndefined()
    expect((await $.command.run(radarCmd)).text).toContain('Overlap: no base branch (develop)')
  })

  test('falls back origin/HEAD, main, master', solo('radar', OFF), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    const f = world(on)
    f.bases = ['master']
    await $.session.start(START)
    await clock.advance(75_000)
    expect(f.argvs.filter(a => a.includes('--verify')).map(a => a.at(-1))).toEqual(['origin/HEAD^{commit}', 'main^{commit}', 'master^{commit}'])
    expect(f.argvs.filter(a => a.includes('diff')).map(a => a.at(-1))).toContain('master...feat/y')
  })

  test('at most 12 other worktrees', solo('radar', OFF), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    const f = world(on)
    f.worktrees = [tree('C:/git/demo', 'feat/x'), ...Array.from({ length: 15 }, (_, i) => tree(`C:/git/w${i}`, `b${i}`))].join('\n')
    await $.session.start(START)
    await clock.advance(75_000)
    expect(f.argvs.filter(a => a.includes('diff')).length).toBe(13)
  })

  test('a failing or hanging git never delays or fails an Edit', solo('radar', OFF), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    const f = world(on)
    f.listMode = 'hang'
    await $.session.start(START)
    await clock.advance(75_000)
    const r = await $.tool.call(edit('C:/git/demo/src/shared.ts'))
    expect(r.context).toBeUndefined()
    expect((r.result as { stdout: string }).stdout).toBe('engine')
  })

  test('a git call that throws leaves overlap quiet', solo('radar', OFF), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    const f = world(on)
    f.listMode = 'throw'
    await $.session.start(START)
    await clock.advance(75_000)
    expect((await $.tool.call(edit('C:/git/demo/src/shared.ts'))).context).toBeUndefined()
    expect((await $.command.run(radarCmd)).text).toContain('Overlap: other worktrees not read yet')
  })

  test('overlap off reads no worktree and says nothing', solo('radar', { ...OFF, overlap: false }), async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    const f = world(on)
    await $.session.start(START)
    await clock.advance(11 * 60_000)
    expect(worktreeReads(f)).toBe(0)
    expect((await $.tool.call(edit('C:/git/demo/src/shared.ts'))).context).toBeUndefined()
    expect((await $.command.run(radarCmd)).text).not.toContain('Overlap')
  })
})

test("radar's pub goes out only when its view changes", solo('radar'), () => {
  const r = (p: Pr | null): Remote => ({ branch: 'feat/x', oid: OID, pr: p, runs: [] })
  resetPub()
  publishRemote(r(pr(['pending'])), T0)
  expect(published().radar).toEqual({ pr: 41, checks: 'running', failed: 0, at: T0 })
  publishRemote(r(pr(['pending'])), T0 + 5_000)
  expect((published().radar as { at: number }).at).toBe(T0)
  publishRemote(r(pr(['fail'])), T0 + 10_000)
  expect(published().radar).toEqual({ pr: 41, checks: 'failed', failed: 1, at: T0 + 10_000 })
})

test("with sessions on, radar's PR and CI state reaches the presence file", also(solo('radar'), 'sessions'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const f = world(on, { USERPROFILE: 'C:/Users/dev' })
  f.pr = pr(['pending'])
  const files = new Map<string, string>()
  const key = (p: string): string => p.split('\\').join('/')
  on('session.id', () => ({ value: 'sess-j' }))
  on('session.cwd', () => ({ value: 'C:/git/demo' }))
  on('session.repo', () => ({ value: { root: 'C:/git/demo', remote: null, internal: false, name: null } }))
  on('session.measure', () => ({ changed: [] }))
  on('command.list', () => ({ value: [] as never }))
  on('fs.read', (_, e) => {
    const text = files.get(key(e.path))
    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(key(e.path), e.text)
    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  await $.session.start(START)
  await clock.advance(20_000)
  const own = [...files.entries()].find(([p]) => p.endsWith('/sess-j.json'))?.[1] ?? '{}'
  expect((JSON.parse(own) as { pub?: Record<string, unknown> }).pub?.radar).toMatchObject({ pr: 41, checks: 'running', failed: 0 })
})

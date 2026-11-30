import { describe, expect, mock, test } from 'claude-code/testing'
import type { On, UiNotifyResult } from 'claude-code'

import {
  bucketOf,
  eventsBetween,
  matchAsk,
  movesCwd,
  parseGit,
  parsePr,
  remoteKey,
  remoteText,
  renderChecks,
  renderShort,
  statusText,
} from '../../hooks/features/radar/watch'
import type { Check, Pr, Remote } from '../../hooks/features/radar/watch'
import { DEMO_NOTIFY_TEXT, demoStatusText, parseDemo } from '../../hooks/features/radar/demo'
import { solo } from '../solo'

/** tare's own welcome toast (shared/welcome.ts), in place of radar's old `on: ...` welcome. */
const isWelcome = (t: string): boolean => t.startsWith('on at ') || t.startsWith('now on: ')

const OID = 'c81aad28f3305006a57d9e0f71e702e6a37b662f'
const GIT_OUT = [
  `# branch.oid ${OID}`,
  '# branch.head feat/x',
  '# branch.upstream origin/feat/x',
  '# branch.ab +2 -1',
  '1 .M N... 100644 100644 100644 aaa aaa src/a.ts',
  '1 A. N... 000000 100644 100644 000 bbb src/b.ts',
  '2 R. N... 100644 100644 100644 ccc ccc R100 src/new.ts\tsrc/old.ts',
  '? notes.md',
  '',
].join('\n')

const T0 = Date.parse('2026-10-23T12:00:00Z')
const iso = (ms: number): string => new Date(ms).toISOString()

const check = (name: string, bucket: Check['bucket'], over: Partial<Check> = {}): Check => ({
  name,
  workflow: 'ci',
  bucket,
  startedAt: iso(T0),
  completedAt: bucket === 'pending' ? '' : iso(T0 + 90_000),
  link: `https://github.com/o/r/actions/runs/1/job/${name}`,
  ...over,
})

const pr = (over: Partial<Pr> = {}): Pr => ({
  number: 41,
  title: 'Parser',
  url: 'https://github.com/o/r/pull/41',
  state: 'OPEN',
  isDraft: false,
  headOid: OID,
  reviewDecision: '',
  checks: [],
  notes: [],
  ...over,
})

const remote = (p: Pr | null, runs: Remote['runs'] = []): Remote => ({ branch: 'feat/x', oid: OID, pr: p, runs })

describe('watch', () => {
  test('porcelain v2 reads as branch, ahead/behind and counts; short form from it', solo('radar'), () => {
    const g = parseGit(GIT_OUT)
    expect(g).toMatchObject({ branch: 'feat/x', upstream: 'origin/feat/x', ahead: 2, behind: 1, staged: 2, unstaged: 1, untracked: 1 })
    expect(renderShort(g, true)).toBe(
      '## feat/x...origin/feat/x [ahead 2, behind 1]\n M src/a.ts\nA  src/b.ts\nR  src/old.ts -> src/new.ts\n?? notes.md\n',
    )
    expect(renderShort(parseGit(`# branch.oid ${OID}\n# branch.head main\n`), false)).toBe('')
    expect(statusText(g, null, T0)).toBe('feat/x +2 -1 · 4 dirty')
  })

  test('only a plain git status or gh pr checks matches', solo('radar'), () => {
    expect(matchAsk('git status')).toEqual({ kind: 'git', format: 'long', branch: true })
    expect(matchAsk('git status -sb')).toEqual({ kind: 'git', format: 'short', branch: true })
    expect(matchAsk('git --no-pager status --porcelain=v2 --branch')).toEqual({ kind: 'git', format: 'v2', branch: true })
    expect(matchAsk('git status --long')).toBeNull()
    expect(matchAsk('git status | head')).toBeNull()
    expect(matchAsk('git status src/')).toBeNull()
    expect(matchAsk('gh pr checks')).toEqual({ kind: 'checks', pr: null })
    expect(matchAsk('gh pr checks 41')).toEqual({ kind: 'checks', pr: 41 })
    expect(matchAsk('gh pr checks --watch')).toBeNull()
    expect(movesCwd('cd sub && git status')).toBe(true)
    expect(movesCwd('Set-Location ..; ls')).toBe(true)
    expect(movesCwd('git status')).toBe(false)
  })

  test('check states read as gh pr checks words; gh pr view JSON parses', solo('radar'), () => {
    expect(bucketOf('COMPLETED', 'SUCCESS')).toBe('pass')
    expect(bucketOf('IN_PROGRESS', '')).toBe('pending')
    expect(bucketOf('', 'FAILURE')).toBe('fail')
    expect(bucketOf('', 'PENDING')).toBe('pending')
    expect(bucketOf('COMPLETED', 'SKIPPED')).toBe('skipping')
    const p = parsePr(
      JSON.stringify({
        number: 41,
        title: 't',
        url: 'u',
        state: 'OPEN',
        isDraft: false,
        headRefOid: OID,
        reviewDecision: 'APPROVED',
        checks: [{ n: 'test', w: 'ci', s: 'COMPLETED', c: 'SUCCESS', a: iso(T0), z: iso(T0 + 66_000), l: 'L' }],
        notes: [{ a: 'alice', t: iso(T0), k: 'comment' }, { a: 'bob', t: '', k: 'PENDING' }],
      }),
    )
    expect(p.checks[0]?.bucket).toBe('pass')
    expect(p.notes).toHaveLength(1)
    expect(renderChecks(p, T0)).toBe('test\tpass\t1m6s\tL\t\n')
  })

  test('the status entry shows checks done, time running and failures', solo('radar'), () => {
    const running = remote(pr({ checks: [check('build', 'pass'), check('test', 'pending'), check('lint', 'fail')] }))
    expect(remoteText(running, T0 + 3 * 60_000)).toBe('PR #41 checks 2/3 3m · 1 failed')
    expect(remoteText(remote(pr({ state: 'MERGED' })), T0)).toBe('PR #41 merged')
    expect(remoteText(remote(null, [{ id: 1, name: 'ci', status: 'in_progress', conclusion: '', headSha: OID, url: '', createdAt: iso(T0) }]), T0 + 60_000)).toBe(
      'CI running 1m',
    )
    expect(remoteText(remote(null), T0)).toBe('')
  })

  test('finished: checks that ran out, new notes from others, a merge, runs without a PR', solo('radar'), () => {
    const before = remote(pr({ checks: [check('build', 'pass'), check('test', 'pending')], notes: [{ author: 'alice', at: iso(T0), kind: 'comment' }] }))
    const after = remote(
      pr({
        checks: [check('build', 'pass'), check('test', 'fail')],
        notes: [
          { author: 'alice', at: iso(T0), kind: 'comment' },
          { author: 'me', at: iso(T0 + 1), kind: 'comment' },
          { author: 'bob', at: iso(T0 + 2), kind: 'CHANGES_REQUESTED' },
        ],
      }),
    )
    const found = eventsBetween(before, after, 'me')
    expect(found.map(f => f.kind)).toEqual(['checks', 'notes'])
    expect(found[0]?.text).toContain('finished: 1 failed (test), 1 passed. First failure: https://github.com/o/r/actions/runs/1/job/test')
    expect(found[1]?.text).toContain('bob requested changes')
    expect(found[1]?.text).not.toContain('me ')
    expect(eventsBetween(null, after, 'me')).toEqual([])
    expect(eventsBetween(remote(pr()), remote(pr({ state: 'MERGED' })), 'me')[0]?.text).toBe('PR #41 was merged.')
    const run = { id: 1, name: 'ci', status: 'in_progress', conclusion: '', headSha: OID, url: 'U', createdAt: iso(T0) }
    const done = eventsBetween(remote(null, [run]), remote(null, [{ ...run, status: 'completed', conclusion: 'failure' }]), 'me')
    expect(done[0]?.text).toBe('CI on feat/x (c81aad2) finished: ci failed. U.')
    // A new head is a new baseline: nothing finished that radar saw start.
    expect(eventsBetween(before, remote(pr({ headOid: 'other', checks: [check('test', 'pass')] })), 'me').map(f => f.kind)).toEqual([])
  })

  test('the remote key moves on news, not on the clock', solo('radar'), () => {
    const a = remote(pr({ checks: [check('test', 'pending')] }))
    expect(remoteKey(a)).toBe(remoteKey(remote(pr({ checks: [check('test', 'pending', { startedAt: iso(T0 + 5) })] }))))
    expect(remoteKey(a)).not.toBe(remoteKey(remote(pr({ checks: [check('test', 'pass')] }))))
  })
})

// ---- the mod in a session ----

type World = {
  argvs: string[][]
  statuses: (string | undefined)[]
  submits: string[]
  notifies: string[]
  toasts: string[]
  engineCalls: string[]
  /** What `gh pr view` answers next; null: no PR for the branch. */
  setPr: (p: Pr | null) => void
  /** What `git status` prints next. */
  setGit: (out: string) => void
}

const START = { cwd: 'C:\\git\\demo', surface: 'terminal', isInteractive: true } as const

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
    notes: p.notes.map(n => ({ a: n.author, t: n.at, k: n.kind })),
  })

const world = (
  on: On,
  opts: { gh: 'on' | 'missing' | 'signed-out'; notify?: UiNotifyResult } = { gh: 'on' },
): World => {
  const w: World = { argvs: [], statuses: [], submits: [], notifies: [], toasts: [], engineCalls: [], setPr: () => undefined, setGit: () => undefined }
  let current: Pr | null = null
  let gitOut = GIT_OUT
  w.setPr = p => {
    current = p
  }
  w.setGit = out => {
    gitOut = out
  }
  mock.store(on)
  mock.env(on, {})
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.turns', () => ({ value: 1 }))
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
  on('ui.notify', (_, e) => {
    w.notifies.push(e.text)
    return { value: opts.notify ?? { isSent: true, channel: 'terminal_bell' } }
  })
  on('prompt.submit', (_, e) => {
    if (e.origin.kind === 'plugin') w.submits.push(e.text)
    return { text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', (_, e) => {
    w.engineCalls.push(e.tool === 'Bash' ? e.command : e.tool)
    return { result: { stdout: 'engine', stderr: '', interrupted: false } }
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    w.argvs.push(argv)
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const fail = (stderr: string) => ({ value: { exitCode: 1, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    if (argv[0] === 'git') return ok(gitOut)
    if (opts.gh === 'missing') throw new Error('spawn gh ENOENT')
    if (argv[1] === 'api') return opts.gh === 'signed-out' ? fail('To get started with GitHub CLI, please run:  gh auth login') : ok('me\n')
    if (argv[1] === 'pr') return current === null ? fail('no pull requests found for branch "feat/x"') : ok(rawPr(current))
    if (argv[1] === 'run') return ok('[]')
    return fail('unexpected')
  })
  return w
}

const PROMPT = { text: 'hi', wait: false, origin: { kind: 'composer' } } as const

test('watches git and the PR at no tokens; the first prompt gets the note and the repo line', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('build', 'pass'), check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  expect(w.argvs.map(a => a.slice(0, 3).join(' '))).toEqual(['git --no-optional-locks status', 'gh api user', 'gh pr view'])
  expect(w.statuses.at(-1)).toBe('feat/x +2 -1 · 4 dirty · PR #41 checks 1/2 0m')

  const sent = await $.prompt.submit(PROMPT)
  const context = sent.context ?? []
  expect(context[0]).toContain('radar (a plugin) watches this repo')
  expect(context[0]).toContain("PR #41's checks")
  expect(context.at(-1)).toBe('radar, repo now: feat/x +2 -1 · 4 dirty · PR #41 checks 1/2 0m (the PR or CI changed).')
  // Nothing changed since: the next prompt goes bare.
  expect((await $.prompt.submit(PROMPT)).context).toBeUndefined()
})

test('CI finishing while idle wakes the session once, and notifies when the user is away', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await $.prompt.submit(PROMPT)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })

  // Six idle minutes: the user is away when the checks finish.
  await clock.advance(6 * 60_000)
  expect(w.submits).toEqual([])
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(2 * 60_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('radar: CI on PR #41 (feat/x at c81aad2) finished: 1 passed.')
  expect(w.notifies[0]).toContain('CI on PR #41')
  await clock.advance(10 * 60_000)
  expect(w.submits).toHaveLength(1)
})

test('news during a turn rides on the next tool result, not a wake-up', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await $.prompt.submit(PROMPT)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  w.setPr(pr({ checks: [check('test', 'fail')] }))
  await clock.advance(65_000)
  const r = await $.tool.call({ tool: 'Bash', command: 'sleep 60' })
  expect(r.context?.join(' ')).toContain('finished: 1 failed (test)')
  expect(w.submits).toEqual([])
})

test("the model's own git status and gh pr checks are answered in place", solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)

  const st = await $.tool.call({ tool: 'Bash', command: 'git status -sb' })
  expect((st.result as { stdout: string }).stdout).toStartWith('## feat/x...origin/feat/x [ahead 2, behind 1]\n M src/a.ts')
  expect(st.context?.[0]).toContain('the command did not run')
  // The one-time note was due (gh found a PR): it rides on the first answer.
  expect(st.context?.[1]).toContain('radar (a plugin) watches this repo')
  const checks = await $.tool.call({ tool: 'Bash', command: 'gh pr checks' })
  expect((checks.result as { stdout: string }).stdout).toStartWith('test\tpending\t')
  expect(checks.context?.[0]).toContain('end your turn rather than poll again')
  expect(w.engineCalls).toEqual([])

  await $.tool.call({ tool: 'Bash', command: 'git status | head -3' })
  await $.tool.call({ tool: 'Bash', command: 'cd ../other' })
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(w.engineCalls).toEqual(['git status | head -3', 'cd ../other', 'git status'])
})

test('without gh, or signed out, radar watches git only', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'signed-out' })
  await $.session.start(START)
  await clock.advance(10 * 60_000)
  expect(w.argvs.filter(a => a[0] === 'gh').map(a => a[1])).toEqual(['api'])
  expect(w.statuses.at(-1)).toBe('feat/x +2 -1 · 4 dirty')
  expect((await $.command.run({ command: 'radar', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })).text).toContain(
    'gh off (gh not signed in): git only',
  )
})

test('gh missing does not break the watch', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'missing' })
  await $.session.start(START)
  await clock.advance(3 * 60_000)
  expect(w.statuses.at(-1)).toBe('feat/x +2 -1 · 4 dirty')
  expect(w.argvs.filter(a => a[0] === 'git').length).toBeGreaterThan(1)
})

test('a work tree changed between turns (someone else, a checkout) is told beside the next prompt', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'signed-out' })
  await $.session.start(START)
  await clock.advance(5_000)
  expect((await $.prompt.submit(PROMPT)).context).toBeUndefined()
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(1_000)
  w.setGit(GIT_OUT.replace('# branch.head feat/x', '# branch.head main'))
  await clock.advance(20_000)
  expect((await $.prompt.submit(PROMPT)).context).toEqual([
    'radar, repo now: main +2 -1 · 4 dirty (the work tree changed since your last turn).',
  ])
})

const radarCmd = (args: string) =>
  ({ command: 'radar', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

describe('demo words', () => {
  test('ids, off, nothing and strangers; anything else is the report', solo('radar'), () => {
    expect(parseDemo('')).toBeNull()
    expect(parseDemo('status')).toBeNull()
    expect(parseDemo('demo')).toEqual({ kind: 'list' })
    expect(parseDemo(' Demo  Notify ')).toEqual({ kind: 'id', id: 'notify' })
    expect(parseDemo('demo status')).toEqual({ kind: 'id', id: 'status' })
    expect(parseDemo('demo off')).toEqual({ kind: 'off' })
    expect(parseDemo('demo nope')).toEqual({ kind: 'unknown', text: 'nope' })
    expect(demoStatusText(T0)).toBe('feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 3m · 1 failed (demo)')
  })
})

test('demo notify goes through the real notify path and reports its result', solo('radar'), async ($, on) => {
  mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'signed-out' })
  await $.session.start(START)
  const before = w.statuses.length
  const ran = await $.command.run(radarCmd('demo notify'))
  expect(ran.text).toBe('notify: sent via terminal_bell')
  expect(w.notifies).toEqual([DEMO_NOTIFY_TEXT])
  expect(w.toasts.filter(t => !isWelcome(t))).toEqual([])
  expect(DEMO_NOTIFY_TEXT).toContain('(demo)')
  // Nothing was queued or told: no wake-up, no change to what the model hears.
  expect(w.submits).toEqual([])
  expect(w.statuses.length).toBe(before)
})

test('demo notify with no surface (the desktop) falls back to a toast with the same news', solo('radar'), async ($, on) => {
  mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'signed-out', notify: { isSent: false, reason: 'no-surface' } })
  await $.session.start(START)
  const ran = await $.command.run(radarCmd('demo notify'))
  expect(ran.text).toBe('notify: not sent (no-surface)')
  expect(w.toasts.filter(t => !isWelcome(t))).toEqual([DEMO_NOTIFY_TEXT])
})

test('the real away notification also falls back to a toast when none is sent', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'on', notify: { isSent: false, reason: 'no-surface' } })
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await $.prompt.submit(PROMPT)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(6 * 60_000)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(2 * 60_000)
  expect(w.toasts.some(t => t.includes('CI on PR #41'))).toBe(true)
})

test('demo status shows a sample entry for two minutes or until demo off, then the real one', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('build', 'pass'), check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  const real = w.statuses.at(-1)
  expect(real).toBe('feat/x +2 -1 · 4 dirty · PR #41 checks 1/2 0m')

  const submitsBefore = w.submits.length
  const argvsBefore = w.argvs.length
  const ran = await $.command.run(radarCmd('demo status'))
  expect(ran.text).toBe('status (demo): sample status entry for 2 minutes; /radar demo off clears it.')
  expect(w.statuses.at(-1)).toBe('feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 3m · 1 failed (demo)')
  // A poll in between keeps the demo on.
  await clock.advance(60_000)
  expect(w.statuses.at(-1)).toContain('(demo)')
  // Self-clears.
  await clock.advance(61_000)
  expect(w.statuses.at(-1)).not.toContain('(demo)')
  expect(w.statuses.at(-1)).toContain('feat/x +2 -1 · 4 dirty · PR #41')

  // And off, early.
  await $.command.run(radarCmd('demo status'))
  expect(w.statuses.at(-1)).toContain('(demo)')
  expect((await $.command.run(radarCmd('demo off'))).text).toBe('demo off.')
  expect(w.statuses.at(-1)).not.toContain('(demo)')
  // The demo itself started no turn.
  expect(w.submits.length).toBe(submitsBefore)
  expect(w.argvs.length).toBeGreaterThanOrEqual(argvsBefore)
  expect((await $.command.run(radarCmd('demo'))).text).toBe('demo ids: /radar demo notify | status | off')
  expect((await $.command.run(radarCmd('demo zzz'))).text).toBe('"zzz" is not a demo id. /radar demo notify | status | off')
})

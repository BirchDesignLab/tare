import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, UiNotifyResult } from 'claude-code'

import {
  NO_STAKE,
  bucketOf,
  endStake,
  eventsBetween,
  gainStake,
  matchAsk,
  movesCwd,
  parseBranchPr,
  parseGit,
  parsePr,
  prHeadBranch,
  pushTarget,
  remoteKey,
  remoteText,
  renderChecks,
  renderShort,
  stakeLive,
  stakeMatches,
  statusParts,
  statusText,
} from '../../hooks/features/radar/watch'
import type { Check, Pr, Remote } from '../../hooks/features/radar/watch'
import { DEMO_NOTIFY_TEXT, demoStatusText, parseDemo } from '../../hooks/features/radar/demo'
import { also, solo } from '../solo'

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

const OTHER_OID = '5e1d0c7a9b3f2e4d6c8a0b1c2d3e4f5a6b7c8d9e'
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

  test('the status is two parts: the state (dirty, conflicts, CI) leads the branch', solo('radar'), () => {
    const g = parseGit(GIT_OUT)
    expect(statusParts(g, null, T0)).toEqual({ branch: 'feat/x +2 -1', state: '4 dirty' })
    expect(statusParts({ ...g, conflicts: 1 }, null, T0)?.state).toBe('4 dirty · 1 conflicted')
    expect(statusParts(parseGit(`# branch.oid ${OID}\n# branch.head main\n`), null, T0)).toEqual({ branch: 'main', state: 'clean' })
    expect(statusParts(null, null, T0)).toBeUndefined()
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

  test('events carry branch, head and PR; a stake matches on any, never a merge, and only until it lapses', solo('radar'), () => {
    const before = remote(pr({ checks: [check('test', 'pending')] }))
    const [ci] = eventsBetween(before, remote(pr({ checks: [check('test', 'pass')] })), 'me')
    expect(ci).toMatchObject({ kind: 'checks', branch: 'feat/x', oid: OID, pr: 41 })
    const [merged] = eventsBetween(remote(pr()), remote(pr({ state: 'MERGED' })), 'me')
    const on = (s: Partial<typeof NO_STAKE>) => ({ ...NO_STAKE, until: T0 + 1, ...s })
    expect(stakeMatches(ci!, on({ branch: 'feat/x' }), T0)).toBe(true)
    expect(stakeMatches(ci!, on({ prs: [41] }), T0)).toBe(true)
    expect(stakeMatches(ci!, on({ oids: [OID] }), T0)).toBe(true)
    expect(stakeMatches(ci!, on({ branch: 'other' }), T0)).toBe(false)
    expect(stakeMatches(ci!, on({ branch: 'feat/x' }), T0 + 1)).toBe(false)
    expect(stakeMatches(merged!, on({ branch: 'feat/x', prs: [41] }), T0)).toBe(false)
    // Gained on a lapsed stake: starts over. Ended by a merge on its branch: none left.
    const s = gainStake(on({ branch: 'old', prs: [7] }), { branch: 'feat/x', pr: 41 }, T0 + 10, 'opened PR #41', T0 + 5)
    expect(s).toEqual({ lanes: [{ branch: 'feat/x', pr: 41 }], branch: 'feat/x', prs: [41], oids: [], until: T0 + 10, why: 'opened PR #41' })
    expect(stakeLive(s, T0 + 9)).toBe(true)
    expect(endStake(s, 41, 'feat/x')).toEqual(NO_STAKE)
    expect(endStake(s, 99, 'elsewhere')).toBe(s)
  })

  test('ending a lane keeps only the other lane’s commits across a reload', solo('radar'), () => {
    const a = gainStake(NO_STAKE, { branch: 'a', pr: 1, oid: OID }, T0 + 1, 'a', T0)
    const b = gainStake(a, { branch: 'b', pr: 2, oid: OTHER_OID }, T0 + 1, 'b', T0)
    const saved = JSON.parse(JSON.stringify(b))
    const ci = { kind: 'runs', branch: 'elsewhere', pr: null, text: '', oid: OID } as const
    const rest = endStake(saved, 1, null)
    expect(stakeMatches({ ...ci, oid: OTHER_OID }, rest, T0)).toBe(true)
    expect(stakeMatches(ci, rest, T0)).toBe(false)
    expect(endStake(rest, null, 'b')).toEqual(NO_STAKE)

    const old = { branch: 'a', prs: [1], oids: [OID], until: T0 + 1, why: 'old' }
    expect(stakeMatches(ci, old, T0)).toBe(true)
    expect(endStake(old, 1, 'a')).toEqual(NO_STAKE)
  })

  test('a commit stake matches a short sha either way, at 7 characters or more', solo('radar'), () => {
    const [ci] = eventsBetween(remote(pr({ checks: [check('test', 'pending')] })), remote(pr({ checks: [check('test', 'pass')] })), 'me')
    const on = (oids: string[]) => ({ ...NO_STAKE, until: T0 + 1, oids })
    expect(stakeMatches(ci!, on([OID.slice(0, 7)]), T0)).toBe(true)
    expect(stakeMatches(ci!, on([OID.slice(0, 12).toUpperCase()]), T0)).toBe(true)
    expect(stakeMatches({ ...ci!, oid: OID.slice(0, 7) }, on([OID]), T0)).toBe(true)
    expect(stakeMatches(ci!, on([OID.slice(0, 6)]), T0)).toBe(false)
    expect(stakeMatches(ci!, on(['c81aad3']), T0)).toBe(false)
  })

  test('the remote key moves on news, not on the clock', solo('radar'), () => {
    const a = remote(pr({ checks: [check('test', 'pending')] }))
    expect(remoteKey(a)).toBe(remoteKey(remote(pr({ checks: [check('test', 'pending', { startedAt: iso(T0 + 5) })] }))))
    expect(remoteKey(a)).not.toBe(remoteKey(remote(pr({ checks: [check('test', 'pass')] }))))
  })
})

// ---- radar in a session ----

type World = {
  argvs: string[][]
  refs?: string
  urls: Map<string, string>
  failRuns: boolean
  failList: string
  pause?: Promise<void>
  head?: string
  /** The accounts GitHub says are bots (GraphQL `__typename: Bot`); `gh pr view` gives their logins bare. */
  bots: string[]
  statuses: (string | undefined)[]
  submits: string[]
  notifies: string[]
  toasts: string[]
  engineCalls: string[]
  /** When set, answers an engine tool call in place of the stub's `engine` result (whole record, as core hands it back). */
  core?: (e: { tool: string; command?: string }) => unknown
  /** What `gh pr view` answers next; null: no PR for the branch. */
  setPr: (p: Pr | null) => void
  /** What `git status` prints next. */
  setGit: (out: string) => void
  /** What `gh run list` answers next. */
  setRuns: (runs: Remote['runs']) => void
  /** What `gh pr list --head <branch>` answers for a branch named in the call (one checked out elsewhere); null: no PR. */
  setPrFor: (branch: string, p: Pr | null) => void
  /** The `gitOperation` the next engine tool result carries (a push, a commit, a PR action). */
  setOp: (op: Record<string, unknown>) => void
  /** The context tokens `session.usage` reports; undefined: no handler (the call fails). */
  setTokens: (tokens: number) => void
  /** git runs from now on print what was set when they started but finish only once the returned release is called. */
  holdGit: () => () => void
  /** How gh answers from now on. */
  setGh: (mode: GhMode) => void
  /** Kills the gh call that hangs under `timeout`: its run rejects. */
  killGh: () => void
}

/** offline: `gh api user` cannot reach GitHub; timeout: gh hangs until killGh, then the run rejects. */
type GhMode = 'on' | 'missing' | 'signed-out' | 'offline' | 'timeout'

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
  opts: { gh: GhMode; notify?: UiNotifyResult; usage?: boolean; env?: Record<string, string> } = { gh: 'on' },
): World => {
  const w: World = {
    argvs: [],
    urls: new Map([['origin', 'https://github.com/o/r.git']]),
    failRuns: false,
    failList: '',
    bots: [],
    statuses: [],
    submits: [],
    notifies: [],
    toasts: [],
    engineCalls: [],
    setPr: () => undefined,
    setGit: () => undefined,
    setRuns: () => undefined,
    setPrFor: () => undefined,
    setOp: () => undefined,
    setTokens: () => undefined,
    holdGit: () => () => undefined,
    setGh: () => undefined,
    killGh: () => undefined,
  }
  let gh = opts.gh
  w.setGh = mode => {
    gh = mode
  }
  let gate: Promise<void> | null = null
  w.holdGit = () => {
    let release = (): void => undefined
    gate = new Promise(r => {
      release = () => {
        gate = null
        r()
      }
    })
    return () => release()
  }
  let current: Pr | null = null
  let gitOut = GIT_OUT
  let runs: Remote['runs'] = []
  let op: Record<string, unknown> | undefined
  let tokens = 0
  w.setPr = p => {
    current = p
  }
  w.setGit = out => {
    gitOut = out
  }
  w.setRuns = r => {
    runs = r
  }
  const prFor = new Map<string, Pr | null>()
  w.setPrFor = (b, p) => {
    prFor.set(b, p)
  }
  w.setOp = o => {
    op = o
  }
  w.setTokens = t => {
    tokens = t
  }
  if (opts.usage === true) on('session.usage', () => ({ value: { startedAt: 0, context: { tokens, window: 200_000 }, rateLimits: [] } }))
  mock.store(on)
  mock.env(on, opts.env ?? {})
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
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
    if (w.core !== undefined) return w.core(e as never) as never
    const gitOperation = op
    op = undefined
    return { result: { stdout: 'engine', stderr: '', interrupted: false, ...(gitOperation === undefined ? {} : { gitOperation }) } as never }
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    w.argvs.push(argv)
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const fail = (stderr: string) => ({ value: { exitCode: 1, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    if (argv[0] === 'git' && argv[1] === 'remote') {
      const name = argv.at(-1) ?? ''
      return ok((argv.includes('--push') ? w.urls.get(`push:${name}`) : undefined) ?? w.urls.get(name) ?? '')
    }
    if (argv.includes('for-each-ref')) return ok(w.refs ?? argv.filter(a => a.startsWith('refs/heads/')).map(a => `${a} ${OTHER_OID}  origin`).join('\n'))
    if (argv[0] === 'az') return fail('extension missing')
    if (argv[0] === 'git') {
      const out = gitOut
      return gate === null ? ok(out) : gate.then(() => ok(out))
    }
    if (gh === 'missing') throw new Error('spawn gh ENOENT')
    if (gh === 'timeout')
      return new Promise<never>((_, reject) => {
        w.killGh = () => reject(new Error('process timed out after 20000 ms'))
      })
    if (gh === 'offline') return fail('error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com')
    if (argv[1] === 'api' && argv[2] === 'graphql') return ok(JSON.stringify(w.bots))
    if (argv[1] === 'api') return gh === 'signed-out' ? fail('To get started with GitHub CLI, please run:  gh auth login') : ok('me\n')
    if (gh === 'signed-out') return fail('gh auth login')
    if (argv[1] === 'pr' && argv[2] === 'list') {
      const branch = argv[argv.indexOf('--head') + 1] ?? ''
      if (branch === w.failList) return fail('offline')
      const p = prFor.get(branch)
      const out = ok(JSON.stringify(p ? [{ ...JSON.parse(rawPr(p)), headRefName: branch, headRepositoryOwner: { login: 'o' } }] : []))
      return w.pause ? w.pause.then(() => out) : out
    }
    if (argv[1] === 'pr' && argv.includes('--')) return ok(JSON.stringify({ headRefName: w.head }))
    if (argv[1] === 'run' && w.failRuns && argv.includes('lane')) return fail('offline')
    if (argv[1] === 'pr') return current === null ? fail('no pull requests found for branch "feat/x"') : ok(rawPr(current))
    if (argv[1] === 'run') return ok(JSON.stringify(runs.map(r => ({ databaseId: r.id, name: r.name, status: r.status, conclusion: r.conclusion, headSha: r.headSha, url: r.url, createdAt: r.createdAt }))))
    return fail('unexpected')
  })
  return w
}

const PROMPT = { text: 'hi', wait: false, origin: { kind: 'composer' } } as const

const radarCmd = (args: string) =>
  ({ command: 'radar', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

/** A user's turn: the prompt, the turn, and in it the tool call carrying `op` (a push, a commit, a PR action) if given. */
const userTurn = async ($: Engine, w: World, id: string, op?: Record<string, unknown>): Promise<void> => {
  await $.prompt.submit(PROMPT)
  await $.turn.start({ text: 'hi', turnId: id })
  if (op !== undefined) {
    w.setOp(op)
    await $.tool.call({ tool: 'Bash', command: 'git push' })
  }
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: id, reason: 'answer' })
}

const PUSH = { push: { branch: 'feat/x' } }

test('watches git and the PR at no tokens; with a stake, the first prompt gets the note and the repo line', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('build', 'pass'), check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  expect(w.argvs.map(a => a.slice(0, 3).join(' '))).toEqual(['git --no-optional-locks status', 'git remote get-url', 'gh api user', 'gh pr view'])
  expect(w.statuses.at(-1)).toBe('4 dirty · PR #41 checks 1/2 0m · feat/x +2 -1')
  await $.command.run(radarCmd('watch'))

  const sent = await $.prompt.submit(PROMPT)
  const context = sent.context ?? []
  expect(context[0]).toContain('radar (a plugin) watches this repo')
  expect(context[0]).toContain("PR #41's checks")
  expect(context.at(-1)).toBe('radar, repo now: feat/x +2 -1 · 4 dirty · PR #41 checks 1/2 0m (the PR or CI changed).')
  // Nothing changed since: the next prompt goes bare.
  expect((await $.prompt.submit(PROMPT)).context).toBeUndefined()
})

test('a push stakes the branch: CI finishing while idle wakes the session once, and notifies when the user is away', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)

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

test('no stake: CI finishing while idle starts no turn and sends no notification; the next prompt carries it once', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1')
  await clock.advance(6 * 60_000)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(2 * 60_000)
  expect(w.submits).toEqual([])
  expect(w.notifies).toEqual([])
  expect(w.toasts.filter(t => t.includes('CI on'))).toEqual([])
  // The event line alone: no one-time note (no stake) and no second "repo now" line saying the same.
  expect((await $.prompt.submit(PROMPT)).context).toEqual(['radar: CI on PR #41 (feat/x at c81aad2) finished: 1 passed.'])
  expect((await $.prompt.submit(PROMPT)).context).toBeUndefined()
})

test('a stake on another branch does not wake; a commit stakes its sha, and CI on it wakes', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', { push: { branch: 'other' } })
  await clock.advance(60_000)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(2 * 60_000)
  expect(w.submits).toEqual([])

  await userTurn($, w, 't2', { commit: { sha: OID, kind: 'committed' } })
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await clock.advance(4 * 60_000)
  w.setPr(pr({ checks: [check('test', 'fail')] }))
  await clock.advance(2 * 60_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('finished: 1 failed (test)')
})

test('a stake on a branch checked out in another worktree is read by name: its CI wakes the session, and /radar names it', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  w.setPrFor('lane', pr({ number: 52, url: 'https://github.com/o/r/pull/52', headOid: OTHER_OID, checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  // pushed from the lane's worktree: this folder stays on feat/x
  await userTurn($, w, 't1', { push: { branch: 'lane' } })
  await clock.advance(60_000)
  expect(w.argvs.some(a => a.join(' ').startsWith('gh pr list --head lane --state all'))).toBe(true)
  expect(await $.command.run(radarCmd(''))).toMatchObject({ text: expect.stringContaining('Staked branch lane (not checked out here): PR #52') })
  w.setPrFor('lane', pr({ number: 52, url: 'https://github.com/o/r/pull/52', headOid: OTHER_OID, checks: [check('test', 'fail')] }))
  await clock.advance(2 * 60_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('CI on PR #52 (lane at 5e1d0c7) finished: 1 failed (test)')
  // Drop the lanes first. The folder's own stake needs no extra read.
  await $.command.run(radarCmd('watch off'))
  await userTurn($, w, 't2', PUSH)
  const before = w.argvs.length
  await clock.advance(3 * 60_000)
  expect(w.argvs.slice(before).some(a => a.join(' ').startsWith('gh pr list --head lane'))).toBe(false)
})

test('a PR merged ends the stake without a wake-up; runs then finishing on the default branch do not wake', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  expect((await $.command.run(radarCmd(''))).text).toContain('Stake: feat/x (pushed feat/x); lapses in 4h')
  w.setPr(pr({ state: 'MERGED', checks: [check('test', 'pass')] }))
  await clock.advance(4 * 60_000)
  expect(w.submits).toEqual([])
  expect((await $.command.run(radarCmd(''))).text).toContain('No stake')

  // The owner pulls the default branch: its runs finish, and nothing wakes.
  const MAIN = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
  const run = { id: 9, name: 'ci', status: 'in_progress', conclusion: '', headSha: MAIN, url: 'U', createdAt: iso(T0) }
  w.setPr(null)
  w.setRuns([run])
  w.setGit(GIT_OUT.replace(OID, MAIN).replace('# branch.head feat/x', '# branch.head main').replace('origin/feat/x', 'origin/main'))
  await clock.advance(3 * 60_000)
  w.setRuns([{ ...run, status: 'completed', conclusion: 'success' }])
  await clock.advance(2 * 60_000)
  expect(w.statuses.at(-1)).toContain('main')
  expect(w.statuses.at(-1)).toContain('CI passed')
  expect(w.submits).toEqual([])
  // The merge still reaches the model, beside the next prompt.
  const told = (await $.prompt.submit(PROMPT)).context?.join(' ')
  expect(told).toContain('PR #41 was merged.')
  // CI on the default branch for a push this session did not make is not worth the model's context; the footer shows it.
  expect(told).not.toContain('CI on main')
  expect(told).not.toContain('the PR or CI changed')
})

test('CI on the default branch for a commit this session pushed still reaches the model', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  const MAIN = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
  const run = { id: 9, name: 'ci', status: 'in_progress', conclusion: '', headSha: MAIN, url: 'U', createdAt: iso(T0) }
  w.setRuns([run])
  w.setGit(GIT_OUT.replace(OID, MAIN).replace('# branch.head feat/x', '# branch.head main').replace('origin/feat/x', 'origin/main'))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', { commit: { sha: MAIN, kind: 'committed', branch: 'main' } })
  await clock.advance(3 * 60_000)
  w.setRuns([{ ...run, status: 'completed', conclusion: 'success' }])
  await clock.advance(2 * 60_000)
  // The pusher is woken with the news, as for any staked branch.
  expect(w.submits.join(' ')).toContain('CI on main')
})

test('a commit made before pushing another lane survives a merge here', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr())
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  await userTurn($, w, 't2', { commit: { sha: OTHER_OID, kind: 'committed', branch: 'lane' } })
  expect((await $.command.run(radarCmd(''))).text).toContain('Stake: feat/x, 1 commit')
  await userTurn($, w, 't3', { push: { branch: 'lane' } })
  await userTurn($, w, 't4', { pr: { number: 41, action: 'merged' } })
  expect((await $.command.run(radarCmd(''))).text).toContain('Stake: lane, 1 commit')
})

test('a PR this session merged: the stake ends and its "was merged" news is dropped', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  await userTurn($, w, 't2', { pr: { number: 41, action: 'merged' } })
  expect((await $.command.run(radarCmd(''))).text).toContain('No stake')
  w.setPr(pr({ state: 'MERGED', checks: [check('test', 'pass')] }))
  await clock.advance(4 * 60_000)
  expect(w.statuses.at(-1)).toContain('PR #41 merged')
  expect((await $.prompt.submit(PROMPT)).context?.join(' ') ?? '').not.toContain('was merged')
})

test('a stake lapses after stakeHours: CI finishing then starts no turn', solo('radar', { stakeHours: 0.25 }), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  await clock.advance(16 * 60_000)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(2 * 60_000)
  expect(w.submits).toEqual([])
  expect(w.notifies).toEqual([])
  expect((await $.command.run(radarCmd(''))).text).toContain('No stake')
})

test('no wake-up past wakeIdleMinutes since the user, and a wake-up turn does not count as the user', solo('radar', { wakeIdleMinutes: 5 }), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(80_000)
  expect(w.submits).toHaveLength(1)
  // The wake-up turn runs three minutes; its end is not the user's activity.
  await $.turn.start({ text: '', turnId: 'w1' })
  await clock.advance(3 * 60_000)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 'w1', reason: 'answer' })
  // A review lands at minute 7 since the user: past the ceiling, so it waits for the next prompt.
  w.setPr(pr({ checks: [check('test', 'pass')], notes: [{ author: 'bob', at: iso(T0 + 5 * 60_000), kind: 'APPROVED' }] }))
  await clock.advance(4 * 60_000)
  expect(w.submits).toHaveLength(1)
  expect((await $.prompt.submit(PROMPT)).context?.join(' ')).toContain('bob approved')
})

test('no wake-up while the context is over wakeContextK; under it, the waiting news wakes', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'on', usage: true })
  w.setTokens(200_000)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(2 * 60_000)
  expect(w.submits).toEqual([])
  w.setTokens(100_000)
  await clock.advance(10_000)
  expect(w.submits).toHaveLength(1)
})

test("a bot's comment on the staked PR starts no turn; it rides beside the next prompt", solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  // As gh gives them: `gh pr view --json comments,reviews` names a bot by its bare login, with no [bot] and no flag
  // (seen on a live PR, gh 2.96.0); only the GraphQL author type says it is one.
  w.bots = ['github-actions', 'codecov']
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  w.setPr(pr({ checks: [check('test', 'pass')], notes: [{ author: 'github-actions', at: iso(T0 + 60_000), kind: 'comment' }] }))
  await clock.advance(10 * 60_000)
  expect(w.submits).toEqual([])
  expect(w.notifies).toEqual([])
  expect((await $.prompt.submit(PROMPT)).context?.join(' ')).toContain('github-actions[bot] commented')
  // A person's comment beside a bot's still wakes.
  await userTurn($, w, 't2')
  w.setPr(
    pr({
      checks: [check('test', 'pass')],
      notes: [
        { author: 'github-actions', at: iso(T0 + 60_000), kind: 'comment' },
        { author: 'codecov', at: iso(T0 + 11 * 60_000), kind: 'comment' },
        { author: 'bob', at: iso(T0 + 11 * 60_000), kind: 'comment' },
      ],
    }),
  )
  await clock.advance(10 * 60_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('codecov[bot] commented; bob commented')
})

test('/radar watch stakes the current branch, /radar watch off drops it, and /radar shows which', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  world(on, { gh: 'signed-out' })
  await $.session.start(START)
  await clock.advance(5_000)
  expect((await $.command.run(radarCmd(''))).text).toContain('No stake: radar starts no turn here')
  expect((await $.command.run(radarCmd('watch'))).text).toBe(
    'Watching feat/x: CI and reviews on it start a turn here while the session is idle; lapses in 4h.',
  )
  expect((await $.command.run(radarCmd(''))).text).toContain('Stake: feat/x (/radar watch); lapses in 4h.')
  expect((await $.command.run(radarCmd('watch off'))).text).toContain('Stake dropped')
  expect((await $.command.run(radarCmd(''))).text).toContain('No stake')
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
  await $.command.run(radarCmd('watch'))

  const st = await $.tool.call({ tool: 'Bash', command: 'git status -sb' })
  expect((st.result as { stdout: string }).stdout).toStartWith('## feat/x...origin/feat/x [ahead 2, behind 1]\n M src/a.ts')
  expect(st.context?.[0]).toContain('the command did not run')
  // The one-time note was due (gh found a PR, the session has a stake): it rides on the first answer.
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

test("a subagent's git status and gh pr checks run: it may be in a worktree of its own", solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await $.tool.call({ tool: 'Bash', command: 'git status', agentId: 'agent-1' })
  await $.tool.call({ tool: 'Bash', command: 'gh pr checks', agentId: 'agent-1' })
  expect(w.engineCalls).toEqual(['git status', 'gh pr checks'])
  // The main conversation is still answered in place (a second on, so the read is newer than those calls).
  await clock.advance(1_000)
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(w.engineCalls).toHaveLength(2)
})

test('git status after a write is never answered from a read that started before it', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'signed-out' })
  await $.session.start(START)
  await clock.advance(5_000)
  // An idle poll starts and hangs on the old tree.
  const release = w.holdGit()
  await clock.advance(60_000)
  await clock.advance(1_000)
  // The model writes; the tree is now on main.
  await $.tool.call({ tool: 'Bash', command: 'git checkout main' })
  w.setGit(GIT_OUT.replace('# branch.head feat/x', '# branch.head main'))
  const asked = $.tool.call({ tool: 'Bash', command: 'git status -sb' })
  release()
  const st = await asked
  const out = (st.result as { stdout: string }).stdout
  expect(out).toMatch(/^(engine|## main)/)
})

// condense answers in place of core's record; core's read-only flag must ride along, or radar counts the run as a write.
const condensedWorld = (on: On, flag: boolean | undefined): World => {
  const w = world(on, { gh: 'signed-out', env: { USERPROFILE: 'C:\\Users\\dev' } })
  on('session.id', () => ({ value: 'sess-1' }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  const stdout = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join('\n')
  w.core = () => ({
    ref: 1,
    result: { stdout, stderr: '', interrupted: false, isImage: false, noOutputExpected: false },
    text: stdout,
    ...(flag === undefined ? {} : { isReadOnly: flag }),
  })
  return w
}
const condensing = { ...also(solo('radar'), 'condense'), options: { ...(also(solo('radar'), 'condense').options as object), condenseMode: 'on' } }

test('a condensed run core held read-only is not a write: git status is still answered in place', condensing, async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = condensedWorld(on, true)
  await $.session.start(START)
  await clock.advance(5_000)
  const ran = await $.tool.call({ tool: 'Bash', command: 'npm test' })
  expect((ran.result as { stdout: string }).stdout.split('\n')).toHaveLength(26)
  const st = await $.tool.call({ tool: 'Bash', command: 'git status -sb' })
  expect(st.context?.[0]).toContain('the command did not run')
  expect(w.engineCalls).toEqual(['npm test'])
})

test('a condensed run core did not hold read-only is a write: git status runs for real', condensing, async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = condensedWorld(on, false)
  await $.session.start(START)
  await clock.advance(5_000)
  const ran = await $.tool.call({ tool: 'Bash', command: 'npm test' })
  expect((ran.result as { stdout: string }).stdout.split('\n')).toHaveLength(26)
  await $.tool.call({ tool: 'Bash', command: 'git status -sb' })
  expect(w.engineCalls).toEqual(['npm test', 'git status -sb'])
})

test('without gh, or signed out, radar watches git only', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'signed-out' })
  await $.session.start(START)
  await clock.advance(10 * 60_000)
  expect(w.argvs.filter(a => a[0] === 'gh').map(a => a[1])).toEqual(['api'])
  expect(w.statuses.at(-1)).toBe('4 dirty · feat/x +2 -1')
  expect((await $.command.run({ command: 'radar', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })).text).toContain(
    'gh off (gh not signed in): git only',
  )
})

test('gh offline or timing out at the first check is tried again later, then watched', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'timeout' })
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  // gh hangs past its 20-second timeout, and the run rejects then (gh missing rejects at once).
  await clock.advance(21_000)
  w.killGh()
  await clock.advance(1_000)
  expect((await $.command.run(radarCmd(''))).text).toContain('gh not reached yet (gh did not answer in time); retrying')
  w.setGh('offline')
  await clock.advance(4 * 60_000)
  expect((await $.command.run(radarCmd(''))).text).toContain('gh not reached yet (gh api user: error connecting to api.github.com); retrying')
  expect(w.argvs.filter(a => a[0] === 'gh').length).toBe(2)
  w.setGh('on')
  await clock.advance(10 * 60_000)
  expect(w.statuses.at(-1)).toContain('PR #41 checks 0/1')
  expect((await $.command.run(radarCmd(''))).text).toContain('gh on as me')
})

test('gh missing does not break the watch', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'missing' })
  await $.session.start(START)
  await clock.advance(3 * 60_000)
  expect(w.statuses.at(-1)).toBe('4 dirty · feat/x +2 -1')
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

const lanePr = (bucket: Check['bucket'] = 'pending', number = 52) =>
  pr({ number, headOid: OTHER_OID, checks: [check('test', bucket)] })
const laneRun = { id: 9, name: 'ci', status: 'in_progress', conclusion: '', headSha: OTHER_OID, url: '', createdAt: '' }
const push = async ($: Engine, w: World, branch = 'lane', command = 'git push') => {
  w.setOp({ push: { branch } })
  await $.tool.call({ tool: 'Bash', command })
}
const laneWorld = async ($: Engine, on: On, git = GIT_OUT) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setGit(git)
  w.setPrFor('lane', lanePr())
  await $.session.start(START)
  await clock.advance(5_000)
  await push($, w)
  await clock.advance(10_000)
  return { clock, w }
}

test('self-merge retires the lane before silencing news', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  expect((await $.command.run(radarCmd(''))).text).toContain('Staked branch lane')
  w.setOp({ pr: { number: 52, action: 'merged' } })
  await $.tool.call({ tool: 'Bash', command: 'gh pr merge 52' })
  expect((await $.command.run(radarCmd(''))).text).toContain('No stake')
  w.setPrFor('lane', lanePr('pass'))
  await clock.advance(120_000)
  expect(w.submits).toEqual([])
  expect(w.statuses.at(-1)).not.toContain('lane')
})

test('watch off, clear and host shutdown retire snapshots immediately', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  for (const action of ['off', 'clear', 'shutdown']) {
    expect((await $.command.run(radarCmd(''))).text).toContain('Staked branch lane')
    if (action === 'off') await $.command.run(radarCmd('watch off'))
    if (action === 'clear') await $.session.end(END('clear'))
    if (action === 'shutdown') {
      w.setGh('signed-out')
      await clock.advance(65_000)
    }
    expect((await $.command.run(radarCmd(''))).text).not.toContain('Staked branch')
    expect(w.statuses.at(-1)).not.toContain('lane')
    if (action !== 'shutdown') {
      await push($, w)
      await clock.advance(10_000)
    }
  }
})

test('expired pending lanes let git sleep without an upstream', solo('radar', { stakeHours: 0.25 }), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  w.setGit(`# branch.head main\n# branch.oid ${OID}\n`)
  await clock.advance(32 * 60_000)
  expect((await $.command.run(radarCmd(''))).text).not.toContain('Staked branch')
  const n = w.argvs.length
  await clock.advance(4 * 60_000)
  expect(w.argvs.slice(n).filter(a => a.includes('--porcelain=v2')).length).toBeLessThanOrEqual(1)
})

test('deleted local branch without a PR ends even with a tracking ref', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  w.refs = `refs/remotes/origin/lane ${OTHER_OID}`
  await clock.advance(60_000)
  expect((await $.command.run(radarCmd(''))).text).toContain('Staked branch lane')
  w.setPrFor('lane', null)
  await clock.advance(60_000)
  expect((await $.command.run(radarCmd(''))).text).toContain('No stake')
})

test('runs follow the pushed SHA ahead of unpublished local edits', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  w.refs = `refs/heads/lane ${OID}  fork\nrefs/remotes/fork/lane ${OTHER_OID}`
  w.urls.set('fork', 'git@github.com:someone/fork.git')
  w.setPrFor('lane', null)
  w.setRuns([laneRun])
  await clock.advance(60_000)
  const argv = w.argvs.find(a => a[1] === 'run' && a.includes('lane'))
  expect(argv).toContain(OTHER_OID)
  expect(argv).toContain('someone/fork')
  expect(w.statuses.at(-1)).toContain('lane CI running')
})

test('failed run list preserves pending history until completion', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  w.setPrFor('lane', null)
  w.setRuns([laneRun])
  await clock.advance(60_000)
  w.failRuns = true
  await clock.advance(60_000)
  expect(w.statuses.at(-1)).toContain('lane CI running')
  w.failRuns = false
  w.setRuns([{ ...laneRun, status: 'completed', conclusion: 'success' }])
  await clock.advance(150_000)
  expect(w.submits[0]).toContain('CI on lane')
})

test('numeric and reused heads bypass unrelated and stale PRs', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  w.setPrFor('123', pr({ state: 'MERGED', headOid: OID }))
  await push($, w, '123')
  await clock.advance(10_000)
  expect(w.argvs.some(a => a.join(' ').includes('pr list --head 123 --state all'))).toBe(true)
  expect(w.argvs.some(a => a[1] === 'run' && a.includes('123'))).toBe(true)
})

test('head selection checks name and owner, prefers open, accepts a matching merge', solo('radar'), () => {
  const p = { number: 1, headRefName: 'lane', headRefOid: OID, headRepositoryOwner: { login: 'alice' }, state: 'MERGED' }
  const choose = (...rows: unknown[]) => parseBranchPr(JSON.stringify(rows), { branch: 'lane', owner: 'Alice' }, OID)?.number
  expect(choose({ ...p, state: 'OPEN', headRefName: 'other' })).toBeUndefined()
  expect(choose({ ...p, state: 'OPEN', headRepositoryOwner: { login: 'bob' } })).toBeUndefined()
  expect(choose(p, { ...p, number: 2, state: 'OPEN' })).toBe(2)
  expect(choose(p)).toBe(1)
})

test('a retired poll cannot queue late results after a restake', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  let release = (): void => undefined
  w.pause = new Promise(r => { release = r })
  w.setPrFor('lane', lanePr('pass'))
  const n = w.argvs.length
  await clock.advance(60_000)
  expect(w.argvs.slice(n).some(a => a.includes('--head') && a.includes('lane'))).toBe(true)
  await $.command.run(radarCmd('watch off'))
  await push($, w, 'other')
  release()
  await clock.advance(2_000)
  expect((await $.command.run(radarCmd(''))).text).not.toContain('finished')
  await clock.advance(60_000)
  expect(w.submits).toEqual([])
})

test('invalid refs never reach git or gh selectors', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  for (const b of ['--help', 'a..b', 'foo bar', 'bad\x01ref']) {
    await push($, w, b)
    await clock.advance(10_000)
    expect(w.argvs.some(a => a.includes(b) || a.includes(`refs/heads/${b}`))).toBe(false)
  }
})

test('sign-out on a detached checkout drops its pending snapshot', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on, `# branch.head (detached)\n# branch.oid ${OID}\n`)
  w.setGh('signed-out')
  await clock.advance(65_000)
  expect(w.statuses.at(-1)).not.toContain('lane')
  expect((await $.command.run(radarCmd(''))).text).not.toContain('Staked branch')
})

test('detached and untracked checkouts still poll a lane', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on, `# branch.head (detached)\n# branch.oid ${OID}\n`)
  expect((await $.command.run(radarCmd(''))).text).toContain('Staked branch lane')
  w.setGit(`# branch.head local\n# branch.oid ${OID}\n`)
  w.setPrFor('lane', lanePr('pass'))
  await clock.advance(100_000)
  expect(w.submits[0]).toContain('CI on PR #52')
  expect(w.argvs.some(a => a[1] === 'pr' && a[2] === 'view')).toBe(false)
})

test('push destination selects the GitHub repo and skips foreign remotes', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  w.urls.set('az', 'https://dev.azure.com/co/p/_git/r')
  w.urls.set('fork', 'git@github.com:team/right.git')
  await push($, w, 'feature', 'git push -u fork feature')
  await push($, w, 'private', 'git push az private')
  await clock.advance(10_000)
  const reads = w.argvs.filter(a => a[0] === 'gh' && a.includes('feature'))
  expect(reads).toHaveLength(2)
  expect(reads.every(a => a.includes('-R') && a.includes('team/right'))).toBe(true)
  expect(w.argvs.some(a => a[0] === 'gh' && a.includes('private'))).toBe(false)
})

test('direct push URLs never fall through to the default repository', solo('radar'), () => {
  expect(pushTarget('git push --force-with-lease')).toEqual({})
  expect(pushTarget('git push --repo=other lane')).toEqual({ remote: 'other' })
  expect(pushTarget('git push https://user@github.com/o/fork.git lane')).toEqual({ repo: 'o/fork' })
  expect(pushTarget('git push git@elsewhere:org/repo lane')).toBeNull()
})

test('a separate push URL pins the PR, run and bot reads', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.urls.set('push:origin', 'ssh://git@github.com/team/pushed.git')
  w.setPrFor('lane', { ...lanePr(), notes: [{ author: 'bot', at: iso(T0), kind: 'comment' }] })
  await $.session.start(START)
  await clock.advance(5_000)
  await push($, w, 'lane', 'git push origin lane')
  await clock.advance(10_000)
  expect(w.argvs.find(a => a.includes('--head'))).toContain('team/pushed')
  expect(w.argvs.find(a => a.includes('graphql'))).toContain('name=pushed')
  w.setPrFor('lane', null)
  await clock.advance(60_000)
  expect(w.argvs.find(a => a.includes('--branch') && a.includes('lane'))).toContain('team/pushed')
})

test('changing the push destination replaces the old lane identity', solo('radar'), async ($, on) => {
  const { w, clock } = await laneWorld($, on)
  await push($, w, 'lane', 'git push https://github.com/o/first.git lane')
  await clock.advance(10_000)
  expect(w.argvs.find(a => a.includes('o/first'))).toContain('lane')
  w.urls.set('second', 'https://github.com/o/second.git')
  await push($, w, 'lane', 'git push second lane')
  await clock.advance(10_000)
  expect(w.argvs.find(a => a.includes('o/second'))).toContain('lane')
})

test('Azure origin never sends a lane to the default GitHub repo', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.urls.set('origin', 'https://dev.azure.com/co/p/_git/r')
  w.urls.set('other', 'git@github.com:o/right.git')
  w.setPrFor('lane', lanePr())
  await $.session.start(START)
  await clock.advance(5_000)
  await push($, w, 'private', 'git push origin private')
  await push($, w, 'lane', 'git push other lane')
  await clock.advance(10_000)
  expect(w.argvs.filter(a => a[0] === 'gh' && a[1] === 'pr').map(a => a.slice(-2))).toEqual([['-R', 'o/right']])
  expect(w.statuses.at(-1)).toContain('lane PR #52')
})

test('status and repo now include lane-only changes once', solo('radar'), async ($, on) => {
  const { w } = await laneWorld($, on)
  expect(w.statuses.at(-1)).toContain('lane PR #52 checks 0/1')
  expect((await $.prompt.submit(PROMPT)).context?.at(-1)).toContain('lane PR #52 checks 0/1')
  expect((await $.prompt.submit(PROMPT)).context).toBeUndefined()
})

test('PR number alone resolves the head and watches its checks', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.head = 'lane'
  w.setPrFor('lane', lanePr())
  await $.session.start(START)
  await clock.advance(5_000)
  w.setOp({ pr: { action: 'created', number: 52 } })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await clock.advance(20_000)
  expect(w.argvs.some(a => a[2] === 'view' && a.slice(-2).join(' ') === '-- 52')).toBe(true)
  expect((await $.command.run(radarCmd(''))).text).toContain('Staked branch lane')
  w.setPrFor('lane', lanePr('pass'))
  await clock.advance(90_000)
  expect(w.submits[0]).toContain('CI on PR #52')
})

test('four independent lanes evict the oldest and keep the rest waking', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  for (const b of ['a', 'b', 'c', 'd']) {
    w.setPrFor(b, lanePr('pending', b.charCodeAt(0)))
    await push($, w, b)
  }
  await clock.advance(10_000)
  const report = (await $.command.run(radarCmd(''))).text ?? ''
  expect(report).not.toContain('Staked branch lane')
  expect(report.match(/Staked branch /g)).toHaveLength(4)
  w.setPrFor('a', lanePr('fail', 97))
  w.setPrFor('c', lanePr('pass', 99))
  await clock.advance(90_000)
  expect(w.submits[0]).toContain('CI on PR #97')
  expect(w.submits[0]).toContain('CI on PR #99')
})

test('failed lanes retry at most ten minutes apart, then recover', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  w.failList = 'lane'
  const n = w.argvs.length
  await clock.advance(16 * 60_000)
  const count = () => w.argvs.slice(n).filter(a => a.includes('--head')).length
  expect(count()).toBe(4)
  await clock.advance(8 * 60_000)
  expect(count()).toBe(4)
  w.failList = ''
  await clock.advance(2 * 60_000)
  expect(count()).toBe(6)
})

test('one head read per tick and independent exponential retries', solo('radar'), async ($, on) => {
  const { clock, w } = await laneWorld($, on)
  w.setPrFor('other', lanePr('pending', 53))
  w.failList = 'lane'
  await push($, w, 'other')
  const n = w.argvs.length
  await clock.advance(310_000)
  const reads = w.argvs.slice(n)
  const count = (b: string) => reads.filter(a => a.includes('--head') && a.includes(b)).length
  expect(count('other')).toBe(6)
  expect(count('lane')).toBe(2)
  expect(reads.filter(a => a.includes('for-each-ref'))).toHaveLength(6)
  w.failList = ''
  w.setPrFor('lane', lanePr('pass'))
  await clock.advance(90_000)
  expect(w.submits[0]).toContain('CI on PR #52')
})

const END = (reason: string) => ({ reason, sessionId: 'sess-1', resume: { id: 'sess-1' } }) as never

test('a /clear does not end the watch: the stake and waiting news go with the old conversation, the new one hears the repo', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(8_000)
  expect((await $.command.run(radarCmd(''))).text).toContain('Waiting to tell the model: CI on PR #41')
  await $.session.end(END('clear'))
  // The process goes on under a new id with no session.start: radar keeps reading.
  w.setGit(GIT_OUT.replace('# branch.head feat/x', '# branch.head main'))
  await clock.advance(2 * 60_000)
  expect(w.statuses.at(-1)).toContain('main')
  expect(w.submits).toEqual([])
  expect((await $.command.run(radarCmd(''))).text).toContain('No stake')
  const context = (await $.prompt.submit(PROMPT)).context ?? []
  expect(context.join(' ')).not.toContain('CI on PR #41')
  expect(context.at(-1)).toContain('radar, repo now: main')
})

test('any other session end stops the watch', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, { gh: 'signed-out' })
  await $.session.start(START)
  await clock.advance(5_000)
  await $.session.end(END('prompt_input_exit'))
  const reads = w.argvs.length
  await clock.advance(5 * 60_000)
  expect(w.argvs.length).toBe(reads)
})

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
  await userTurn($, w, 't1', PUSH)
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
  expect(real).toBe('4 dirty · PR #41 checks 1/2 0m · feat/x +2 -1')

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
  expect(w.statuses.at(-1)).toContain('4 dirty · PR #41 checks 1/2')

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

describe('the branch a PR stakes', () => {
  test('--head or -H names it (owner prefix dropped); else the push in the same command; else the current branch', () => {
    expect(prHeadBranch('gh pr create --base master --head feat/y --title t', null, 'master')).toBe('feat/y')
    expect(prHeadBranch('gh pr create -H me:feat/y', null, 'master')).toBe('feat/y')
    expect(prHeadBranch('gh pr create --head=feat/z', null, 'feat/x')).toBe('feat/z')
    expect(prHeadBranch('git push -u origin feat/p && gh pr create --fill', 'feat/p', 'master')).toBe('feat/p')
    expect(prHeadBranch('gh pr create --fill', null, 'feat/x')).toBe('feat/x')
  })

  test('never a default branch: a PR is not opened from main or master, so the PR alone is staked', () => {
    expect(prHeadBranch('gh pr create --fill', null, 'master')).toBeNull()
    expect(prHeadBranch('gh pr create --fill', null, 'main')).toBeNull()
    expect(prHeadBranch('gh pr create --fill', null, null)).toBeNull()
  })
})

test('a PR opened with --head from master stakes its head branch, never master: master CI does not wake the session', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  w.setGit(GIT_OUT.replace('# branch.head feat/x', '# branch.head master').replace('# branch.upstream origin/feat/x', '# branch.upstream origin/master'))
  await $.session.start(START)
  await clock.advance(5_000)
  await $.prompt.submit(PROMPT)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  w.setOp({ pr: { number: 41, action: 'created' } })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --base master --head feat/y --title t --body b' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  const text = (await $.command.run(radarCmd(''))).text ?? ''
  expect(text).toContain('Stake: feat/y, PR #41 (opened PR #41)')
  expect(text).not.toContain('Stake: master')
})

// ---- a reload (an option write, Keep on a look): the module loads again, $.state stays ----
// The kit has no reload: a new test is a new load of radar (its register runs again). So each case is a pair of tests,
// the second starting from what the first left in `$.state` (`loads`). The first of a pair must run before the second.

type Held = { value: unknown; version: number }
const kept = new Map<string, Held>()
/** What `$.state` held when each first-load test ended. */
const loads = new Map<string, Map<string, Held>>()

/** `$.state` held in `kept` instead of the kit's own, seeded from what the load named `from` left. */
const keepState = (on: On, from?: string): void => {
  kept.clear()
  for (const [k, v] of loads.get(from ?? '') ?? []) kept.set(k, v)
  on('state.get', (_, e) => ({ value: kept.get(e.key) ?? { value: undefined, version: 0 } }))
  on('state.set', (_, e) => {
    const was = kept.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== was) return { value: { isSet: false, version: was } }
    kept.set(e.key, { value: e.value, version: was + 1 })
    return { value: { isSet: true, version: was + 1 } }
  })
}
const endLoad = (name: string): void => {
  loads.set(name, new Map(kept))
}
/** When the module loads again: past the first load's five minutes. */
const RELOADED = T0 + 5 * 60_000 + 20_000

test('reload, load 1: the session pushed and CI is running', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  keepState(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  await clock.advance(5 * 60_000)
  expect(w.submits).toEqual([])
  endLoad('running')
})

test('reload: the stake is still there, and CI finishing after the load wakes the pusher once', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: RELOADED })
  const w = world(on)
  keepState(on, 'running')
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(30_000)
  expect((await $.command.run(radarCmd(''))).text).toContain('Stake: feat/x (pushed feat/x)')
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(2 * 60_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('CI on PR #41 (feat/x at c81aad2) finished: 1 passed.')
  await clock.advance(10 * 60_000)
  expect(w.submits).toHaveLength(1)
})

test('reload: CI that finished while the module was loading again wakes the pusher once', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: RELOADED })
  const w = world(on)
  keepState(on, 'running')
  // The first read of this load already finds the checks done.
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await $.session.start(START)
  await clock.advance(2 * 60_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('CI on PR #41 (feat/x at c81aad2) finished: 1 passed.')
  await clock.advance(10 * 60_000)
  expect(w.submits).toHaveLength(1)
})

test('reload, load 1: CI finished and the news waits out its few seconds before the wake-up', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  keepState(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  await clock.advance(5 * 60_000)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  // Stop the moment a read has seen it: the news is not yet old enough to wake.
  for (let i = 0; i < 60 && !((await $.command.run(radarCmd(''))).text ?? '').includes('Waiting to tell the model'); i++) await clock.advance(1_000)
  expect(w.submits).toEqual([])
  expect((await $.command.run(radarCmd(''))).text).toContain('Waiting to tell the model: CI on PR #41')
  endLoad('queued')
})

test('reload: news waiting for its wake-up when the module loaded again still wakes the pusher once', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: RELOADED })
  const w = world(on)
  keepState(on, 'queued')
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await $.session.start(START)
  await clock.advance(2 * 60_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain('CI on PR #41 (feat/x at c81aad2) finished: 1 passed.')
  await clock.advance(10 * 60_000)
  expect(w.submits).toHaveLength(1)
})

test('reload, load 1: the pusher was woken once for CI finishing', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on)
  keepState(on)
  w.setPr(pr({ checks: [check('test', 'pending')] }))
  await $.session.start(START)
  await clock.advance(5_000)
  await userTurn($, w, 't1', PUSH)
  await clock.advance(5 * 60_000)
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await clock.advance(2 * 60_000)
  expect(w.submits).toHaveLength(1)
  endLoad('woken')
})

test('reload: a pusher already woken for CI finishing is not woken again by the new load', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: RELOADED + 2 * 60_000 })
  const w = world(on)
  keepState(on, 'woken')
  w.setPr(pr({ checks: [check('test', 'pass')] }))
  await $.session.start(START)
  await clock.advance(10 * 60_000)
  expect(w.submits).toEqual([])
})

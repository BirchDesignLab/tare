import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { describeCall, hasFileRedirect, isReadOnlyCommand, needsSnapshot, parseAgentList } from '../../hooks/features/shadow-undo/classify'
import { changeSummary, parseArgs } from '../../hooks/features/shadow-undo/format'
import { demoWords, parseDemoWords } from '../../hooks/shared/demo'
import { DEMO_IDS, sampleSnaps } from '../../hooks/features/shadow-undo/demo'
import { solo } from '../solo'
import { oversized, parseStatus, refOf, restore, skippedNote, workTree } from '../../hooks/features/shadow-undo/git'
import type { Repo, Run, RunInit } from '../../hooks/features/shadow-undo/git'

// A runner standing in for git without the engine: records argv, stdin and env; answers from a table by subcommand.
const recorder = (answers: Record<string, string> = {}) => {
  const calls: { argv: string[]; init: RunInit | undefined }[] = []
  const run: Run = async (argv, init) => {
    calls.push({ argv: [...argv], init })
    return { exitCode: 0, stdout: answers[argv[1] ?? ''] ?? '', stderr: '' }
  }
  return { calls, run }
}
const REPO: Repo = { root: 'C:/r', gitDir: 'C:/r/.git', isWindows: true }

describe('restore, through the temporary index', () => {
  // claude plugin test has no real git beneath $.process.run (nothing sits beneath a test's hooks), so what lands on
  // disk is checked by tests/shadow-undo/check.mjs against real repositories; here: which git calls, in which order, with what.
  test('primes the temporary index with the current tree, removes what goes, checks out what comes back', async () => {
    const g = recorder({ 'diff-tree': 'M\0a.txt\0D\0gen.ts\0A\0back dir/b.txt\0' })
    const changes = await restore(g.run, REPO, { session: 's/1', current: 'tree-now', target: 'commit-then' })
    expect(changes).toEqual([
      { status: 'M', path: 'a.txt' },
      { status: 'D', path: 'gen.ts' },
      { status: 'A', path: 'back dir/b.txt' },
    ])
    expect(g.calls.map(c => c.argv.slice(1, 3))).toEqual([
      ['diff-tree', '-r'],
      ['read-tree', 'tree-now'],
      ['rm', '-q'],
      ['checkout', '-f'],
    ])
    const [, prime, rm, checkout] = g.calls
    for (const c of [prime, rm, checkout]) expect(c?.init?.env?.GIT_INDEX_FILE).toBe('C:/r/.git/gbt-snap-s_1.index')
    expect(rm?.init?.stdin).toBe('gen.ts\0')
    expect(checkout?.argv[3]).toBe('commit-then')
    expect(checkout?.init?.stdin).toBe('a.txt\0back dir/b.txt\0')
    expect(checkout?.init?.env?.GIT_LITERAL_PATHSPECS).toBe('1')
    // Never the user's index: no call without the temporary one but the read-only diff.
    expect(g.calls.filter(c => c.init?.env?.GIT_INDEX_FILE === undefined).map(c => c.argv[1])).toEqual(['diff-tree'])
  })

  test('a path either snapshot left out is never touched, nor anything under a left-out folder', async () => {
    const g = recorder({ 'diff-tree': 'D\0big.bin\0A\0lib/x.ts\0M\0a.txt\0' })
    const changes = await restore(g.run, REPO, { session: 's', current: 't', target: 'c', keep: ['big.bin', 'lib/'] })
    expect(changes).toEqual([{ status: 'M', path: 'a.txt' }])
    expect(g.calls.some(c => c.argv[1] === 'rm')).toBe(false)
    expect(g.calls.find(c => c.argv[1] === 'checkout')?.init?.stdin).toBe('a.txt\0')
  })

  test('nothing differs: nothing is written', async () => {
    const g = recorder({ 'diff-tree': '' })
    expect(await restore(g.run, REPO, { session: 's', current: 't', target: 't' })).toEqual([])
    expect(g.calls.map(c => c.argv[1])).toEqual(['diff-tree'])
  })
})

describe('untracked size cap', () => {
  test('untracked files over the cap are left out of add and named; tracked ones never are', async () => {
    const g = recorder({ status: ' M huge-tracked.bin\0?? big.mp4\0?? small.ts\0?? unknown.dat\0', 'write-tree': 'tree-x\n' })
    const sizes: Record<string, number> = { 'huge-tracked.bin': 9e9, 'big.mp4': 50 * 1_048_576, 'small.ts': 10 }
    const out = await workTree(g.run, REPO, { session: 's', maxFileBytes: 5 * 1_048_576, sizeOf: async p => sizes[p] })
    expect(out.skipped).toEqual({ count: 1, paths: ['big.mp4'] })
    expect(out.files).toBe(4)
    const add = g.calls.find(c => c.argv[1] === 'add')
    expect(add?.init?.stdin).toBe('huge-tracked.bin\0small.ts\0unknown.dat\0')
    expect(skippedNote(out.skipped, 5 * 1_048_576)).toBe('1 untracked file over 5 MB left out (big.mp4)')
  })

  test('no cap, or no sizes, leaves everything in; a failing size keeps the file', async () => {
    const g = recorder({ status: '?? big.mp4\0', 'write-tree': 'tree-x\n' })
    expect((await workTree(g.run, REPO, { session: 's', sizeOf: async () => 9e9 })).skipped.count).toBe(0)
    expect((await workTree(g.run, REPO, { session: 's', maxFileBytes: 0, sizeOf: async () => 9e9 })).skipped.count).toBe(0)
    expect([...(await oversized(['a', 'b'], 1, async p => (p === 'a' ? Promise.reject(new Error('gone')) : 2)))]).toEqual(['b'])
    expect(skippedNote({ count: 7, paths: ['a', 'b'] }, 2.5 * 1_048_576)).toBe('7 untracked files over 2.5 MB left out (a, b, +5 more)')
  })
})

describe('classify', () => {
  test('readers, git reads, quotes and harmless redirects are read-only', () => {
    for (const cmd of [
      'git status',
      'git diff HEAD~1 -- src',
      'cd /c/x && git log --oneline | head -5',
      'ls -la 2>&1',
      'grep -rn "a;b" src 2>/dev/null',
      'Get-ChildItem | Where-Object { $_.Length -gt 1 }',
      'echo "$(git rev-parse HEAD)"',
      '$x = Get-Content a.txt',
      'git -C ../x status',
      'git stash list',
      'find . -name "*.ts"',
      'gh pr view 3',
      'ls *>$null',
      'FOO=1 git status',
      'git push origin main',
      'grep -n "a \\"b\\"" f | head',
      'cd /r; git fetch -q; git diff --name-only $(git merge-base origin/main x) x',
      'Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 5173,3000 } | Select-Object LocalAddress',
      '$p = Get-Process -Id 1; if ($p) { "found" }',
      '$env:PATH = "C:/x;" + $env:PATH; git status',
      'sort -u a.txt | uniq -c',
      'uniq a.txt',
      'cat a | sort -n -r',
      'Get-ChildItem | sort -Property Length',
    ]) {
      expect({ cmd, ro: isReadOnlyCommand(cmd) }).toEqual({ cmd, ro: true })
    }
  })

  test('anything that can write, or that it does not know, takes a snapshot', () => {
    for (const cmd of [
      'npm test',
      'npm run build',
      'echo hi > out.txt',
      'cat a | tee b',
      'sed -i s/a/b/ f',
      'rm -rf src',
      'git checkout -- .',
      'git stash',
      'time npm test',
      'env FOO=1 npm test',
      'find . -name x -delete',
      'node -e "fs.writeFileSync(1)"',
      'Remove-Item x',
      'git commit -m "x"',
      'python gen.py',
      'gh pr checkout 3',
      'Get-Content a.txt | Out-File b.txt',
      'cat <<EOF > f\nhi\nEOF',
      'echo $(rm -rf x)',
      'prettier --write .',
      'git fetch; if ($?) { git switch -c x origin/main }',
      '$env:PATH = "C:/x;" + $env:PATH; pnpm exec vitest run',
      'Stop-Process -Id 1',
      'Set-Content a.txt "x"',
      '(Get-Item x).Delete()',
      'git diff $(rm -rf x)',
      'sort -o out.txt in.txt',
      'sort --output=out.txt in.txt',
      'sort -uo out.txt in.txt',
      'uniq in.txt out.txt',
      'gh pr merge 3 -d',
      'gh pr merge --squash',
      'gh repo sync',
    ]) {
      expect({ cmd, ro: isReadOnlyCommand(cmd) }).toEqual({ cmd, ro: false })
    }
    expect(hasFileRedirect('a => b')).toBe(false)
  })

  test('agents snapshot unless their type is read-only; other tools never', () => {
    const ro = parseAgentList('')
    expect(needsSnapshot({ tool: 'Agent', subagentType: 'Explore' }, ro)).toBe(false)
    expect(needsSnapshot({ tool: 'Agent', subagentType: 'general-purpose' }, ro)).toBe(true)
    expect(needsSnapshot({ tool: 'Agent' }, ro)).toBe(true)
    expect(needsSnapshot({ tool: 'Agent', subagentType: 'Explore' }, parseAgentList('Plan, mine'))).toBe(true)
    expect(needsSnapshot({ tool: 'Edit' }, ro)).toBe(false)
    expect(describeCall({ tool: 'Agent', subagentType: 'Explore', description: 'look  around' })).toBe('Explore: look around')
    expect(describeCall({ tool: 'Bash', command: 'x'.repeat(300) }).length).toBe(200)
  })
})

describe('format and git parsing', () => {
  test('status entries, change words, arguments, refs', () => {
    expect(parseStatus(' M a.txt\0?? new dir/b.txt\0 D gone.txt\0D  staged-gone\0AD added-then-deleted\0')).toEqual([
      { path: 'a.txt', isMissing: false, isUntracked: false },
      { path: 'new dir/b.txt', isMissing: false, isUntracked: true },
      { path: 'gone.txt', isMissing: true, isUntracked: false },
      { path: 'staged-gone', isMissing: true, isUntracked: false },
      { path: 'added-then-deleted', isMissing: true, isUntracked: false },
    ])
    expect(
      changeSummary([
        { status: 'A', path: 'a' },
        { status: 'D', path: 'b' },
        { status: 'D', path: 'c' },
        { status: 'M', path: 'd' },
      ]),
    ).toBe('4 files: 1 comes back, 2 go, 1 reverts')
    expect(parseArgs('')).toEqual({ kind: 'latest' })
    expect(parseArgs(' #3 ')).toEqual({ kind: 'n', n: 3 })
    expect(parseArgs('list')).toEqual({ kind: 'list' })
    expect(parseArgs('nope').kind).toBe('bad')
    expect(refOf('a/b c', 2)).toBe('refs/gbt/snap/a_b_c/2')
  })
})

// A fake git: answers each subcommand as the real one would for a repository at C:/r, and records the calls.
// One hook per $ call in a test: what a test varies goes through `git`.
type FakeGit = { calls: string[][]; tree: string; changes: string; failOn?: string; refs?: string; sizes?: Record<string, number>; status?: string; dirs?: string[] }
const fakeGit = (on: On, git: FakeGit): void => {
  // The engine hands the path on in the platform's spelling (C:\r\gen.ts): sizes are keyed with forward slashes.
  on('fs.stat', (_, e) => {
    const path = e.path.replace(/\\/g, '/')
    return { value: { kind: git.dirs?.includes(path) ? 'dir' : 'file', size: git.sizes?.[path] ?? 100, isLink: false, mtimeMs: 0 } } as never
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    git.calls.push(argv)
    const sub = argv[1] ?? ''
    const out = (stdout: string) => ({
      value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    })
    if (argv[0] !== 'git') return out('')
    if (sub === git.failOn) throw new Error('disk full')
    if (sub === 'rev-parse' && argv.includes('--show-toplevel')) return out('C:/r\nC:/r/.git\n')
    if (sub === 'status') return out(git.status ?? ' M a.txt\0?? gen.ts\0')
    if (sub === 'write-tree') return out(`${git.tree}\n`)
    if (sub === 'commit-tree') return out(`commit-of-${argv[2] ?? ''}\n`)
    if (sub === 'diff-tree') return out(git.changes)
    if (sub === 'diff') return out(' a.txt | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)\n')
    if (sub === 'for-each-ref') return out(git.refs ?? '')
    return out('')
  })
}

const engine = (on: On, git: FakeGit, answer: string): string[] => {
  const toasts: string[] = []
  mock.store(on, { welcomed: true })
  mock.clock(on, { now: 1_792_700_000_000 })
  fakeGit(on, git)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('tool.call', (_, e) =>
    e.tool === 'AskUserQuestion'
      ? { result: { questions: e.questions, answers: { [e.questions[0]?.question ?? '']: answer } } }
      : { result: {} },
  )
  on('prompt.submit', (_, e) => ({ text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }))
  return toasts
}

const snapback = (args: string) =>
  ({ command: 'snapback', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

const START = { cwd: 'C:/r', surface: 'terminal', isInteractive: true } as const

test('a write-capable call is snapshotted on a hidden ref before it runs; a read-only one is not', solo('shadow-undo'), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: '' }
  engine(on, git, 'Snap back')
  await $.session.start(START)
  git.calls.length = 0

  await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(git.calls).toEqual([])

  await $.tool.call({ tool: 'Bash', command: 'npm run gen' })
  const subs = git.calls.map(c => c[1])
  expect(subs).toEqual(['status', 'read-tree', 'add', 'write-tree', 'commit-tree', 'update-ref'])
  const add = git.calls.find(c => c[1] === 'add') ?? []
  expect(add).toContain('--pathspec-from-file=-')
  expect(git.calls.find(c => c[1] === 'update-ref')).toEqual(['git', 'update-ref', 'refs/gbt/snap/sess-1/1', 'commit-of-tree-1'])
  // Nothing that writes the user's index, HEAD or branch.
  expect(subs.filter(s => ['checkout', 'reset', 'stash', 'commit', 'restore', 'switch'].includes(s ?? ''))).toEqual([])

  // The same tree again: no new snapshot, the call counts on the newest row.
  git.calls.length = 0
  await $.tool.call({ tool: 'PowerShell', command: 'npm run gen' })
  expect(git.calls.map(c => c[1])).toEqual(['status', 'read-tree', 'add', 'write-tree'])
  // The pane lists it, with the later call on the same row, on every surface.
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^#1 / }))?.text).toMatch(/^#1 · \d\d:\d\d · Bash: npm run gen \(\+1 more\) · 2 changed paths · \d+ ms$/)
    expect(await ui.find({ type: 'Button', key: 'back-1' })).toBeDefined()
    await ui.unmount()
  }
})

test('a big untracked file is left out of the snapshot, and the commit, the pane and the snap back say so', solo('shadow-undo'), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: 'M\0a.txt\0', sizes: { 'C:/r/gen.ts': 6 * 1_048_576 } }
  engine(on, git, 'Snap back')
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'npm run gen' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^#1 / }))?.text).toContain('1 big untracked file left out')
  await ui.unmount()

  git.tree = 'tree-2'
  const ran = await $.command.run(snapback('1'))
  expect(ran.text).toContain('#1 had 1 untracked file over 5 MB left out (gen.ts); those are left as they are.')
})

test('a nested repository and a submodule\'s changed files are left out, and the commit, the pane and the snap back say so', solo('shadow-undo'), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: 'M\0a.txt\0', status: ' M a.txt\0 M sub\0?? lib/\0', dirs: ['C:/r/sub'] }
  engine(on, git, 'Snap back')
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'npm run gen' })
  expect(git.calls.find(c => c[1] === 'commit-tree')).toBeDefined()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const row = (await ui.find({ type: 'Text', text: /^#1 / }))?.text
  expect(row).toContain('1 nested repository left out')
  expect(row).toContain('1 submodule held as a commit only')
  await ui.unmount()

  git.tree = 'tree-2'
  const ran = await $.command.run(snapback('1'))
  expect(ran.text).toContain(
    '#1 had 1 nested git repository left out (lib/); 1 submodule held as its commit only, not the files changed inside (sub); those are left as they are.',
  )
})

test('maxFileMB 0: no cap', solo('shadow-undo', { maxFileMB: 0 }), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: '', sizes: { 'C:/r/gen.ts': 600 * 1_048_576 } }
  engine(on, git, 'Snap back')
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'npm run gen' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^#1 / }))?.text).not.toContain('left out')
  await ui.unmount()
})

const PANE = {
  plugin: 'tare',
  component: 'Pane',
  requestId: 'shadow-undo',
  props: {
    title: 'Snapshots',
    isFocused: false,
    bodyColumns: 100,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

test('/snapback asks after showing the diff, snapshots now, then restores through the temporary index', solo('shadow-undo'), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: 'M\0a.txt\0D\0gen.ts\0' }
  engine(on, git, 'Snap back')
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'npm run gen' })
  git.tree = 'tree-2'
  git.calls.length = 0

  const ran = await $.command.run(snapback('1'))
  expect(ran.text).toContain('Snapped the work tree back to #1, before Bash: npm run gen: 2 files: 1 goes, 1 reverts.')
  expect(ran.text).toContain('/snapback 2 returns to it')
  const checkout = git.calls.find(c => c[1] === 'checkout') ?? []
  expect(checkout.slice(0, 4)).toEqual(['git', 'checkout', '-f', 'commit-of-tree-1'])
  expect(git.calls.some(c => c[1] === 'rm' && c.includes('-f'))).toBe(true)
  expect(git.calls.find(c => c[1] === 'update-ref')?.[2]).toBe('refs/gbt/snap/sess-1/2')
})

test('/snapback restores nothing when the user cancels, and says so', solo('shadow-undo'), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: 'M\0a.txt\0' }
  engine(on, git, 'Cancel')
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'npm run gen' })
  git.tree = 'tree-2'
  git.calls.length = 0

  const ran = await $.command.run(snapback(''))
  expect(ran.text).toBe('Left as it is; nothing restored.')
  expect(git.calls.some(c => c[1] === 'checkout' || c[1] === 'rm')).toBe(false)
  expect((await $.command.run(snapback('7'))).text).toContain('No snapshot #7')
})

test('a failed snapshot never blocks the call; outside a repository nothing runs', solo('shadow-undo'), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: '', failOn: 'write-tree' }
  const toasts = engine(on, git, 'Snap back')
  await $.session.start(START)
  const ran = await $.tool.call({ tool: 'Bash', command: 'npm run gen' })
  expect(ran.deny).toBeUndefined()
  expect(toasts.some(t => t.includes('no snapshot before that call'))).toBe(true)
})

test('session end deletes this session\'s refs', solo('shadow-undo'), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: '', refs: 'refs/gbt/snap/sess-1/1\0c1\x001792700000\n' }
  engine(on, git, 'Snap back')
  await $.session.start(START)
  git.calls.length = 0
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 'sess-1', resume: { id: 'sess-1' } } as never)
  const del = git.calls.find(c => c[1] === 'update-ref' && c[2] === '--stdin')
  expect(del).toBeDefined()
})

describe('demo words', () => {
  test('demo is the first word, whatever follows; ids, off, nothing and strangers', () => {
    expect(demoWords('demo')).toBe('')
    // The shared demoWords trims what follows `demo` (a kept trailing space would parse the same).
    expect(demoWords(' DEMO  pane ')).toBe('pane')
    expect(demoWords('3')).toBeNull()
    expect(demoWords('list')).toBeNull()
    expect(demoWords('demonstrate')).toBeNull()
    expect(parseDemoWords('', DEMO_IDS)).toEqual({ kind: 'list' })
    expect(parseDemoWords('Pane ', DEMO_IDS)).toEqual({ kind: 'id', id: 'pane' })
    expect(parseDemoWords('ask', DEMO_IDS)).toEqual({ kind: 'id', id: 'ask' })
    expect(parseDemoWords('off', DEMO_IDS)).toEqual({ kind: 'off' })
    expect(parseDemoWords('nope', DEMO_IDS)).toEqual({ kind: 'unknown', text: 'nope' })
    expect(sampleSnaps().length).toBe(3)
  })
})

// git calls a demo may make: none that read the tree or write anything.
const touchedGit = (git: FakeGit): string[] =>
  git.calls.map(c => c[1] ?? '').filter(sub => !['rev-parse', 'for-each-ref'].includes(sub))

test('demo pane draws the sample rows through the real pane; its buttons only toast; off clears', solo('shadow-undo'), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: 'M\0a.txt\0' }
  const toasts = engine(on, git, 'Snap back')
  await $.session.start(START)
  git.calls.length = 0

  const ran = await $.command.run(snapback('demo pane'))
  expect(ran.text).toBe('pane (demo): three sample snapshots; Snap back only toasts. /snapback demo off clears it.')
  expect(ran.text).not.toContain('\n')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /\(demo\)/ }))?.text).toBe('3 snapshots (demo)')
    expect((await ui.find({ type: 'Text', text: /^#3 / }))?.text).toBe('#3 · 14:02 · Bash: npm run gen (+1 more) · 3 changed paths · 140 ms')
    expect(await ui.find({ type: 'Button', key: 'back-1' })).toBeDefined()
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'back-3' })
  await ui.unmount()
  expect(toasts).toContain('demo: would snap back to #3')

  expect(touchedGit(git)).toEqual([])

  expect((await $.command.run(snapback('demo off'))).text).toBe('demo off.')
  const after = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await after.find({ type: 'Text', text: /\(demo\)/ })).toBeUndefined()
  await after.unmount()
})

const demoAsk = async (answer: 'Snap back' | 'Cancel', would: string): Promise<void> => {
  await test(`demo ask, answered ${answer}: toasted as "${would}", nothing restored`, solo('shadow-undo'), async ($, on) => {
    const git: FakeGit = { calls: [], tree: 'tree-1', changes: 'M\0a.txt\0' }
    const toasts = engine(on, git, answer)
    await $.session.start(START)
    // A real snapshot exists: /snapback demo must still never restore it.
    await $.tool.call({ tool: 'Bash', command: 'npm run gen' })
    git.tree = 'tree-2'
    git.calls.length = 0

    const ran = await $.command.run(snapback('demo ask'))
    expect(ran.text).toBe(`ask (demo): answered ${answer}; ${would}, nothing restored.`)
    expect(toasts).toContain(`demo: ${would}`)
    expect(touchedGit(git)).toEqual([])
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect((await ui.find({ type: 'Text', text: /Snapping back to #3/ }))?.text).toContain('3 files: 1 comes back, 1 goes, 1 reverts')
    await ui.unmount()
  })
}
await demoAsk('Snap back', 'would snap back to #3')
await demoAsk('Cancel', 'left as it is')

test('demo with no or an unknown id lists the ids; real list clears a demo', solo('shadow-undo'), async ($, on) => {
  const git: FakeGit = { calls: [], tree: 'tree-1', changes: '' }
  engine(on, git, 'Snap back')
  await $.session.start(START)
  const ids = 'demo ids: /snapback demo pane | ask | off'
  expect((await $.command.run(snapback('demo'))).text).toBe(ids)
  expect((await $.command.run(snapback('demo nope'))).text).toBe(`"nope" is not a demo id. /snapback demo pane | ask | off`)
  await $.command.run(snapback('demo pane'))
  await $.command.run(snapback('list'))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /\(demo\)/ })).toBeUndefined()
  await ui.unmount()
})

#!/usr/bin/env node
// Checks hooks/features/shadow-undo/git.ts against real git in throwaway repositories made under a temp folder (never this checkout):
// snapshot of tracked, untracked and deleted files with .gitignore respected; the user's index, HEAD, branch and
// stash left alone; restore puts files back and removes files made after; prune deletes the refs.
// With --bench <files>, also times snapshots in a synthetic repository of that many files.
// Usage: node tare/tests/shadow-undo/check.mjs [--bench 200000] [--dir <parent folder>]   (exits 1 on a failed check)

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import * as G from '../../hooks/features/shadow-undo/git.ts'

const arg = name => {
  const i = process.argv.indexOf(name)
  return i === -1 ? undefined : process.argv[i + 1]
}
const parent = arg('--dir') ?? os.tmpdir()
const bench = Number(arg('--bench') ?? 0)

const run = (argv, init = {}) =>
  new Promise(resolve => {
    const child = execFile(
      argv[0],
      argv.slice(1),
      { cwd: init.cwd, env: { ...process.env, ...init.env }, maxBuffer: 64 * 1024 * 1024, timeout: init.timeoutMs ?? 60_000 },
      (err, stdout, stderr) =>
        resolve({
          exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout,
          // A kill (timeout, buffer) has no stderr of its own: say what ended it.
          stderr: stderr || (err ? `${err.code ?? ''} ${err.signal ?? ''} ${err.killed ? 'killed' : ''}`.trim() : ''),
        }),
    )
    if (init.stdin !== undefined) child.stdin.end(init.stdin)
    else child.stdin.end()
  })
const sh = async (cwd, ...args) => {
  // The bench's first commit of many files takes minutes.
  const r = await run(['git', ...args], { cwd, timeoutMs: 600_000 })
  if (r.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}
const write = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
}
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const exists = (root, rel) => fs.existsSync(path.join(root, rel))
const now = () => performance.now()

const fresh = async name => {
  const dir = fs.mkdtempSync(path.join(parent, `shadow-undo-${name}-`))
  await sh(dir, 'init', '-q', '-b', 'main')
  await sh(dir, 'config', 'user.name', 'check')
  await sh(dir, 'config', 'user.email', 'check@localhost')
  await sh(dir, 'config', 'core.autocrlf', 'false')
  return dir
}

let failed = 0
const check = async (name, fn) => {
  try {
    await fn()
    console.log(`ok   ${name}`)
  } catch (err) {
    failed++
    console.log(`FAIL ${name}\n     ${err?.stack ?? err}`)
  }
}

const made = []

await check('a snapshot holds tracked, untracked and deleted files; ignored files stay out; user state untouched', async () => {
  const dir = await fresh('snap')
  made.push(dir)
  write(dir, '.gitignore', 'build/\n*.log\n')
  write(dir, 'a.txt', 'a1\n')
  write(dir, 'src/b.txt', 'b1\n')
  write(dir, 'gone.txt', 'gone\n')
  await sh(dir, 'add', '-A')
  await sh(dir, 'commit', '-q', '-m', 'base')
  await sh(dir, 'stash', 'list')
  // A staged change, a work-tree change on top, an untracked file, an ignored file, a deletion.
  write(dir, 'a.txt', 'a2\n')
  await sh(dir, 'add', 'a.txt')
  write(dir, 'a.txt', 'a3\n')
  write(dir, 'new dir/c [1].txt', 'c1\n')
  write(dir, 'build/out.js', 'ignored\n')
  write(dir, 'x.log', 'ignored\n')
  fs.rmSync(path.join(dir, 'gone.txt'))

  const headBefore = await sh(dir, 'rev-parse', 'HEAD')
  const branchBefore = await sh(dir, 'symbolic-ref', 'HEAD')
  const statusBefore = await sh(dir, 'status', '--porcelain')
  // Read after the check's own status, which refreshes the index (shadow-undo's status runs with GIT_OPTIONAL_LOCKS=0).
  const indexBefore = fs.readFileSync(path.join(dir, '.git', 'index'))

  const repo = await G.repoOf(run, dir)
  assert.ok(repo)
  const snap = await G.snapshot(run, repo, { session: 's-1', message: 'before Bash: rm -rf src', now })
  await G.setRef(run, repo, G.refOf('s-1', 1), snap.commit)

  const files = (await sh(dir, 'ls-tree', '-r', '--name-only', snap.commit)).split('\n').sort()
  assert.deepEqual(files, ['.gitignore', 'a.txt', 'new dir/c [1].txt', 'src/b.txt'])
  assert.equal(await sh(dir, 'show', `${snap.commit}:a.txt`), 'a3')
  assert.equal(snap.files, 3)
  assert.equal(await sh(dir, 'log', '-1', '--format=%s', G.refOf('s-1', 1)), 'before Bash: rm -rf src')

  assert.deepEqual(fs.readFileSync(path.join(dir, '.git', 'index')), indexBefore, 'the user index is byte for byte the same')
  assert.equal(await sh(dir, 'rev-parse', 'HEAD'), headBefore)
  assert.equal(await sh(dir, 'symbolic-ref', 'HEAD'), branchBefore)
  assert.equal(await sh(dir, 'status', '--porcelain'), statusBefore)
  assert.equal(await sh(dir, 'stash', 'list'), '')
  assert.equal(await sh(dir, 'for-each-ref', 'refs/heads', '--format=%(refname)'), 'refs/heads/main')
})

await check('a clean tree snapshots as HEAD\'s tree; an unborn branch snapshots too', async () => {
  const dir = await fresh('clean')
  made.push(dir)
  const repo = await G.repoOf(run, dir)
  write(dir, 'first.txt', '1\n')
  const unborn = await G.snapshot(run, repo, { session: 's', message: 'm', now })
  assert.deepEqual((await sh(dir, 'ls-tree', '-r', '--name-only', unborn.tree)).split('\n'), ['first.txt'])
  await sh(dir, 'add', '-A')
  await sh(dir, 'commit', '-q', '-m', 'one')
  const clean = await G.snapshot(run, repo, { session: 's', message: 'm', now })
  assert.equal(clean.tree, await sh(dir, 'rev-parse', 'HEAD^{tree}'))
  assert.equal(clean.files, 0)
})

await check('restore puts back edits and deletions, removes files made after, leaves ignored files and the index', async () => {
  const dir = await fresh('restore')
  made.push(dir)
  write(dir, '.gitignore', 'node_modules/\n')
  write(dir, 'keep.txt', 'keep\n')
  write(dir, 'edit.txt', 'v1\n')
  write(dir, 'del/me.txt', 'me\n')
  await sh(dir, 'add', '-A')
  await sh(dir, 'commit', '-q', '-m', 'base')
  write(dir, 'draft.txt', 'untracked before\n')
  const repo = await G.repoOf(run, dir)
  const before = await G.snapshot(run, repo, { session: 's', message: 'before', now })

  // What a bad command does: edits, deletes a folder, makes files (one staged), and writes an ignored file.
  write(dir, 'edit.txt', 'v2 broken\n')
  fs.rmSync(path.join(dir, 'del'), { recursive: true })
  fs.rmSync(path.join(dir, 'draft.txt'))
  write(dir, 'made/new.txt', 'new\n')
  write(dir, 'staged-new.txt', 'staged\n')
  await sh(dir, 'add', 'staged-new.txt')
  write(dir, 'node_modules/x.js', 'dep\n')
  const indexBefore = fs.readFileSync(path.join(dir, '.git', 'index'))

  const now1 = await G.snapshot(run, repo, { session: 's', message: 'pre-undo', now })
  const changes = await G.changesBetween(run, repo, now1.tree, before.tree)
  assert.deepEqual(
    changes.map(c => `${c.status} ${c.path}`).sort(),
    ['A del/me.txt', 'A draft.txt', 'D made/new.txt', 'D staged-new.txt', 'M edit.txt'],
  )
  const stat = await G.diffStat(run, repo, now1.tree, before.tree)
  assert.match(stat, /5 files changed/)

  await G.restore(run, repo, { session: 's', current: now1.tree, target: before.commit })
  assert.equal(read(dir, 'edit.txt'), 'v1\n')
  assert.equal(read(dir, 'del/me.txt'), 'me\n')
  assert.equal(read(dir, 'draft.txt'), 'untracked before\n')
  assert.ok(!exists(dir, 'made/new.txt'))
  assert.ok(!exists(dir, 'made'), 'an emptied folder goes too')
  assert.ok(!exists(dir, 'staged-new.txt'))
  assert.equal(read(dir, 'node_modules/x.js'), 'dep\n', 'ignored files are never touched')
  assert.equal(read(dir, 'keep.txt'), 'keep\n')
  assert.deepEqual(fs.readFileSync(path.join(dir, '.git', 'index')), indexBefore, 'the user index is untouched')

  // And back again: the pre-undo snapshot undoes the undo.
  const after = await G.snapshot(run, repo, { session: 's', message: 'm', now })
  assert.equal(after.tree, before.tree)
  await G.restore(run, repo, { session: 's', current: after.tree, target: now1.commit })
  assert.equal(read(dir, 'edit.txt'), 'v2 broken\n')
  assert.ok(exists(dir, 'made/new.txt'))
})

await check('an untracked file over the cap stays out of the snapshot, and a snap back leaves it alone', async () => {
  const dir = await fresh('cap')
  made.push(dir)
  write(dir, 'a.txt', 'a\n')
  await sh(dir, 'add', '-A')
  await sh(dir, 'commit', '-q', '-m', 'base')
  write(dir, 'small.txt', 'small\n')
  write(dir, 'big.bin', 'x'.repeat(4096))
  const repo = await G.repoOf(run, dir)
  const sizeOf = async rel => fs.statSync(path.join(dir, rel)).size
  const cap = { maxFileBytes: 1024, sizeOf }
  const before = await G.snapshot(run, repo, { session: 's', message: 'before', now, ...cap })
  assert.deepEqual(before.skipped, { count: 1, paths: ['big.bin'] })
  const listed = await sh(dir, 'ls-tree', '-r', '--name-only', before.tree)
  assert.ok(listed.includes('small.txt') && !listed.includes('big.bin'))
  assert.match(await sh(dir, 'log', '-1', '--format=%B', before.commit), /1 untracked file over 1 KB left out \(big\.bin\)/)

  write(dir, 'a.txt', 'broken\n')
  const now1 = await G.snapshot(run, repo, { session: 's', message: 'pre-undo', now, ...cap })
  await G.restore(run, repo, { session: 's', current: now1.tree, target: before.commit })
  assert.equal(read(dir, 'a.txt'), 'a\n')
  assert.equal(read(dir, 'big.bin').length, 4096, 'a file both snapshots left out is never touched')
})

await check('a file left out of a snapshot is never touched by a snap back to it, even after it shrinks under the cap', async () => {
  const dir = await fresh('shrink')
  made.push(dir)
  write(dir, 'a.txt', 'a\n')
  await sh(dir, 'add', '-A')
  await sh(dir, 'commit', '-q', '-m', 'base')
  // More big files than a snapshot names: every one of them is remembered.
  for (let i = 1; i <= 7; i++) write(dir, `big${i}.bin`, 'x'.repeat(4096))
  const repo = await G.repoOf(run, dir)
  const sizeOf = async rel => fs.statSync(path.join(dir, rel)).size
  const cap = { maxFileBytes: 1024, sizeOf }
  const before = await G.snapshot(run, repo, { session: 's', message: 'before', now, ...cap })
  assert.equal(before.skipped.count, 7)
  assert.equal(before.skipped.paths.length, 7)
  assert.match(await sh(dir, 'log', '-1', '--format=%B', before.commit), /\+2 more\)/)

  write(dir, 'big7.bin', 'small now\n')
  write(dir, 'a.txt', 'broken\n')
  const now1 = await G.snapshot(run, repo, { session: 's', message: 'pre-undo', now, ...cap })
  const changes = await G.restore(run, repo, { session: 's', current: now1.tree, target: before.commit, keep: G.leftOut(before.skipped) })
  assert.deepEqual(changes.map(c => `${c.status} ${c.path}`), ['M a.txt'])
  assert.equal(read(dir, 'a.txt'), 'a\n')
  assert.equal(read(dir, 'big7.bin'), 'small now\n', 'a path the target left out is never touched')
})

await check('a nested repository and a submodule\'s changed files are named as left out, and a snap back leaves them alone', async () => {
  const dir = await fresh('nested')
  made.push(dir)
  write(dir, 'a.txt', 'a\n')
  await sh(dir, 'add', '-A')
  await sh(dir, 'commit', '-q', '-m', 'base')
  // A repository of its own inside the work tree, with a commit and an uncommitted file; another with no commit.
  const inner = path.join(dir, 'lib')
  fs.mkdirSync(inner)
  await sh(inner, 'init', '-q', '-b', 'main')
  await sh(inner, 'config', 'user.name', 'check')
  await sh(inner, 'config', 'user.email', 'check@localhost')
  write(inner, 'l.txt', 'l\n')
  await sh(inner, 'add', '-A')
  await sh(inner, 'commit', '-q', '-m', 'l')
  write(inner, 'dirty.txt', 'uncommitted\n')
  fs.mkdirSync(path.join(dir, 'empty'))
  await sh(path.join(dir, 'empty'), 'init', '-q')
  // A submodule with a changed and a new file inside.
  await sh(dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', './lib', 'sub')
  await sh(dir, 'commit', '-q', '-m', 'sub')
  write(path.join(dir, 'sub'), 'l.txt', 'changed inside\n')
  write(path.join(dir, 'sub'), 'new.txt', 'new inside\n')

  const repo = await G.repoOf(run, dir)
  const isDir = async rel => fs.statSync(path.join(dir, rel)).isDirectory()
  const before = await G.snapshot(run, repo, { session: 's', message: 'before', now, isDir })
  assert.deepEqual(before.skipped.nested, ['empty/', 'lib/'])
  assert.deepEqual(before.skipped.submodules, ['sub'])
  const body = await sh(dir, 'log', '-1', '--format=%B', before.commit)
  assert.match(body, /2 nested git repositories left out \(empty\/, lib\/\)/)
  assert.match(body, /1 submodule held as its commit only, not the files changed inside \(sub\)/)
  const listed = await sh(dir, 'ls-tree', '-r', '--name-only', before.tree)
  assert.ok(!listed.includes('lib') && !listed.includes('empty'), 'no gitlink stands in for a nested repository')

  // The nested repository goes; a snap back cannot bring it back, and touches neither it nor the submodule.
  fs.rmSync(inner, { recursive: true, force: true })
  write(dir, 'a.txt', 'broken\n')
  const now1 = await G.snapshot(run, repo, { session: 's', message: 'pre-undo', now, isDir })
  const changes = await G.restore(run, repo, {
    session: 's',
    current: now1.tree,
    target: before.commit,
    keep: [...G.leftOut(before.skipped), ...G.leftOut(now1.skipped)],
  })
  assert.deepEqual(changes.map(c => `${c.status} ${c.path}`), ['M a.txt'])
  assert.equal(read(dir, 'a.txt'), 'a\n')
  assert.equal(read(path.join(dir, 'sub'), 'new.txt'), 'new inside\n')
  assert.equal(read(path.join(dir, 'sub'), 'l.txt'), 'changed inside\n')
})

await check('prune deletes this session\'s refs and stale ones, keeps a live session\'s, removes the temp index', async () => {
  const dir = await fresh('prune')
  made.push(dir)
  write(dir, 'a.txt', 'a\n')
  await sh(dir, 'add', '-A')
  await sh(dir, 'commit', '-q', '-m', 'base')
  const repo = await G.repoOf(run, dir)
  write(dir, 'a.txt', 'changed\n')
  const s = await G.snapshot(run, repo, { session: 'mine', message: 'm', now })
  await G.setRef(run, repo, G.refOf('mine', 1), s.commit)
  await G.setRef(run, repo, G.refOf('mine', 2), s.commit)
  await G.setRef(run, repo, G.refOf('other', 1), s.commit)
  assert.ok(fs.existsSync(G.indexPath(repo, 'mine')))
  const removed = await G.prune(run, repo, { session: 'mine', now: Date.now(), keepMs: 3 * 86_400_000 })
  assert.equal(removed, 2)
  assert.deepEqual((await G.listRefs(run, repo)).map(r => r.ref), [G.refOf('other', 1)])
  assert.ok(!fs.existsSync(G.indexPath(repo, 'mine')))
  // Stale: everything older than keepMs, whichever session.
  assert.equal(await G.prune(run, repo, { session: null, now: Date.now() + 10 * 86_400_000, keepMs: 3 * 86_400_000 }), 1)
})

await check('no repository: repoOf answers null', async () => {
  const dir = fs.mkdtempSync(path.join(parent, 'shadow-undo-norepo-'))
  made.push(dir)
  assert.equal(await G.repoOf(run, dir), null)
})

if (bench > 0) {
  const dir = await fresh('bench')
  made.push(dir)
  const t0 = now()
  for (let i = 0; i < bench; i++) write(dir, `pkg${i % 200}/dir${i % 37}/file${i}.ts`, `export const v${i} = ${i}\n`)
  await sh(dir, 'add', '-A')
  await sh(dir, 'commit', '-q', '-m', 'base')
  console.log(`bench: ${bench} files committed in ${Math.round(now() - t0)} ms`)
  const repo = await G.repoOf(run, dir)
  const time = async (label, fn) => {
    const rows = []
    for (let i = 0; i < 5; i++) {
      await fn(i)
      const t = now()
      const s = await G.snapshot(run, repo, { session: 'bench', message: 'm', now })
      rows.push(Math.round(now() - t))
      assert.ok(s.tree)
    }
    rows.sort((a, b) => a - b)
    console.log(`bench: ${label}: median ${rows[2]} ms (min ${rows[0]}, max ${rows[4]})`)
  }
  await time('clean tree', () => {})
  await time('3 edited files', i => {
    for (let j = 0; j < 3; j++) write(dir, `pkg${j}/dir${j}/file${j}.ts`, `edit ${i}\n`)
  })
  await time('3 edited + 50 new files', i => {
    for (let j = 0; j < 50; j++) write(dir, `gen/out${j}.ts`, `gen ${i}\n`)
  })
  const st = now()
  await G.changedPaths(run, repo)
  console.log(`bench: git status alone ${Math.round(now() - st)} ms`)
}

for (const dir of made) fs.rmSync(dir, { recursive: true, force: true })
console.log(failed === 0 ? 'all checks pass' : `${failed} check(s) failed`)
process.exit(failed === 0 ? 0 : 1)

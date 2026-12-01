// Git plumbing for the shadow snapshots. Every call goes through a runner: $.process.run in the hooks module, execFile in the
// checks (tests/shadow-undo/check.mjs), so the same code is measured and tested against real throwaway repositories.
// Nothing here writes the user's index, HEAD, branch or stash: snapshots go through a temporary index
// (GIT_INDEX_FILE) inside the git dir and land on hidden refs under refs/gbt/snap/.

export type RunInit = { cwd?: string; env?: Record<string, string>; stdin?: string; timeoutMs?: number }
export type RunResult = { exitCode: number; stdout: string; stderr: string }
export type Run = (argv: readonly string[], init?: RunInit) => Promise<RunResult>

export type Repo = { root: string; gitDir: string; isWindows: boolean }

export type Snapshot = {
  commit: string
  tree: string
  // Paths `git status` reported changed (tracked and untracked, ignored left out).
  files: number
  ms: number
  skipped: Skipped
}

export type Change = { status: string; path: string }

export const REF_ROOT = 'refs/gbt/snap'
export const refOf = (session: string, n: number): string => `${REF_ROOT}/${safeName(session)}/${n}`
export const sessionPrefix = (session: string): string => `${REF_ROOT}/${safeName(session)}/`
export const safeName = (s: string): string => s.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'session'
export const indexPath = (repo: Repo, session: string): string => `${repo.gitDir}/gbt-snap-${safeName(session)}.index`

// Status never takes index.lock or refreshes the user's index; pathspecs are literal (a file named `*.ts` is that file).
const NO_LOCKS = { GIT_OPTIONAL_LOCKS: '0' }
const LITERAL = { GIT_LITERAL_PATHSPECS: '1' }
const AUTHOR = {
  GIT_AUTHOR_NAME: 'shadow-undo',
  GIT_AUTHOR_EMAIL: 'shadow-undo@localhost',
  GIT_COMMITTER_NAME: 'shadow-undo',
  GIT_COMMITTER_EMAIL: 'shadow-undo@localhost',
}

export class GitError extends Error {
  readonly exitCode: number
  constructor(args: readonly string[], exitCode: number, stderr: string) {
    super(`git ${args[0] ?? ''} exited ${exitCode}: ${stderr.trim().split('\n')[0] ?? ''}`)
    this.exitCode = exitCode
  }
}

export type GitOptions = { env?: Record<string, string>; stdin?: string; timeoutMs?: number; okCodes?: readonly number[] }

export const git = async (run: Run, cwd: string, args: readonly string[], o: GitOptions = {}): Promise<string> => {
  const init: RunInit = { cwd, env: { ...NO_LOCKS, ...o.env } }
  if (o.stdin !== undefined) init.stdin = o.stdin
  if (o.timeoutMs !== undefined) init.timeoutMs = o.timeoutMs
  const r = await run(['git', ...args], init)
  if (r.exitCode !== 0 && !(o.okCodes ?? []).includes(r.exitCode)) throw new GitError(args, r.exitCode, r.stderr)
  return r.stdout
}

const nul = (paths: readonly string[]): string => paths.join('\0') + '\0'

// The repository holding cwd, or null (no repository, a bare one, or cwd inside .git).
export const repoOf = async (run: Run, cwd: string): Promise<Repo | null> => {
  const r = await run(['git', 'rev-parse', '--show-toplevel', '--absolute-git-dir'], { cwd, env: NO_LOCKS })
  if (r.exitCode !== 0) return null
  const [root, gitDir] = r.stdout.trim().split(/\r?\n/)
  if (root === undefined || root === '' || gitDir === undefined || gitDir === '') return null
  return { root, gitDir, isWindows: /^[A-Za-z]:/.test(root) }
}

export type StatusEntry = { path: string; isMissing: boolean; isUntracked: boolean }

// `git status --porcelain=v1 -z --no-renames`: "XY path\0" per entry; ignored files are not listed. A path is
// missing from the work tree when Y is D, or X is D with Y blank (deleted and staged); untracked is "??".
export const parseStatus = (z: string): StatusEntry[] =>
  z
    .split('\0')
    .filter(entry => entry.length > 3)
    .map(entry => ({
      path: entry.slice(3),
      isMissing: entry[1] === 'D' || (entry[0] === 'D' && entry[1] === ' '),
      isUntracked: entry.startsWith('??'),
    }))

// Bytes of a file under the work tree (path relative to the root), or undefined when it cannot be told.
export type SizeOf = (path: string) => Promise<number | undefined>

// What a snapshot left out, by path (a snap back to the snapshot leaves them alone): the untracked files over the cap
// (`count` of them), the nested git repositories (`dir/`, as status names them) and the submodules with changes
// inside, which a snapshot holds only as their commit.
export type Skipped = { count: number; paths: string[]; nested?: string[]; submodules?: string[] }
// How many skipped paths a snapshot's note names.
export const SKIPPED_NAMED = 5

// Every path a snapshot left out; undefined (no record) is none.
export const leftOut = (s: Skipped | undefined): string[] =>
  s === undefined ? [] : [...s.paths, ...(s.nested ?? []), ...(s.submodules ?? [])]

// The changes that touch none of `keep` (a path, or a folder given with its trailing slash, and all under it).
export const untouched = (changes: readonly Change[], keep: readonly string[]): Change[] => {
  if (keep.length === 0) return [...changes]
  const set = new Set(keep.map(k => k.replace(/\/$/, '')))
  return changes.filter(c => {
    const parts = c.path.split('/')
    return !parts.some((_, i) => set.has(parts.slice(0, i + 1).join('/')))
  })
}

// The untracked paths over `maxBytes`, asked a few at a time. A size that cannot be told keeps the file in.
export const oversized = async (paths: readonly string[], maxBytes: number, sizeOf: SizeOf): Promise<Set<string>> => {
  const out = new Set<string>()
  for (let i = 0; i < paths.length; i += 32) {
    const batch = paths.slice(i, i + 32)
    const sizes = await Promise.all(batch.map(p => sizeOf(p).catch(() => undefined)))
    batch.forEach((p, k) => {
      const size = sizes[k]
      if (size !== undefined && size > maxBytes) out.add(p)
    })
  }
  return out
}

export const changedPaths = async (run: Run, repo: Repo, timeoutMs?: number): Promise<StatusEntry[]> =>
  parseStatus(
    await git(run, repo.root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'], {
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }),
  )

// The temporary index starts as HEAD's tree (read-tree primes the cache tree, so write-tree rehashes only what
// add touched); an unborn branch starts empty.
const seedIndex = async (run: Run, repo: Repo, env: Record<string, string>, from: string): Promise<void> => {
  const r = await run(['git', 'read-tree', from], { cwd: repo.root, env: { ...NO_LOCKS, ...env } })
  if (r.exitCode === 0) return
  await git(run, repo.root, ['read-tree', '--empty'], { env })
}

export type SnapshotOptions = {
  session: string
  message: string
  now: () => number | Promise<number>
  timeoutMs?: number
  // Skip the snapshot (throw TooManyFiles) past this many changed paths.
  maxFiles?: number
  // Leave out untracked files bigger than this many bytes (with sizeOf); absent or 0, no cap.
  maxFileBytes?: number
  sizeOf?: SizeOf
  // Whether a work-tree path is a folder: a tracked one is a submodule.
  isDir?: IsDir
}

export type IsDir = (path: string) => Promise<boolean>

// The paths that are folders, asked a few at a time. One that cannot be told is not.
const folders = async (paths: readonly string[], isDir: IsDir): Promise<string[]> => {
  const out: string[] = []
  for (let i = 0; i < paths.length; i += 32) {
    const batch = paths.slice(i, i + 32)
    const dirs = await Promise.all(batch.map(p => isDir(p).catch(() => false)))
    batch.forEach((p, k) => {
      if (dirs[k] === true) out.push(p)
    })
  }
  return out
}

export class TooManyFiles extends Error {
  readonly files: number
  constructor(files: number) {
    super(`${files} changed paths, over the limit`)
    this.files = files
  }
}

// The work tree as a tree object: HEAD's tree with every path `git status` reports changed added from disk, but an
// untracked file over maxFileBytes (a build output, a dump, a video) or a nested git repository, which are left out
// and named in `skipped`. A submodule with changes inside goes in as its commit alone, and is named there too. A
// snap back never touches a path either tree left out.
export const workTree = async (
  run: Run,
  repo: Repo,
  o: { session: string; timeoutMs?: number; maxFiles?: number; maxFileBytes?: number; sizeOf?: SizeOf; isDir?: IsDir },
): Promise<{ tree: string; files: number; skipped: Skipped }> => {
  const t = o.timeoutMs === undefined ? {} : { timeoutMs: o.timeoutMs }
  const env = { GIT_INDEX_FILE: indexPath(repo, o.session) }
  // Status reads the user's index, read-tree writes the temporary one: side by side, one git start saved.
  const [paths] = await Promise.all([changedPaths(run, repo, o.timeoutMs), seedIndex(run, repo, env, 'HEAD')])
  if (o.maxFiles !== undefined && paths.length > o.maxFiles) throw new TooManyFiles(paths.length)
  const none: Skipped = { count: 0, paths: [] }
  if (paths.length === 0) {
    const head = await git(run, repo.root, ['rev-parse', '-q', '--verify', 'HEAD^{tree}'], { ...t, okCodes: [1] })
    if (head.trim() !== '') return { tree: head.trim(), files: 0, skipped: none }
  }
  // With --untracked-files=all, status names a folder only when it is a repository of its own (`lib/`): git would
  // add it as a bare gitlink, or not at all, and never its files.
  const nested = paths.filter(p => p.isUntracked && p.path.endsWith('/')).map(p => p.path)
  const untracked = paths.filter(p => p.isUntracked && !p.isMissing && !p.path.endsWith('/')).map(p => p.path)
  const big =
    o.maxFileBytes !== undefined && o.maxFileBytes > 0 && o.sizeOf !== undefined && untracked.length > 0
      ? await oversized(untracked, o.maxFileBytes, o.sizeOf)
      : new Set<string>()
  // A tracked path that is a folder on disk is a submodule: the snapshot holds its commit, not what changed inside.
  const tracked = paths.filter(p => !p.isUntracked && !p.isMissing).map(p => p.path)
  const submodules = o.isDir !== undefined && tracked.length > 0 ? await folders(tracked, o.isDir) : []
  const skipped: Skipped = {
    count: big.size,
    paths: [...big],
    ...(nested.length > 0 ? { nested } : {}),
    ...(submodules.length > 0 ? { submodules } : {}),
  }
  const present = paths.filter(p => !p.isMissing && !big.has(p.path) && !nested.includes(p.path)).map(p => p.path)
  const missing = paths.filter(p => p.isMissing).map(p => p.path)
  if (present.length > 0) {
    // --ignore-errors: a file another program holds open (Windows) is left as HEAD has it, not a failed snapshot.
    await git(run, repo.root, ['add', '-A', '--ignore-errors', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      ...t,
      env: { ...env, ...LITERAL },
      stdin: nul(present),
      okCodes: [1],
    })
  }
  if (missing.length > 0) {
    // Gone from disk: out of the snapshot (add would refuse a path in neither HEAD nor the work tree).
    await git(run, repo.root, ['rm', '-q', '--cached', '--ignore-unmatch', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      ...t,
      env: { ...env, ...LITERAL },
      stdin: nul(missing),
    })
  }
  const tree = (await git(run, repo.root, ['write-tree'], { ...t, env })).trim()
  return { tree, files: paths.length, skipped }
}

// The line a snapshot carries about what it left out, or ''.
export const skippedNote = (s: Skipped, maxBytes: number): string => {
  const named = (paths: readonly string[], count: number): string => {
    const shown = paths.slice(0, SKIPPED_NAMED)
    return shown.join(', ') + (count > shown.length ? `, +${count - shown.length} more` : '')
  }
  const size = maxBytes >= 1_048_576 ? `${Math.round((maxBytes / 1_048_576) * 10) / 10} MB` : `${Math.round(maxBytes / 1024)} KB`
  const nested = s.nested ?? []
  const subs = s.submodules ?? []
  return [
    s.count > 0 ? `${s.count} untracked file${s.count === 1 ? '' : 's'} over ${size} left out (${named(s.paths, s.count)})` : '',
    nested.length > 0
      ? `${nested.length} nested git repositor${nested.length === 1 ? 'y' : 'ies'} left out (${named(nested, nested.length)})`
      : '',
    subs.length > 0
      ? `${subs.length} submodule${subs.length === 1 ? ' held as its commit' : 's held as their commits'} only, not the files changed inside (${named(subs, subs.length)})`
      : '',
  ]
    .filter(Boolean)
    .join('; ')
}

export const commitTree = async (run: Run, repo: Repo, tree: string, message: string): Promise<string> =>
  (await git(run, repo.root, ['commit-tree', tree], { env: AUTHOR, stdin: message })).trim()

export const setRef = async (run: Run, repo: Repo, ref: string, commit: string): Promise<void> => {
  await git(run, repo.root, ['update-ref', ref, commit])
}

// One snapshot: the work tree's tree, a commit holding it (message: the command that follows), no ref yet.
export const snapshot = async (run: Run, repo: Repo, o: SnapshotOptions): Promise<Snapshot> => {
  const started = await o.now()
  const { tree, files, skipped } = await workTree(run, repo, o)
  const note = skippedNote(skipped, o.maxFileBytes ?? 0)
  const commit = await commitTree(run, repo, tree, note === '' ? o.message : `${o.message}\n\n${note}`)
  return { commit, tree, files, ms: Math.round((await o.now()) - started), skipped }
}

const parseNameStatus = (z: string): Change[] => {
  const parts = z.split('\0').filter(p => p !== '')
  const out: Change[] = []
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ status: parts[i] ?? '', path: parts[i + 1] ?? '' })
  return out
}

// What changes when the work tree goes from `from` to `to`: A (comes back), D (goes away), M or T (reverts).
export const changesBetween = async (run: Run, repo: Repo, from: string, to: string): Promise<Change[]> =>
  parseNameStatus(await git(run, repo.root, ['diff-tree', '-r', '--no-renames', '-z', '--name-status', from, to]))

export const diffStat = async (run: Run, repo: Repo, from: string, to: string): Promise<string> =>
  (await git(run, repo.root, ['diff', '--no-color', '--no-renames', '--stat=120,80', from, to])).trimEnd()

// Puts the work tree back to `target`'s tree for every path that differs from `current` (the tree just taken of
// the work tree). The temporary index holds `current`, so `rm` and `checkout` write the work tree and that index
// alone; ignored files, unchanged paths and the paths in `keep` (what either snapshot left out) are never touched.
export const restore = async (
  run: Run,
  repo: Repo,
  o: { session: string; current: string; target: string; keep?: readonly string[] },
): Promise<Change[]> => {
  const env = { GIT_INDEX_FILE: indexPath(repo, o.session) }
  const changes = untouched(await changesBetween(run, repo, o.current, o.target), o.keep ?? [])
  if (changes.length === 0) return changes
  await git(run, repo.root, ['read-tree', o.current], { env })
  const gone = changes.filter(c => c.status === 'D').map(c => c.path)
  const back = changes.filter(c => c.status !== 'D').map(c => c.path)
  if (gone.length > 0) {
    await git(run, repo.root, ['rm', '-q', '-f', '--ignore-unmatch', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      env: { ...env, ...LITERAL },
      stdin: nul(gone),
    })
  }
  if (back.length > 0) {
    await git(run, repo.root, ['checkout', '-f', o.target, '--pathspec-from-file=-', '--pathspec-file-nul'], {
      env: { ...env, ...LITERAL },
      stdin: nul(back),
    })
  }
  return changes
}

export type RefRow = { ref: string; commit: string; at: number }

export const listRefs = async (run: Run, repo: Repo, prefix: string = `${REF_ROOT}/`): Promise<RefRow[]> =>
  (await git(run, repo.root, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(committerdate:unix)', prefix]))
    .split(/\r?\n/)
    .filter(line => line !== '')
    .map(line => {
      const [ref = '', commit = '', at = '0'] = line.split('\0')
      return { ref, commit, at: Number(at) * 1000 }
    })

export const deleteRefs = async (run: Run, repo: Repo, refs: readonly string[]): Promise<void> => {
  if (refs.length === 0) return
  await git(run, repo.root, ['update-ref', '--stdin'], { stdin: refs.map(r => `delete ${r}\n`).join('') })
}

// The temporary index of a session, removed at its end ($.fs has no delete).
export const removeFile = async (run: Run, repo: Repo, path: string): Promise<void> => {
  const argv = repo.isWindows ? ['cmd', '/d', '/c', 'del', '/f', '/q', path.replace(/\//g, '\\')] : ['rm', '-f', path]
  await run(argv, { cwd: repo.root })
}

// Session end: this session's refs and its temporary index. Other sessions' refs older than keepMs go too
// (a session that crashed never reached its own end).
export const prune = async (
  run: Run,
  repo: Repo,
  o: { session: string | null; now: number; keepMs: number },
): Promise<number> => {
  const rows = await listRefs(run, repo)
  const own = o.session === null ? null : sessionPrefix(o.session)
  const doomed = rows.filter(r => (own !== null && r.ref.startsWith(own)) || o.now - r.at > o.keepMs).map(r => r.ref)
  await deleteRefs(run, repo, doomed)
  if (o.session !== null) await removeFile(run, repo, indexPath(repo, o.session))
  return doomed.length
}

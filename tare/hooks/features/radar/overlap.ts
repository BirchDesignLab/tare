// radar's branch-overlap early warning. On radar's git tick, at most every 10 minutes: the repo's other worktrees, and
// for each the file names its branch changed against the base plus its uncommitted names. The first Edit or Write here
// on one of those files gets one line naming the branch and the worktree, once per file per session.
//
// What it cannot see: file names only, never hunks, so an overlap is a prompt to look, not a conflict. A branch with no
// worktree is not read, nor a detached or missing one. Every git call has 5 s; a failure leaves the last map standing.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { slash } from '../../shared/slash'

export const OVERLAP_MS = 10 * 60_000
/** The first read waits this long after the start, behind radar's own first reads. */
export const OVERLAP_FIRST_MS = 60_000
const MAX_TREES = 12
const GIT_MS = 5_000
const MAX_TOLD = 500
const FALLBACK_BASES = ['origin/HEAD', 'main', 'master']

export type Worktree = { path: string; branch: string | null; bare: boolean; prunable: boolean }
type Where = { branch: string; tree: string }

/** `git worktree list --porcelain`: each worktree's path and branch (null when detached). */
export const parseWorktrees = (out: string): Worktree[] => {
  const trees: Worktree[] = []
  let t: Worktree | undefined
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      t = { path: line.slice(9), branch: null, bare: false, prunable: false }
      trees.push(t)
    } else if (t === undefined) continue
    else if (line.startsWith('branch ')) t.branch = line.slice(7).replace(/^refs\/heads\//, '')
    else if (line === 'bare') t.bare = true
    else if (line.startsWith('prunable')) t.prunable = true
  }
  return trees
}

/** `git status --porcelain -z`: every name it lists, both sides of a rename or copy. */
export const parseDirtyZ = (out: string): string[] => {
  const parts = out.split('\0')
  const names: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i] ?? ''
    if (p.length < 4) continue
    names.push(p.slice(3))
    if (/[RC]/.test(p.slice(0, 2)) && (parts[i + 1] ?? '') !== '') names.push(parts[++i] ?? '')
  }
  return names
}

const keyOf = (p: string): string => slash(p).toLowerCase()

/** A file's path from the work tree's top, as written; null when it is not under it. */
const relTo = (top: string, file: string): string | null => {
  const t = `${keyOf(top)}/`
  return keyOf(file).startsWith(t) ? slash(file).slice(t.length) : null
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

// This load's view. A failed read keeps the last one.
let map = new Map<string, Where[]>()
let own = new Set<string>()
let top = ''
let base = ''
let baseTried = ''
let trees = 0
let readAt = 0
let nextAt = Number.POSITIVE_INFINITY
let running = false

/** A load starts over; the first read comes `firstAt` (clock ms), set by radar's start. */
export const resetOverlap = (firstAt = Number.POSITIVE_INFINITY): void => {
  map = new Map()
  own = new Set()
  top = ''
  base = ''
  baseTried = ''
  trees = 0
  readAt = 0
  nextAt = firstAt
  running = false
}

export const overlapDue = (now: number): boolean => !running && now >= nextAt

async function git($: EngineInterface, args: readonly string[]): Promise<string | null> {
  try {
    const ran = await $.process.run(['git', '--no-optional-locks', '-c', 'core.quotePath=false', ...args], { timeoutMs: GIT_MS })
    return ran.exitCode === 0 ? ran.stdout : null
  } catch {
    return null
  }
}

async function findBase($: EngineInterface, set: string): Promise<string> {
  for (const ref of set !== '' ? [set] : FALLBACK_BASES) {
    if ((await git($, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) !== null) return ref
  }
  return ''
}

/** What a worktree's branch changed against the base, and its uncommitted names, repo-relative. */
async function namesOf($: EngineInterface, dir: string, ref: string): Promise<string[]> {
  const [diff, dirty] = await Promise.all([
    git($, ['-C', dir, 'diff', '--name-only', `${base}...${ref}`]),
    git($, ['-C', dir, 'status', '--porcelain', '-z', '--untracked-files=all']),
  ])
  return [...(diff ?? '').split(/\r?\n/).filter(Boolean), ...parseDirtyZ(dirty ?? '')]
}

/** One read of the other worktrees (radar's tick fires it and does not wait). */
export async function refreshOverlap($: EngineInterface, baseOption: string): Promise<void> {
  if (running) return
  running = true
  try {
    const now = await $.clock.now()
    nextAt = now + OVERLAP_MS
    const here = await git($, ['rev-parse', '--show-toplevel'])
    const list = here === null ? null : await git($, ['worktree', 'list', '--porcelain'])
    if (here === null || list === null) return
    top = slash(here.trim())
    baseTried = baseOption !== '' ? baseOption : FALLBACK_BASES.join(', ')
    base = await findBase($, baseOption)
    const next = new Map<string, Where[]>()
    const mine = new Set<string>()
    if (base !== '') {
      const others = parseWorktrees(list)
        .filter(t => !t.bare && !t.prunable && t.branch !== null && keyOf(t.path) !== keyOf(top))
        .slice(0, MAX_TREES)
      for (const name of await namesOf($, top, 'HEAD')) mine.add(name.toLowerCase())
      for (const t of others) {
        const where = { branch: t.branch ?? '', tree: slash(t.path) }
        for (const name of new Set((await namesOf($, t.path, where.branch)).map(n => n.toLowerCase()))) next.set(name, [...(next.get(name) ?? []), where])
      }
      trees = others.length
    }
    map = next
    own = mine
    readAt = now
  } finally {
    running = false
  }
}

const toldAtom = atom({ plugin: 'tare', key: 'radarOverlapTold' } as const, [] as string[])

/** The line for an Edit or Write on `file`, the first time it is in another worktree's set; null otherwise. */
export async function overlapLine($: EngineInterface, file: unknown): Promise<string | null> {
  if (typeof file !== 'string' || map.size === 0 || top === '') return null
  const rel = relTo(top, file)
  const where = rel === null ? undefined : map.get(rel.toLowerCase())
  if (rel === null || where === undefined) return null
  const key = rel.toLowerCase()
  if ((await read($, toldAtom)).includes(key)) return null
  await update($, toldAtom, t => [...t, key].slice(-MAX_TOLD))
  const named = where.slice(0, 2).map(w => `${w.branch} (worktree ${w.tree})`).join(' and ')
  const more = where.length > 2 ? ` and ${plural(where.length - 2, 'other', 'others')}` : ''
  return (
    `radar: ${rel} is also changed on ${named}${more}, against ${base}. radar compares file names only, not hunks: ` +
    'look at that change before building on this file.'
  )
}

/** A /clear is a new session: it hears of every overlap again. */
export async function forgetOverlapTold($: EngineInterface): Promise<void> {
  await update($, toldAtom, () => [])
}

/** `/radar`'s overlap line. */
export const overlapReport = (age: (from: number) => string): string => {
  if (readAt === 0) return 'Overlap: other worktrees not read yet (a minute after the start, then every 10 minutes).'
  if (base === '') return `Overlap: no base branch (${baseTried}); quiet.`
  const n = [...own].filter(k => map.has(k)).length
  return (
    `Overlap: ${plural(n, 'file changed here is', 'files changed here are')} also changed in another worktree ` +
    `(${plural(trees, 'worktree', 'worktrees')} read against ${base} ${age(readAt)}; file names only).`
  )
}

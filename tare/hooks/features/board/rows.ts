// board's pure parts: a session's file as posts, the merge, the filters, the lines the model and the person read, the
// Markdown export and the `files` globs. Tested without the engine.

import { slash } from '../../shared/slash'
import type { BoardPost, BoardView } from './state'

export const KINDS = ['status', 'ask', 'ruling', 'done', 'note'] as const
export type Kind = (typeof KINDS)[number]
export const MAX_TEXT = 2000
export const MAX_LIMIT = 100

export const isKind = (v: unknown): v is Kind => typeof v === 'string' && (KINDS as readonly string[]).includes(v)

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** One line as a post, or null: a torn last line, junk, or an unknown kind is skipped. */
const parseLine = (line: string): BoardPost | null => {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(line) as Record<string, unknown>
  } catch {
    return null
  }
  if (typeof o !== 'object' || o === null || !isNum(o.at) || typeof o.sessionId !== 'string' || !isKind(o.kind) || typeof o.text !== 'string') return null
  return {
    at: o.at,
    sessionId: o.sessionId,
    label: typeof o.label === 'string' ? o.label : '',
    ...(typeof o.branch === 'string' ? { branch: o.branch } : {}),
    kind: o.kind,
    text: o.text.slice(0, MAX_TEXT),
  }
}

/** A session's file as posts, in file order. */
export const parsePosts = (text: string): BoardPost[] =>
  text
    .split(/\r?\n/)
    .filter(l => l.trim() !== '')
    .map(parseLine)
    .filter((p): p is BoardPost => p !== null)

/** Every session's posts as one list, oldest first (stable for equal times). */
export const merge = (lists: readonly (readonly BoardPost[])[]): BoardPost[] => lists.flat().sort((a, b) => a.at - b.at)

/** The newest `limit` posts that pass the filters, oldest first. */
export const selectPosts = (posts: readonly BoardPost[], o: { now: number; sinceMinutes?: number; kind?: Kind; limit: number }): BoardPost[] => {
  const since = o.sinceMinutes !== undefined && o.sinceMinutes > 0 ? o.now - o.sinceMinutes * 60_000 : -Infinity
  const kept = posts.filter(p => p.at >= since && (o.kind === undefined || p.kind === o.kind))
  return kept.slice(Math.max(0, kept.length - Math.min(Math.max(Math.round(o.limit), 1), MAX_LIMIT)))
}

export const ago = (ms: number): string => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  if (m < 60) return `${m}m`
  return m < 48 * 60 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
}

const who = (p: BoardPost, self?: string): string => `${p.sessionId === self ? 'this session' : p.label || p.sessionId.slice(0, 8)}${p.branch === undefined ? '' : ` (${p.branch})`}`

/** One post as a line: `[12m ago] ruling · lane a (lane-a): text`. */
export const postLine = (p: BoardPost, now: number, self?: string): string => `[${ago(now - p.at)} ago] ${p.kind} · ${who(p, self)}: ${p.text}`

/** board_read's answer: the posts oldest first, or what was looked at when there are none. */
export const readText = (posts: readonly BoardPost[], now: number, self: string, total: number): string =>
  posts.length === 0
    ? `No posts match (${total} on this repository's board).`
    : [`${posts.length} of ${total} posts, oldest first:`, ...posts.map(p => postLine(p, now, self))].join('\n')

const TITLES: Readonly<Record<Kind, string>> = { ruling: 'Rulings', ask: 'Asks', status: 'Status', done: 'Done', note: 'Notes' }
const ORDER: readonly Kind[] = ['ruling', 'ask', 'status', 'done', 'note']

const stamp = (at: number, tzOffset: number): string => new Date(at - tzOffset * 60_000).toISOString().slice(0, 16).replace('T', ' ')

/** The board as Markdown for a person: a section per kind, rulings first, newest first within each. */
export const markdownOf = (posts: readonly BoardPost[], repo: string, tzOffset: number): string => {
  const out = [`# Board: ${repo}`, '', `${posts.length} posts. Times are local.`]
  for (const kind of ORDER) {
    const mine = posts.filter(p => p.kind === kind).sort((a, b) => b.at - a.at)
    if (mine.length === 0) continue
    out.push('', `## ${TITLES[kind]}`, '')
    for (const p of mine) out.push(`- **${stamp(p.at, tzOffset)}** ${who(p)}: ${p.text.replace(/\s*\n\s*/g, ' ')}`)
  }
  return `${out.join('\n')}\n`
}

/** `files` as globs: comma or newline separated, blanks dropped. */
export const splitGlobs = (s: unknown): string[] =>
  typeof s === 'string'
    ? s
        .split(/[,\n]/)
        .map(g => g.trim())
        .filter(Boolean)
    : []

/** A glob as a regex: `**` spans folders, `*` and `?` stay in one. Case is ignored (Windows first). */
const regexOf = (glob: string): RegExp => {
  let src = ''
  const g = slash(glob).replace(/^\.\//, '')
  for (let i = 0; i < g.length; i++) {
    const c = g[i] ?? ''
    if (c === '*' && g[i + 1] === '*') {
      src += g[i + 2] === '/' ? '(?:.*/)?' : '.*'
      i += g[i + 2] === '/' ? 2 : 1
    } else if (c === '*') src += '[^/]*'
    else if (c === '?') src += '[^/]'
    else src += /[.+^$()|[\]\\{}]/.test(c) ? `\\${c}` : c
  }
  return new RegExp(`^${src}$`, 'i')
}

/** Does any glob list the file? Relative to the session's folder; a glob with no slash matches the file name anywhere. */
export const isListed = (globs: readonly string[], root: string, file: string): boolean => {
  if (globs.length === 0 || typeof file !== 'string' || file === '') return false
  const base = `${slash(root).toLowerCase()}/`
  const full = slash(file)
  const rel = full.toLowerCase().startsWith(base) ? full.slice(base.length) : full
  const name = rel.slice(rel.lastIndexOf('/') + 1)
  return globs.some(g => regexOf(g).test(slash(g).includes('/') ? rel : name))
}

/** How many rows the pane needs. */
export const paneRows = (v: BoardView): number => Math.min(40, Math.max(8, 5 + v.posts.length * 2))

/** The demo's sample: a manager and two lanes on one repository. */
export const sampleView = (now: number): BoardView => {
  const p = (min: number, sessionId: string, label: string, branch: string, kind: Kind, text: string): BoardPost => ({ at: now - min * 60_000, sessionId, label, branch, kind, text })
  return {
    at: now,
    repo: 'demo',
    filter: '',
    posts: [
      p(42, 'demo-m', 'manager', 'main', 'status', 'Wave 2 started: lanes K and L briefed.'),
      p(30, 'demo-k', 'lane K', 'w2-k', 'ask', 'Cap each session file, or keep it append-only?'),
      p(28, 'demo-m', 'manager', 'main', 'ruling', 'Append-only. Note the rewrite cost under Limits.'),
      p(9, 'demo-l', 'lane L', 'w2-l', 'status', 'Rulings command done; tests green.'),
      p(2, 'demo-k', 'lane K', 'w2-k', 'done', 'Board built; head pushed for review.'),
    ],
  }
}

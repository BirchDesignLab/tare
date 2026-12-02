// turf's pure parts: settings, paths relative to the work tree, which peer touched what, and the lines it says.

import { isLive, samePath } from '../../shared/peers'
import type { Peer } from '../../shared/peers'
import { slash } from '../../shared/slash'
import type { GitRisk } from './git'

export type Mode = 'note' | 'ask' | 'off'
export type Config = { edits: Mode; git: Mode; windowMs: number }
/** A peer's recent touch of one path. */
export type Hit = { peer: Peer; rel: string; at: number; more: number }

/** Paths kept in this session's pub.turf.touched, newest last. */
export const MAX_TOUCHED = 300

const modeOf = (v: unknown): Mode => (v === 'ask' || v === 'off' ? v : 'note')

export const configOf = (options: Record<string, unknown>): Config => {
  const m = typeof options.minutes === 'number' && Number.isFinite(options.minutes) && options.minutes > 0 ? options.minutes : 15
  return { edits: modeOf(options.edits), git: modeOf(options.git), windowMs: Math.min(m, 1440) * 60_000 }
}

/** `file` relative to `tree` with forward slashes, or undefined when it lies outside. Case-insensitive (Windows). */
export const relPath = (tree: string, file: string): string | undefined => {
  const t = slash(tree)
  const f = slash(file)
  if (f.length <= t.length + 1 || !samePath(f.slice(0, t.length), t) || f[t.length] !== '/') return undefined
  return f.slice(t.length + 1)
}

/** Whether `dir` is the tree itself or a folder inside it. Case-insensitive (Windows). */
export const inTree = (tree: string, dir: string): boolean => samePath(slash(dir).replace(/\/+$/, ''), slash(tree).replace(/\/+$/, '')) || relPath(tree, dir) !== undefined

/** `a/./b/../c` to `a/c`; a Git Bash `/c/...` to `C:/...`. */
const normalize = (p: string): string => {
  const drive = /^\/([A-Za-z])(\/|$)/.exec(p)
  const s = drive !== null ? `${(drive[1] ?? '').toUpperCase()}:/${p.slice(drive[0].length)}` : p
  const out: string[] = []
  for (const part of s.split('/')) {
    if (part === '.' || (part === '' && out.length > 0)) continue
    if (part === '..' && out.length > 1) out.pop()
    else out.push(part)
  }
  return out.join('/')
}

const isAbsolute = (p: string): boolean => /^(?:[A-Za-z]:\/|\/)/.test(p)

/** The links of a command line, split at `&&`, `;` and `||` outside quotes. */
const links = (command: string): string[] => {
  const out: string[] = []
  let cur = ''
  let quote = ''
  for (let i = 0; i < command.length; i++) {
    const c = command[i] ?? ''
    if (quote !== '') {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") {
      quote = c
    } else if (c === ';' || ((c === '&' || c === '|') && command[i + 1] === c)) {
      out.push(cur)
      cur = ''
      if (c !== ';') i++
      continue
    }
    cur += c
  }
  out.push(cur)
  return out
}

const CD = /^\s*(?:cd(?:\s+\/d)?|pushd|Set-Location(?:\s+-(?:Literal)?Path)?|sl)\s+(["']?)([^"';&|]+?)\1\s*$/i
const GIT = /(?:^|[\s(])git(?:\.exe)?(?:\s|$)/i
const GIT_C = /(?:^|[\s(])git\s+-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/

/**
 * The folder a shell command's git runs in, when it is not the session's: the last `cd`, `pushd` or `Set-Location`
 * before the first git word (links split at `&&`, `;` or `||`), or that git command's own `-C <dir>`; resolved against
 * `cwd`. With no git word, only a leading run of directory changes counts. Null: none named, the session's folder.
 * A command that works in another repository says nothing about this tree's peers.
 */
export const shellDir = (command: string, cwd: string): string | null => {
  const chain = links(command)
  const hasGit = chain.some(l => GIT.test(l))
  const into = (from: string, raw: string): string => {
    const dir = slash(raw.trim())
    return normalize(isAbsolute(dir) ? dir : `${from.replace(/\/+$/, '')}/${dir}`)
  }
  let dir: string | null = null
  for (const link of chain) {
    const from = dir ?? slash(cwd)
    const cd = CD.exec(link)?.[2]
    if (cd !== undefined && cd.trim() !== '') {
      dir = into(from, cd)
    } else if (GIT.test(link)) {
      const c = GIT_C.exec(link)
      const raw = c?.[1] ?? c?.[2] ?? c?.[3]
      return raw === undefined || raw.trim() === '' ? dir : into(from, raw)
    } else if (!hasGit) break
  }
  return dir
}

/** The map with `rel` touched at `at` and moved last; past `max` paths the oldest go. */
export const touch = (map: Readonly<Record<string, number>>, rel: string, at: number, max = MAX_TOUCHED): Record<string, number> => {
  const entries = Object.entries(map).filter(([k]) => k !== rel)
  entries.push([rel, at])
  return Object.fromEntries(entries.slice(-max))
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether a command line names `rel` as a whole path (slashes either way, any case, quoted or bare). */
export const namesPath = (command: string, rel: string): boolean =>
  new RegExp(`(^|[\\s"'=(:])(\\./)?${escape(rel.toLowerCase())}($|[\\s"';|&)>])`).test(slash(command).toLowerCase())

/** A peer's published touches; anything malformed reads as none. */
export const touchedOf = (p: Peer): Record<string, number> => {
  const t = (p.pub.turf as { touched?: unknown } | undefined)?.touched
  if (typeof t !== 'object' || t === null || Array.isArray(t)) return {}
  return Object.fromEntries(Object.entries(t as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number'))
}

/** The live peers working in this tree, the most recently seen first. */
export const treePeers = (peers: readonly Peer[], tree: string, now: number): Peer[] =>
  peers.filter(p => isLive(p, now) && p.tree !== null && samePath(p.tree, tree)).sort((a, b) => b.aliveAt - a.aliveAt)

/** The newest recent touch among `here` of a path `match` accepts, and how many other peers touched it too. */
export const findHit = (here: readonly Peer[], now: number, windowMs: number, match: (rel: string) => boolean): Hit | undefined => {
  const hits: Hit[] = []
  for (const peer of here) {
    let best: Hit | undefined
    for (const [rel, at] of Object.entries(touchedOf(peer))) {
      if (now - at <= windowMs && at <= now + 60_000 && match(rel) && (best === undefined || at > best.at)) best = { peer, rel, at, more: 0 }
    }
    if (best !== undefined) hits.push(best)
  }
  hits.sort((a, b) => b.at - a.at)
  const first = hits[0]
  return first === undefined ? undefined : { ...first, more: hits.length - 1 }
}

/** How a note names a peer: its label, else its branch, else its id. */
export const nameOf = (p: Peer): string => {
  if (p.label !== '') return `the session "${p.label}"${p.branch === undefined ? '' : ` (${p.branch})`}`
  return p.branch === undefined ? `session ${p.sessionId.slice(0, 8)}` : `the session on ${p.branch}`
}

const ago = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000))
  return m < 1 ? 'under a minute ago' : `${m}m ago`
}

const others = (n: number): string => (n === 0 ? '' : ` (and ${n} other${n === 1 ? '' : 's'})`)

const touched = (h: Hit, now: number): string => `${nameOf(h.peer)}${others(h.more)} touched ${h.rel} ${ago(now - h.at)} in this work tree`

export const pathNote = (h: Hit, now: number): string => `turf: ${touched(h, now)}: re-read it before building on it.`
export const pathQuestion = (h: Hit, now: number): string => `turf: ${touched(h, now)}. Change it anyway?`
export const pathSkipped = (h: Hit, now: number): string => `turf: the user chose Skip: ${touched(h, now)}. Re-read it; ask the user before changing it.`
export const pathNobody = (h: Hit, now: number, isShell: boolean): string =>
  `turf: ${touched(h, now)}, and nobody is here to ask (turfEdits is ask). ${isShell ? 'Re-read it; end the command with # turf-ok to run it once.' : 'Re-read it; a second try on it this turn runs.'}`

const live = (g: GitRisk, peer: Peer, more: number): string => `${g.cmd} ${g.what}: ${nameOf(peer)}${others(more)} is live in this work tree`

export const gitNote = (g: GitRisk, peer: Peer, more: number): string => `turf: ${live(g, peer, more)}. Check with it before relying on the result.`
export const gitQuestion = (g: GitRisk, peer: Peer, more: number): string => `turf: ${live(g, peer, more)}. Run it?`
export const gitRefused = (g: GitRisk, peer: Peer, more: number): string => `turf: the user chose Don't run: ${live(g, peer, more)}. Leave it, or ask the user.`
export const gitNobody = (g: GitRisk, peer: Peer, more: number): string =>
  `turf: ${live(g, peer, more)}, and nobody is here to ask (turfGit is ask). Leave it, or end the command with # turf-ok to run it once.`

export const answered = (pick: string): string => `turf: the user answered instead: "${pick}". Follow that.`
export const hereText = (n: number): string | undefined => (n === 0 ? undefined : `${n} peer${n === 1 ? '' : 's'} here`)

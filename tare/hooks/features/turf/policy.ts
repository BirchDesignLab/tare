// turf's pure parts: settings, paths relative to the work tree, which peer touched what, and the lines it says.

import { isLive } from '../../shared/peers'
import type { Peer } from '../../shared/peers'
import { slash } from '../../shared/slash'
import { gitPiece, links } from './git'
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

export type Platform = 'windows' | 'macos' | 'linux' | 'wsl' | 'unknown'
export const platformOf = (cwd: string): Platform => (/^[A-Za-z]:[\\/]|^\\\\/.test(cwd) ? 'windows' : 'unknown')

/** Keep the spelling for git and display, including case. Only Git Bash uses /c/ for a drive. */
export const normalize = (path: string, platform: Platform): string => {
  const p = slash(path)
  const drive = platform === 'windows' ? /^\/([A-Za-z])(?:\/|$)/.exec(p) : null
  const s = drive === null ? p : (drive[1] ?? '').toUpperCase() + ':/' + p.slice(drive[0].length)
  const root = /^(?:[A-Za-z]:(?:\/|$)|\/\/?)/.exec(s)?.[0] ?? ''
  const out: string[] = []
  for (const part of s.slice(root.length).split('/')) {
    if (part === '.' || part === '') continue
    if (part === '..' && out.length && out.at(-1) !== '..') out.pop()
    else if (part !== '..' || !root) out.push(part)
  }
  return /^[A-Za-z]:$/.test(root) ? root + '/' : root + out.join('/')
}

const fold = (platform: Platform): boolean => platform === 'windows' || platform === 'macos'
export const canonical = (path: string, platform: Platform): string => {
  const p = slash(normalize(path, platform))
  return fold(platform) ? p.toLowerCase() : p
}

export const relPath = (tree: string, file: string, platform = platformOf(tree)): string | undefined => {
  const root = canonical(tree, platform).replace(/\/$/, '') + '/'
  return canonical(file, platform).startsWith(root) ? normalize(file, platform).slice(root.length) || undefined : undefined
}

export const inTree = (tree: string, dir: string, platform = platformOf(tree)): boolean =>
  canonical(tree, platform) === canonical(dir, platform) || relPath(tree, dir, platform) !== undefined

const CD = /^\s*(?:cd(?:\s+\/d)?|pushd|Set-Location(?:\s+-(?:Literal)?Path)?|sl)\s+(["']?)([^"';&|]+?)\1\s*$/i

/** cd persists across links, git -C only applies to its own invocation. */
export const shellSteps = (command: string, cwd: string, platform = platformOf(cwd)) => {
  const into = (from: string | null, raw: string): string => {
    const dir = slash(raw.trim())
    return normalize(/^(?:[A-Za-z]:|\/)/.test(dir) ? dir : slash(from ?? cwd).replace(/\/$/, '') + '/' + dir, platform)
  }
  let dir: string | null = null
  return links(command).map(piece => {
    const cd = CD.exec(piece)?.[2]
    if (cd !== undefined) dir = into(dir, cd)
    const git = gitPiece(piece)
    const at = git === undefined ? dir : git.dirs.reduce<string | null>(into, dir)
    return { piece, dir: at, git, cd }
  })
}

/** Directory of the first git invocation, or the leading directory changes for a non-git chain. */
export const shellDir = (command: string, cwd: string): string | null => {
  const steps = shellSteps(command, cwd)
  const first = steps.find(s => s.git !== undefined) ?? steps.find(s => s.cd === undefined) ?? steps.at(-1)
  return first?.dir ?? null
}

/** The map with `rel` touched at `at` and moved last; past `max` paths the oldest go. */
export const touch = (map: Readonly<Record<string, number>>, rel: string, at: number, max = MAX_TOUCHED, platform: Platform = 'unknown'): Record<string, number> => {
  const key = canonical(rel, platform)
  const entries = Object.entries(map).filter(([k]) => canonical(k, platform) !== key)
  entries.push([rel, at])
  return Object.fromEntries(entries.slice(-max))
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A whole path, quoted or bare. */
export const namesPath = (command: string, rel: string, platform: Platform = 'unknown'): boolean =>
  new RegExp(`(^|[\\s"'=(:])(\\./)?${escape(canonical(rel, platform))}($|[\\s"';|&)>])`, fold(platform) ? 'i' : '').test(slash(command))

/** A peer's published touches; anything malformed reads as none. */
export const touchedOf = (p: Peer): Record<string, number> => {
  const t = (p.pub.turf as { touched?: unknown } | undefined)?.touched
  if (typeof t !== 'object' || t === null || Array.isArray(t)) return {}
  return Object.fromEntries(Object.entries(t as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number'))
}

/** The live peers working in this tree, the most recently seen first. */
export const treePeers = (peers: readonly Peer[], tree: string, now: number, platform = platformOf(tree)): Peer[] => {
  const root = canonical(tree, platform)
  return peers.filter(p => isLive(p, now) && p.tree !== null && canonical(p.tree, platform) === root).sort((a, b) => b.aliveAt - a.aliveAt)
}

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

/** How long a `/turf allow` pass lasts. */
export const PASS_MS = 2 * 60_000
const PASS_MIN = PASS_MS / 60_000
const AT_RISK_MAX = 8

/** What a peer touched within the window, newest first: the files a git command could take. */
export const atRisk = (peer: Peer, now: number, windowMs: number): string[] =>
  Object.entries(touchedOf(peer))
    .filter(([, at]) => now - at <= windowMs && at <= now + 60_000)
    .sort((a, b) => b[1] - a[1])
    .map(([rel]) => rel)

const filesText = (files: readonly string[]): string => {
  if (files.length === 0) return 'It has recorded no recent edit, but may hold uncommitted work turf cannot see'
  const shown = files.slice(0, AT_RISK_MAX).join(', ')
  return `Files at risk: ${shown}${files.length > AT_RISK_MAX ? ` and ${files.length - AT_RISK_MAX} more` : ''}`
}

/** The desktop app answers an ask unseen, so with turfGit ask there the call is refused, the model told to ask in chat. */
export const gitBlocked = (g: GitRisk, peer: Peer, more: number, files: readonly string[]): string =>
  `turf: BLOCKED, nobody was asked. ${live(g, peer, more)}. ${filesText(files)}. ` +
  `Stop and ask the user in chat whether ${g.cmd} may run; do not retry it, and do not work around this block (another git form, another shell, a script, a comment on the command). ` +
  `If the user agrees they type /turf allow themselves (you cannot): that lets the next such command through once, for ${PASS_MIN} minutes. Then run it again.`

export const passGranted = (): string =>
  `turf: pass granted. The next git command turf would block runs, once, within ${PASS_MIN} minutes. Ask Claude to run it again.`
export const passNotNeeded = (why: string): string => `turf: no pass needed: ${why}.`
export const passPeopleOnly = (): string => 'turf: only you can grant a pass: type /turf allow yourself. Nothing granted.'
export const passUsage = (held: boolean): string =>
  `turf: /turf allow lets the next git command turf blocked run, once, within ${PASS_MIN} minutes. ${held ? 'A pass is held now.' : 'No pass is held.'}`

export const answered = (pick: string): string => `turf: the user answered instead: "${pick}". Follow that.`
export const hereText = (n: number): string | undefined => (n === 0 ? undefined : `${n} peer${n === 1 ? '' : 's'} here`)

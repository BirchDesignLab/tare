// Presence: each session writes one small file of its own; any feature reads the others'. Written by the sessions
// feature (features/sessions), read by whoever wants peers (turf, board, radar). One writer per file, readers merge.
//
// <config>/tare/sessions/<YYYY-MM>/<session id>.json, the month (UTC) of the writer's process start. Readers take this
// month and last, the newest aliveAt per id. Nothing is pruned.

import type { EngineInterface } from 'claude-code'

import { dataDir } from './paths'
import { slash } from './slash'

type Env = Pick<EngineInterface, 'env'>
type Reader = Pick<EngineInterface, 'env' | 'fs' | 'session' | 'clock'>

export type Peer = {
  v: 1
  sessionId: string
  startedAt: number
  aliveAt: number
  endedAt?: number
  endReason?: string
  cwd: string
  /** git --show-toplevel: the work tree, differs per worktree. */
  tree: string | null
  /** $.session.repo().root: the main root, the same for all worktrees. */
  repo: string | null
  branch?: string
  /** The tare version the session loaded (VERSION). A record from before this field has none: read it as unknown. */
  version?: string
  /** The first prompt, 80 chars; '' while sessionsPrompts is false. */
  label: string
  /** 160 chars each (sessionsSayChars); '' while sessionsPrompts is false. */
  lastPrompt: string
  lastPromptAt: number
  lastSay: string
  turn: 'running' | 'idle'
  turnAt: number
  ctx?: number
  /** Other features' fields: turf, radar, handoff (plan section 2). */
  pub: Record<string, unknown>
}

export const LIVE_MS = 5 * 60_000
const CACHE_MS = 20_000

/** Not ended, and seen within LIVE_MS. */
export const isLive = (p: Peer, now: number): boolean => p.endedAt === undefined && now - p.aliveAt <= LIVE_MS

/** One path, whatever its slashes and case (Windows). */
export const samePath = (a: string, b: string): boolean => slash(a).toLowerCase() === slash(b).toLowerCase()

/** A folder name for a repo root: its last segment as a slug, and a djb2 hash of the whole path. */
export const repoKey = (root: string): string => {
  const path = slash(root).toLowerCase()
  let h = 5381
  for (let i = 0; i < path.length; i++) h = ((h << 5) + h + path.charCodeAt(i)) >>> 0
  const slug = (path.split('/').pop() ?? '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'repo'
  return `${slug}-${h.toString(36)}`
}

// Module memory: what the features publish into this session's presence file. Only sessions listens; with it off a
// publish is kept here and goes nowhere.
const pubs: Record<string, unknown> = {}
let listener: ((isNow: boolean) => void | Promise<void>) | undefined

export function publish(key: string, value: unknown): void {
  pubs[key] = value
  try {
    void listener?.(false)
  } catch {
    // a listener's throw never reaches the publisher
  }
}

/**
 * A publish a peer must see soon (turf's touch): the listener writes the file now and this resolves once it has,
 * where `publish` rides the next write, up to 15 s on.
 */
export async function publishNow(key: string, value: unknown): Promise<void> {
  pubs[key] = value
  try {
    await listener?.(true)
  } catch {
    // a listener's throw never reaches the publisher
  }
}

export function published(): Readonly<Record<string, unknown>> {
  return pubs
}

/** The one listener (sessions marks its file dirty, or writes it when `isNow`); a later call replaces it. */
export function onPublish(fn: (isNow: boolean) => void | Promise<void>): void {
  listener = fn
}

export async function peersDir($: Env): Promise<string> {
  return dataDir($, 'tare/sessions')
}

/** `YYYY-MM` (UTC) of a time: the presence file's month folder. */
export const monthOf = (at: number): string => new Date(at).toISOString().slice(0, 7)

const lastMonthOf = (at: number): string => {
  const d = new Date(at)
  return monthOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))
}

const isStr = (v: unknown): v is string => typeof v === 'string'
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** A presence file's text as a Peer; null for anything that is not one. */
export const parsePeer = (text: string): Peer | null => {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(text) as Record<string, unknown>
  } catch {
    return null
  }
  if (typeof o !== 'object' || o === null || o.v !== 1 || !isStr(o.sessionId) || !isNum(o.startedAt) || !isNum(o.aliveAt) || !isStr(o.cwd)) return null
  const { version: _version, ...rest } = o
  return {
    ...(rest as unknown as Peer),
    ...(isStr(o.version) && o.version !== '' ? { version: o.version } : {}),
    label: isStr(o.label) ? o.label : '',
    lastPrompt: isStr(o.lastPrompt) ? o.lastPrompt : '',
    lastPromptAt: isNum(o.lastPromptAt) ? o.lastPromptAt : 0,
    lastSay: isStr(o.lastSay) ? o.lastSay : '',
    turn: o.turn === 'running' ? 'running' : 'idle',
    turnAt: isNum(o.turnAt) ? o.turnAt : o.aliveAt,
    tree: isStr(o.tree) ? o.tree : null,
    repo: isStr(o.repo) ? o.repo : null,
    pub: typeof o.pub === 'object' && o.pub !== null && !Array.isArray(o.pub) ? (o.pub as Record<string, unknown>) : {},
  }
}

let cache: { key: string; at: number; peers: Peer[] } | undefined

/** Drops readPeers' 20 s cache: the next read goes to disk (a person's Refresh, a test). */
export function forgetPeers(): void {
  cache = undefined
}

/**
 * The other sessions' presence: this session left out, files that do not parse skipped. Live peers only unless
 * `ended` is asked, which adds the ended and the stale. Kept 20 s, or `maxAgeMs` where a caller needs it fresher.
 */
export async function readPeers($: Reader, opts?: { ended?: boolean; maxAgeMs?: number }): Promise<Peer[]> {
  const now = await $.clock.now()
  const self = await $.session.id()
  const root = await peersDir($)
  const key = `${root}|${self}|${opts?.ended === true}`
  const maxAge = Math.min(opts?.maxAgeMs ?? CACHE_MS, CACHE_MS)
  if (cache !== undefined && cache.key === key && now >= cache.at && now - cache.at < maxAge) return cache.peers
  const newest = new Map<string, Peer>()
  for (const month of [monthOf(now), lastMonthOf(now)]) {
    const dir = `${root}/${month}`
    const entries = await $.fs.list(dir).catch(() => [])
    for (const entry of entries) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
      const text = await $.fs.read(`${dir}/${entry.name}`).catch(() => undefined)
      const p = typeof text === 'string' ? parsePeer(text) : null
      if (p === null || p.sessionId === self) continue
      const had = newest.get(p.sessionId)
      if (had === undefined || p.aliveAt > had.aliveAt) newest.set(p.sessionId, p)
    }
  }
  const peers = [...newest.values()].filter(p => opts?.ended === true || isLive(p, now))
  cache = { key, at: now, peers }
  return peers
}

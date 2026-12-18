// Plugin versions across open sessions. A running session keeps the code it loaded, so after a plugin update the
// sessions already open stay on the old version until they restart. Each presence record carries the version its
// session runs (`Peer.version`); these helpers say who is behind. Pure: sessions' pane and /tare doctor both use them.

import { isLive } from './peers'
import type { Peer } from './peers'

/** `2.1.311` against `2.1.308`: negative when older, by the numeric parts of the release. */
export const compareVersions = (a: string, b: string): number => {
  const parts = (v: string): number[] => (/^(\d+(?:\.\d+)*)/.exec(v)?.[1] ?? '0').split('.').map(Number)
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/** The last folder of a peer's tree (or cwd): what to call it while it has no label. */
export const folderOf = (p: Pick<Peer, 'tree' | 'cwd'>): string => (p.tree ?? p.cwd).replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || p.cwd

const nameOf = (p: Peer): string => `${p.label || folderOf(p)}${p.branch === undefined ? '' : ` (${p.branch})`}`

/** What to do about a session on old code: the plugin updates once, each open session picks it up on its next start. */
const FIX = 'update the plugin (/plugin), then restart that session (claude --resume <id>)'

/** The peers still running (not ended, seen lately) whose code is older than `self`'s, and those that do not say. */
export const behindPeers = (self: string | undefined, peers: readonly Peer[], now: number): { older: Peer[]; unknown: Peer[] } => {
  const running = peers.filter(p => isLive(p, now))
  return {
    older: self === undefined ? [] : running.filter(p => p.version !== undefined && compareVersions(p.version, self) < 0),
    unknown: running.filter(p => p.version === undefined),
  }
}

/** The newest version any running session reports, this one included. */
export const newestSeen = (self: string | undefined, peers: readonly Peer[], now: number): string | undefined => {
  const all = [self, ...peers.filter(p => isLive(p, now)).map(p => p.version)].filter((v): v is string => v !== undefined)
  return all.reduce<string | undefined>((best, v) => (best === undefined || compareVersions(v, best) > 0 ? v : best), undefined)
}

/**
 * The lines that name a session on older plugin code, or none when all are level. A peer with no version in its record
 * (written before records carried one) is named as possibly old, never as an error.
 */
export const versionNotes = (self: string | undefined, peers: readonly Peer[], now: number): string[] => {
  if (self === undefined) return []
  const newest = newestSeen(self, peers, now)
  const { older, unknown } = behindPeers(self, peers, now)
  const notes: string[] = []
  if (newest !== undefined && compareVersions(self, newest) < 0) {
    notes.push(`This session is on tare ${self}; another open session runs ${newest}. To bring this one up to date, ${FIX.replace(' (claude --resume <id>)', '')}.`)
  }
  for (const p of older) {
    notes.push(`${nameOf(p)} is on tare ${p.version}, behind this session's ${self}: ${FIX.replace('<id>', p.sessionId)}.`)
  }
  for (const p of unknown) {
    notes.push(`${nameOf(p)} has no version in its record, so it may be on old tare code: ${FIX.replace('<id>', p.sessionId)}.`)
  }
  return notes
}

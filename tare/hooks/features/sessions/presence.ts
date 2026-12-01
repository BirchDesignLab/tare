// sessions' pure parts: the presence record, git's answer, and the rows /sessions draws. Tested without the engine.

import { isLive, monthOf } from '../../shared/peers'
import type { Peer } from '../../shared/peers'
import type { SessionsRow, SessionsView } from './state'

export { monthOf }

export const LABEL_CHARS = 80
const RECENT_ROWS = 12

/** Whitespace folded to single spaces; past `n` characters cut with an ellipsis. */
export const cut = (text: string, n: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= n ? flat : `${flat.slice(0, Math.max(0, n - 1))}…`
}

/** `git rev-parse --show-toplevel --abbrev-ref HEAD`: the work tree, and the branch unless HEAD is detached. */
export const parseRev = (stdout: string): { tree: string | null; branch?: string } => {
  const [tree = '', branch = ''] = stdout.split(/\r?\n/).map(s => s.trim())
  return { tree: tree === '' ? null : tree.replace(/\\/g, '/'), ...(branch === '' || branch === 'HEAD' ? {} : { branch }) }
}

/** What a resumed session needs typed: PowerShell and bash both take it. */
export const resumeLine = (cwd: string, id: string): string => `cd ${/\s/.test(cwd) ? `"${cwd}"` : cwd}; claude --resume ${id}`

export const freshPeer = (o: { sessionId: string; now: number; cwd: string; repo: string | null }): Peer => ({
  v: 1,
  sessionId: o.sessionId,
  startedAt: o.now,
  aliveAt: o.now,
  cwd: o.cwd,
  tree: null,
  repo: o.repo,
  label: '',
  lastPrompt: '',
  lastPromptAt: 0,
  lastSay: '',
  turn: 'idle',
  turnAt: o.now,
  pub: {},
})

const ago = (ms: number): string => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  if (m < 60) return `${m}m`
  return m < 48 * 60 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
}

const folderOf = (p: Peer): string => (p.tree ?? p.cwd).replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? p.cwd

const ciOf = (pub: Record<string, unknown>): string | undefined => {
  const r = pub.radar as { pr?: unknown; checks?: unknown; failed?: unknown } | undefined
  if (typeof r !== 'object' || r === null) return undefined
  const pr = typeof r.pr === 'number' ? `PR #${r.pr}` : undefined
  const ci =
    r.checks === 'failed' ? `CI failed${typeof r.failed === 'number' && r.failed > 0 ? ` ${r.failed}` : ''}` : r.checks === 'passed' || r.checks === 'running' ? `CI ${r.checks}` : undefined
  return [pr, ci].filter(Boolean).join(' ') || undefined
}

const handoffOf = (pub: Record<string, unknown>): string | undefined => {
  const h = pub.handoff as { path?: unknown } | undefined
  return typeof h === 'object' && h !== null && typeof h.path === 'string' ? h.path : undefined
}

/** A live row: label (or the folder while prompts are off) · branch · ctx · idle · CI · last say. */
export const liveRow = (p: Peer, now: number, isSelf = false): SessionsRow => {
  const line = [
    p.label || folderOf(p),
    p.branch,
    p.ctx === undefined ? undefined : `ctx ${Math.round(p.ctx / 1000)}k`,
    `${p.turn} ${ago(now - p.turnAt)}`,
    ciOf(p.pub),
  ]
    .filter(Boolean)
    .join(' · ')
  return { id: p.sessionId, line: isSelf ? `this session: ${line}` : line, ...(p.lastSay === '' ? {} : { say: p.lastSay }) }
}

/** A recent row: what it was, when it went, how to resume it, its handoff. */
export const recentRow = (p: Peer, now: number): SessionsRow => {
  const when = p.endedAt === undefined ? `last seen ${ago(now - p.aliveAt)} ago` : `ended ${ago(now - p.endedAt)} ago`
  const handoff = handoffOf(p.pub)
  return {
    id: p.sessionId,
    line: [p.label || folderOf(p), p.branch, when].filter(Boolean).join(' · '),
    resume: resumeLine(p.cwd, p.sessionId),
    ...(handoff === undefined ? {} : { handoff }),
  }
}

/** The pane's two sections: this session and the live first, then the rest newest first (12 at most). */
export const viewOf = (self: Peer | null, peers: readonly Peer[], now: number): SessionsView => {
  const byNewest = [...peers].sort((a, b) => b.aliveAt - a.aliveAt)
  return {
    at: now,
    live: [...(self === null ? [] : [liveRow(self, now, true)]), ...byNewest.filter(p => isLive(p, now)).map(p => liveRow(p, now))],
    recent: byNewest.filter(p => !isLive(p, now)).slice(0, RECENT_ROWS).map(p => recentRow(p, now)),
  }
}

/** How many rows the pane needs. */
export const paneRows = (v: SessionsView): number =>
  Math.min(40, Math.max(8, 6 + v.live.reduce((n, r) => n + (r.say === undefined ? 1 : 2), 0) + v.recent.reduce((n, r) => n + (r.handoff === undefined ? 2 : 3), 0)))

/** The view as text, for a surface that placed no pane. */
export const viewText = (v: SessionsView): string =>
  [
    `${v.live.length} live, ${v.recent.length} recent`,
    ...v.live.map(r => `  ${r.line}`),
    ...(v.recent.length === 0 ? [] : ['Recent:', ...v.recent.flatMap(r => [`  ${r.line}`, `    ${r.resume ?? ''}`, ...(r.handoff === undefined ? [] : [`    handoff: ${r.handoff}`])])]),
  ].join('\n')

/** The demo's sample: two live lanes and two recent sessions, nothing read from disk. */
export const sampleView = (now: number): SessionsView => {
  const base = (sessionId: string, o: Partial<Peer>): Peer => ({ ...freshPeer({ sessionId, now: now - 3_600_000, cwd: 'C:/git/demo', repo: 'C:/git/demo' }), ...o })
  return viewOf(
    base('demo-self', { tree: 'C:/git/demo', branch: 'main', ctx: 64_000, turnAt: now - 60_000, aliveAt: now }),
    [
      base('demo-a', { tree: 'C:/git/demo-a', branch: 'lane-a', ctx: 120_000, turn: 'running', turnAt: now - 240_000, aliveAt: now - 30_000, pub: { radar: { pr: 12, checks: 'passed', at: now } } }),
      base('demo-b', { tree: 'C:/git/demo-b', branch: 'lane-b', ctx: 41_000, turnAt: now - 720_000, aliveAt: now - 60_000, pub: { radar: { pr: 13, checks: 'failed', failed: 2, at: now } } }),
      base('demo-c', { cwd: 'C:/git/demo-c', tree: 'C:/git/demo-c', branch: 'lane-c', endedAt: now - 7_200_000, aliveAt: now - 7_200_000, pub: { handoff: { path: 'docs/handoffs/12-01-26-lane-c.md', at: now } } }),
      base('demo-d', { cwd: 'C:/git/demo', branch: 'main', aliveAt: now - 86_400_000 }),
    ],
    now,
  )
}

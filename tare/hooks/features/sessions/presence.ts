// sessions' pure parts: the presence record, git's answer, and the rows /sessions draws. Tested without the engine.

import { LINE, ttlMs, warmthOf } from '../../shared/scale'
import type { Ttl } from '../../shared/scale'
import { VERSION } from '../../catalog'
import { isLive, monthOf } from '../../shared/peers'
import type { Peer } from '../../shared/peers'
import { handoffCost, nextCallCost } from '../usage-meter/format'
import { LIST_PRICES } from '../usage-meter/pricing'
import type { PriceRow } from '../../shared/prices'
import { compareVersions, folderOf, newestSeen, versionNotes } from '../../shared/version'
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

export const freshPeer = (o: { sessionId: string; now: number; cwd: string; repo: string | null; version?: string }): Peer => ({
  v: 1,
  ...(o.version === undefined ? {} : { version: o.version }),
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

/** What the meter knows of a session's cache, from its ledger (this one) or the month view's live rows (the others). */
export type CacheInfo = { ctx: number; cacheAt?: number; ttl?: Ttl; model?: string }

const kilo = (n: number): string => `${Math.round(n / 1000)}k`

/** Past the line, cooling, warm or cold: the pane's order of urgency, and the row's words about it. */
export const standing = (ctx: number | undefined, cache: CacheInfo | undefined, now: number): { urgency: NonNullable<SessionsRow['urgency']>; words?: string; coldAt?: number } => {
  const coldAt = cache?.cacheAt === undefined || cache.ttl === undefined ? undefined : cache.cacheAt + ttlMs(cache.ttl)
  const left = coldAt === undefined ? undefined : coldAt - now
  if (ctx !== undefined && ctx > LINE) return { urgency: 'line', words: 'past the line', ...(coldAt === undefined ? {} : { coldAt }) }
  if (left !== undefined && cache?.ttl !== undefined) {
    const stage = warmthOf(left, cache.ttl)
    if (stage === 'cooling') return { urgency: 'cooling', words: `cools in ${Math.max(1, Math.ceil(left / 60_000))}m`, coldAt: coldAt as number }
    if (stage === 'warm') return { urgency: 'warm', words: `cache ${Math.max(1, Math.floor(left / 60_000))}m`, coldAt: coldAt as number }

    return { urgency: 'cold', words: 'cache cold', coldAt: coldAt as number }
  }

  return { urgency: 'cold' }
}

/** A live row: label (or the folder while prompts are off) · branch · ctx · cache · idle · CI · plugin version when behind · last say. */
export const liveRow = (p: Peer, now: number, isSelf = false, cache?: CacheInfo, prices: readonly PriceRow[] = LIST_PRICES, behind?: string): SessionsRow => {
  const ctx = cache?.ctx ?? p.ctx
  const stand = standing(ctx, cache, now)
  const line = [
    p.label || folderOf(p),
    p.branch,
    ctx === undefined ? undefined : `ctx ${kilo(ctx)}`,
    stand.words,
    `${p.turn} ${ago(now - p.turnAt)}`,
    ciOf(p.pub),
    behind,
  ]
    .filter(Boolean)
    .join(' · ')
  const model = cache?.model
  const priced = ctx !== undefined && ctx > 0 && model !== undefined

  return {
    id: p.sessionId,
    line: isSelf ? `this session: ${line}` : line,
    ...(p.lastSay === '' ? {} : { say: p.lastSay }),
    ...(ctx === undefined ? {} : { ctx }),
    urgency: stand.urgency,
    ...(stand.coldAt === undefined ? {} : { coldAt: stand.coldAt }),
    ...(priced ? { handoffUsd: handoffCost(prices, model, ctx), pingUsd: nextCallCost(prices, model, ctx, cache?.ttl).warm } : {}),
    ...(isSelf ? { isSelf: true } : { resumeLine: resumeLine(p.cwd, p.sessionId) }),
  }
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

const GROUP = { line: 0, cooling: 1, warm: 2, cold: 2 } as const

/**
 * The pane's two sections. Live, most urgent first: past the 300k line (the biggest first), then a cache in its
 * cooling window (the soonest to go cold first), then the rest (this session first, then the newest). Recent: the
 * rest, newest first, 12 at most. `cacheOf` is what the meter knows of a session's cache.
 */
export const viewOf = (
  self: Peer | null,
  peers: readonly Peer[],
  now: number,
  cacheOf: (id: string) => CacheInfo | undefined = () => undefined,
  prices: readonly PriceRow[] = LIST_PRICES,
): SessionsView => {
  const byNewest = [...peers].sort((a, b) => b.aliveAt - a.aliveAt)
  const mine = self?.version
  const newest = newestSeen(mine, peers, now)
  // Words for a row on older code (the notes name a record with no version; its row stays as it was).
  const behind = (p: Peer, isSelf: boolean): string | undefined => {
    if (mine === undefined) return undefined
    if (isSelf) return newest !== undefined && compareVersions(mine, newest) < 0 ? `tare ${mine} (behind ${newest})` : undefined
    return p.version !== undefined && compareVersions(p.version, mine) < 0 ? `tare ${p.version} (old)` : undefined
  }
  const live = [
    ...(self === null ? [] : [liveRow(self, now, true, cacheOf(self.sessionId), prices, behind(self, true))]),
    ...byNewest.filter(p => isLive(p, now)).map(p => liveRow(p, now, false, cacheOf(p.sessionId), prices, behind(p, false))),
  ]
  const order = live
    .map((row, at) => ({ row, at }))
    .sort((a, b) => {
      const ga = GROUP[a.row.urgency ?? 'cold']
      const gb = GROUP[b.row.urgency ?? 'cold']
      if (ga !== gb) return ga - gb
      if (ga === 0) return (b.row.ctx ?? 0) - (a.row.ctx ?? 0) || a.at - b.at
      if (ga === 1) return (a.row.coldAt ?? 0) - (b.row.coldAt ?? 0) || a.at - b.at

      return a.at - b.at
    })
    .map(x => x.row)

  return {
    at: now,
    live: order,
    notes: versionNotes(mine, peers, now),
    recent: byNewest.filter(p => !isLive(p, now)).slice(0, RECENT_ROWS).map(p => recentRow(p, now)),
  }
}

/** How many rows the pane needs. */
export const paneRows = (v: SessionsView): number =>
  Math.min(40, Math.max(8, 6 + 2 * v.notes.length + v.live.reduce((n, r) => n + (r.say === undefined ? 1 : 2), 0) + v.recent.reduce((n, r) => n + (r.handoff === undefined ? 2 : 3), 0)))

/** The view as text, for a surface that placed no pane. */
export const viewText = (v: SessionsView): string =>
  [
    `${v.live.length} live, ${v.recent.length} recent`,
    ...v.live.map(r => `  ${r.line}`),
    ...v.notes.map(n => `  note: ${n}`),
    ...(v.recent.length === 0 ? [] : ['Recent:', ...v.recent.flatMap(r => [`  ${r.line}`, `    ${r.resume ?? ''}`, ...(r.handoff === undefined ? [] : [`    handoff: ${r.handoff}`])])]),
  ].join('\n')

/** The demo's sample: two live lanes and two recent sessions, nothing read from disk. */
export const sampleView = (now: number): SessionsView => {
  const base = (sessionId: string, o: Partial<Peer>): Peer => ({ ...freshPeer({ sessionId, now: now - 3_600_000, cwd: 'C:/git/demo', repo: 'C:/git/demo' }), ...o })
  return viewOf(
    base('demo-self', { tree: 'C:/git/demo', branch: 'main', ctx: 64_000, turnAt: now - 60_000, aliveAt: now }),
    [
      base('demo-a', { tree: 'C:/git/demo-a', branch: 'lane-a', ctx: 268_000, turn: 'running', turnAt: now - 240_000, aliveAt: now - 30_000, pub: { radar: { pr: 12, checks: 'passed', at: now } } }),
      base('demo-b', { tree: 'C:/git/demo-b', branch: 'lane-b', ctx: 312_000, turnAt: now - 720_000, aliveAt: now - 60_000, pub: { radar: { pr: 13, checks: 'failed', failed: 2, at: now } } }),
      base('demo-c', { cwd: 'C:/git/demo-c', tree: 'C:/git/demo-c', branch: 'lane-c', endedAt: now - 7_200_000, aliveAt: now - 7_200_000, pub: { handoff: { path: 'docs/handoffs/12-01-26-lane-c.md', at: now } } }),
      base('demo-d', { cwd: 'C:/git/demo', branch: 'main', aliveAt: now - 86_400_000 }),
    ],
    now,
    id => SAMPLE_CACHE(now)[id],
  )
}

/** The sample's caches: this session warm, lane-a cooling, lane-b past the line. */
const SAMPLE_CACHE = (now: number): Record<string, CacheInfo> => ({
  'demo-self': { ctx: 64_000, cacheAt: now - 60_000, ttl: '1h', model: 'claude-opus-5-5' },
  'demo-a': { ctx: 268_000, cacheAt: now - 53 * 60_000, ttl: '1h', model: 'claude-opus-5-5' },
  'demo-b': { ctx: 312_000, cacheAt: now - 10 * 60_000, ttl: '1h', model: 'claude-opus-5-5' },
})

// inbox-batcher's pure parts: urgency, sender labels, the digest, the band and status text, and the lane-message check.

import type { Held } from '../types'

/** An ASK line naming blocked or urgent, a bare URGENT or BLOCKED word in capitals, or an `[urgent]` tag. */
export const isUrgent = (text: string): boolean =>
  /^\s*ASK:.*\b(blocked|urgent)\b/im.test(text) || /\b(URGENT|BLOCKED)\b/.test(text) || /\[urgent\]/i.test(text)

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)

/** The LANE line, else the envelope's sender, else the first words. */
export const labelOf = (text: string): string => {
  const lane = /^\s*LANE:\s*(.+)$/im.exec(text)?.[1]?.trim()
  if (lane) return clip(lane, 24)
  const from = /\bfrom-name="([^"]+)"/.exec(text)?.[1] ?? /\bfrom[=:]\s*"?([^"\s>]+)/i.exec(text)?.[1]
  if (from) return clip(from, 24)
  const first = text.trim().split('\n')[0] ?? ''
  return clip(first.trim() || 'a peer', 24)
}

export const ago = (ms: number): string => {
  const m = Math.floor(ms / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  return `${Math.floor(m / 60)}h ${m % 60}m ago`
}

const mins = (ms: number): string => `${Math.max(1, Math.ceil(ms / 60_000))}m`

export const digestText = (held: readonly Held[], now: number): string => {
  const n = held.length
  const oldest = held[0]?.at ?? now
  const head =
    `inbox-batcher digest: ${n} peer message${n === 1 ? '' : 's'} held while this session was idle (oldest ${ago(now - oldest)}). ` +
    `Each is below as it arrived; answer each sender with one message, to its from address.`
  const items = held.map(
    (h, i) => `[${i + 1}] from ${h.label}, ${ago(now - h.at)}${h.urgent ? ' (URGENT)' : ''}\n${h.text.trim()}`,
  )
  return [head, ...items].join('\n\n')
}

/** The same digest, shorter head, for riding beside the user's own prompt. */
export const contextText = (held: readonly Held[], now: number): string =>
  digestText(held, now).replace(/^inbox-batcher digest: /, 'inbox-batcher: delivering held messages with this prompt: ')

export const dueAt = (held: readonly Held[], holdMs: number): number | null => (held[0] === undefined ? null : held[0].at + holdMs)

const labels = (held: readonly Held[]): string => {
  const names = [...new Set(held.map(h => h.label))]
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3}`
}

export const bandText = (held: readonly Held[], holdMs: number, now: number): string => {
  const due = dueAt(held, holdMs)
  const n = held.length
  return `inbox-batcher: ${n} message${n === 1 ? '' : 's'} held (${labels(held)}), digest in ${mins((due ?? now) - now)}.`
}

export const statusText = (isManager: boolean, held: readonly Held[], holdMs: number, now: number): string | undefined => {
  if (!isManager) return undefined
  const due = dueAt(held, holdMs)
  return due === null ? 'inbox batching' : `inbox ${held.length} held · digest ${mins(due - now)}`
}

// The lane message, per lean-sessions' lean-lane-message skill.
const FIELDS = ['LANE', 'BRANCH', 'HEAD', 'STATE', 'ASK', 'OPTIONS', 'EVIDENCE'] as const

const field = (text: string, name: string): string | null => {
  const m = new RegExp(`^\\s*${name}:[ \\t]*(.*)$`, 'im').exec(text)
  return m === null ? null : (m[1] ?? '').trim()
}

/** A stop message: it carries a LANE or ASK line. */
export const isLaneMessage = (text: string): boolean => field(text, 'LANE') !== null || field(text, 'ASK') !== null

export type Git = { branch: string; head: string }

export type Check = {
  /** Fields absent or empty. */
  missing: string[]
  /** Fields that disagree with git, or a HEAD that is not a full sha. */
  wrong: string[]
}

export const checkLane = (text: string, git: Git | null): Check => {
  const missing: string[] = []
  const wrong: string[] = []
  for (const name of FIELDS) {
    if (name === 'STATE' || name === 'EVIDENCE') continue
    const v = field(text, name)
    if (name === 'OPTIONS') {
      const ask = field(text, 'ASK') ?? ''
      const listed = /^\s*OPTIONS:.*\n\s*1[.)]/im.test(text) || /^\s*OPTIONS:\s*1[.)]/im.test(text)
      if (!/^finished/i.test(ask) && !listed) missing.push('OPTIONS')
      continue
    }
    if (v === null || v === '') missing.push(name)
  }
  const branch = field(text, 'BRANCH')
  const head = field(text, 'HEAD')
  if (head !== null && head !== '' && !/^[0-9a-f]{40}$/i.test(head)) wrong.push(`HEAD ${clip(head, 12)} is not a full sha`)
  if (git !== null) {
    if (branch !== null && branch !== '' && branch !== git.branch) wrong.push(`BRANCH says ${branch}, git says ${git.branch}`)
    if (head !== null && /^[0-9a-f]{40}$/i.test(head) && head.toLowerCase() !== git.head.toLowerCase())
      wrong.push(`HEAD says ${head.slice(0, 7)}, git says ${git.head.slice(0, 7)}`)
  }
  return { missing, wrong }
}

export const isClean = (c: Check): boolean => c.missing.length === 0 && c.wrong.length === 0

/** Appended to the sent message, for the manager. */
export const noteText = (c: Check, git: Git | null): string => {
  const parts: string[] = []
  if (c.missing.length > 0) parts.push(`missing ${c.missing.join(', ')}`)
  parts.push(...c.wrong)
  const needsGit = c.missing.includes('BRANCH') || c.missing.includes('HEAD') || c.wrong.length > 0
  const gitPart = git !== null && needsGit ? ` git: BRANCH ${git.branch}, HEAD ${git.head}.` : ''
  return `[inbox-batcher check: ${parts.join('; ')}.${gitPart}]`
}

/** Beside the sender's next prompt, once. */
export const hintText = (c: Check): string => {
  const what = [...(c.missing.length > 0 ? [`it lacked ${c.missing.join(', ')}`] : []), ...c.wrong].join('; ')
  return (
    `inbox-batcher: your last lane message went with a note (${what}). Next stop, send one message in the lean-lane-message format: ` +
    `LANE, BRANCH and HEAD from git in the same command, STATE, one ASK, numbered OPTIONS with a recommendation, EVIDENCE as a path.`
  )
}

/** `git rev-parse HEAD --abbrev-ref HEAD` output: the full sha, then the branch. */
export const parseGit = (stdout: string): Git | null => {
  const [head, branch] = stdout.trim().split(/\r?\n/)
  return head !== undefined && /^[0-9a-f]{40}$/i.test(head.trim()) && branch !== undefined
    ? { head: head.trim(), branch: branch.trim() }
    : null
}

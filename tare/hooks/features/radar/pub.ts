// radar's field in this session's presence file (plan: pub.radar), for the sessions pane: the PR and how its checks
// (or, with no PR, the branch's runs) stand. Published only when that view changes; with sessions off it goes nowhere.

import { publish } from '../../shared/peers'
import { bucketOf } from './watch'
import type { Remote } from './watch'

export type RadarPub = { pr?: number; checks?: 'running' | 'passed' | 'failed'; failed?: number; at: number }

export const pubOf = (r: Remote | null, at: number): RadarPub => {
  const out: RadarPub = { at }
  if (r === null) return out
  if (r.pr !== null) out.pr = r.pr.number
  const buckets = r.pr !== null ? r.pr.checks.map(c => c.bucket) : r.runs.map(x => (x.status !== 'completed' ? 'pending' : bucketOf('completed', x.conclusion)))
  if (buckets.length === 0) return out
  out.failed = buckets.filter(b => b === 'fail').length
  out.checks = buckets.includes('pending') ? 'running' : out.failed > 0 ? 'failed' : 'passed'
  return out
}

let lastKey: string | undefined

/** A load starts over: the first view is published again. */
export const resetPub = (): void => {
  lastKey = undefined
}

/** Publishes radar's view when it differs from the last one published. */
export const publishRemote = (r: Remote | null, at: number): void => {
  const view = pubOf(r, at)
  const key = JSON.stringify({ ...view, at: 0 })
  if (key === lastKey) return
  lastKey = key
  publish('radar', view)
}

import type { Result } from '../types'
import { CHECKS, type Check } from './catalog'

export type Results = Record<string, Record<string, Result>>

const MARK = { ok: '✓', wrong: '✗' } as const

/** The row's mark on this surface: ✓, ✗, or · when not checked here yet. */
export const markOf = (results: Results, id: string, surface: string): string => {
  const r = results[id]?.[surface]
  return r === undefined ? '·' : MARK[r.verdict]
}

export const tally = (results: Results, surface: string, checks: readonly Check[] = CHECKS) => {
  let ok = 0
  let wrong = 0
  for (const c of checks) {
    const v = results[c.id]?.[surface]?.verdict
    if (v === 'ok') ok++
    else if (v === 'wrong') wrong++
  }
  return { ok, wrong, open: checks.length - ok - wrong, total: checks.length }
}

export const headingText = (results: Results, surface: string): string => {
  const t = tally(results, surface)
  return `Suite check · ${surface} · ${t.ok + t.wrong} of ${t.total} checked${t.wrong > 0 ? ` · ${t.wrong} wrong` : ''}`
}

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** The results as Markdown: one table per surface seen, every check a row. */
export const reportText = (results: Results, loaded: readonly string[], now: number): string => {
  const surfaces = [...new Set(Object.values(results).flatMap(r => Object.keys(r)))].sort()
  const lines = [`# Suite check ${day(now)}`, '']
  if (surfaces.length === 0) return [...lines, 'Nothing checked yet.'].join('\n')
  for (const surface of surfaces) {
    const t = tally(results, surface)
    lines.push(`## ${surface}: ${t.ok} ok, ${t.wrong} wrong, ${t.open} not checked`, '', '| Check | Result |', '|---|---|')
    for (const c of CHECKS) {
      const r = results[c.id]?.[surface]
      const state = r !== undefined ? (r.verdict === 'ok' ? 'ok' : 'WRONG') : loaded.includes(c.plugin) ? 'not checked' : 'not loaded'
      lines.push(`| ${c.plugin}: ${c.label} | ${state} |`)
    }
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

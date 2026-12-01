// Words for the pane, the question and the command's answer. Pure: tested without the engine.

import type { Snap } from './state'
import type { Change } from './git'

export const plural = (n: number, one: string, many: string = `${one}s`): string => `${n} ${n === 1 ? one : many}`

// "2 come back, 1 goes, 3 revert": what a snap back does to the work tree.
export const changeSummary = (changes: readonly Change[]): string => {
  const back = changes.filter(c => c.status === 'A').length
  const gone = changes.filter(c => c.status === 'D').length
  const revert = changes.length - back - gone
  const parts = [
    back > 0 ? `${back} come${back === 1 ? 's' : ''} back` : '',
    gone > 0 ? `${gone} go${gone === 1 ? 'es' : ''}` : '',
    revert > 0 ? `${revert} revert${revert === 1 ? 's' : ''}` : '',
  ].filter(Boolean)
  return `${plural(changes.length, 'file')}: ${parts.join(', ')}`
}

export const clock = (at: number): string => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export const callLabel = (s: Snap): string => {
  const what = s.tool === 'snapback' ? s.line : `${s.tool}: ${s.line}`
  return s.more > 0 ? `${what} (+${s.more} more)` : what
}

export const snapRow = (s: Snap): string =>
  [
    `#${s.n}`,
    clock(s.at),
    callLabel(s),
    s.files > 0 ? plural(s.files, 'changed path') : 'clean',
    ...(s.skipped !== undefined && s.skipped.count > 0 ? [`${plural(s.skipped.count, 'big untracked file')} left out`] : []),
    ...((s.skipped?.nested?.length ?? 0) > 0 ? [`${plural(s.skipped?.nested?.length ?? 0, 'nested repository', 'nested repositories')} left out`] : []),
    ...((s.skipped?.submodules?.length ?? 0) > 0 ? [`${plural(s.skipped?.submodules?.length ?? 0, 'submodule')} held as a commit only`] : []),
    `${s.ms} ms`,
  ].join(' · ')

export const median = (xs: readonly number[]): number => {
  if (xs.length === 0) return 0
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

// /snapback's argument: '' is the newest snapshot, `list` the pane, a number (with or without #) that snapshot.
export type Ask = { kind: 'latest' } | { kind: 'list' } | { kind: 'n'; n: number } | { kind: 'bad'; text: string }
export const parseArgs = (args: string): Ask => {
  const a = args.trim().replace(/^#/, '')
  if (a === '' || a === 'last' || a === 'latest') return { kind: 'latest' }
  if (a === 'list' || a === 'ls' || a === 'pane') return { kind: 'list' }
  if (/^\d+$/.test(a)) return { kind: 'n', n: Number(a) }
  return { kind: 'bad', text: a }
}

export const SHOWN = 15
export const STAT_LINES = 12
// Rows the pane asks for: heading, rows shown, the preview, the note and the close button.
export const paneRows = (snaps: number, statLines: number): number =>
  4 + Math.max(1, Math.min(snaps, SHOWN)) + (statLines > 0 ? Math.min(statLines, STAT_LINES) + 2 : 0)

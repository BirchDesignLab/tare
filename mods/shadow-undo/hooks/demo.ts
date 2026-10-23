// /snapback demo <id>: the pane and the question drawn with sample data, for checking the look. Pure: tested without the engine.

import type { Demo, Snap } from '../types'

export const DEMO_IDS = ['pane', 'ask'] as const
export type DemoId = (typeof DEMO_IDS)[number]

export type DemoAsk = { kind: 'list' } | { kind: 'off' } | { kind: 'id'; id: DemoId } | { kind: 'unknown'; text: string }

// The words after `demo`: nothing or an unknown id is `list` (answered with the ids).
export const parseDemo = (rest: string): DemoAsk => {
  const w = rest.trim().toLowerCase()
  if (w === '') return { kind: 'list' }
  if (w === 'off') return { kind: 'off' }
  const id = DEMO_IDS.find(d => d === w)
  return id === undefined ? { kind: 'unknown', text: w } : { kind: 'id', id }
}

// `demo` as the first word of /snapback's arguments, and what follows it. Matched before any other reading of the
// arguments, so a demo can never reach the restore.
export const demoWords = (args: string): string | null => {
  const m = /^\s*demo(?:\s+([\s\S]*))?$/i.exec(args)
  return m === null ? null : (m[1] ?? '')
}

export const demoIds = (): string => `/snapback demo ${DEMO_IDS.join(' | ')} | off`

const snap = (n: number, h: number, m: number, tool: string, line: string, more: number, files: number, ms: number): Snap => ({
  n,
  ref: `refs/gbt/snap/demo/${n}`,
  commit: `demo-commit-${n}`,
  tree: `demo-tree-${n}`,
  at: new Date(2026, 9, 23, h, m).getTime(),
  tool,
  line,
  more,
  files,
  ms,
})

export const sampleSnaps = (): Snap[] => [
  snap(1, 13, 41, 'Agent', 'general-purpose: rename helpers', 0, 5, 95),
  snap(2, 13, 58, 'PowerShell', 'prettier --write .', 0, 12, 210),
  snap(3, 14, 2, 'Bash', 'npm run gen', 1, 3, 140),
]

export const sampleStat = (): string[] => [
  ' src/gen/index.ts | 14 ++++++------',
  ' src/gen/types.ts |  3 ---',
  ' package.json     |  2 +-',
  ' 3 files changed, 8 insertions(+), 11 deletions(-)',
]

export const samplePreview = (): Demo => ({
  snaps: sampleSnaps(),
  preview: { n: 3, line: 'Bash: npm run gen (+1 more)', summary: '3 files: 1 comes back, 1 goes, 1 reverts', stat: sampleStat() },
})

export const samplePane = (): Demo => ({ snaps: sampleSnaps(), preview: null })

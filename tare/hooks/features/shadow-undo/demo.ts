// /snapback demo <id>: the pane and the question drawn with sample data, for checking the look. Pure: tested without
// the engine. Reading the words after `demo` is shared (../../shared/demo); the ids and the samples are this feature's.

import type { ShadowUndoDemo, Snap } from './state'

export const DEMO_IDS = ['pane', 'ask'] as const
export type DemoId = (typeof DEMO_IDS)[number]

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

export const samplePreview = (): ShadowUndoDemo => ({
  snaps: sampleSnaps(),
  preview: { n: 3, line: 'Bash: npm run gen (+1 more)', summary: '3 files: 1 comes back, 1 goes, 1 reverts', stat: sampleStat() },
})

export const samplePane = (): ShadowUndoDemo => ({ snaps: sampleSnaps(), preview: null })

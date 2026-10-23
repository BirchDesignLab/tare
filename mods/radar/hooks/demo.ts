// /radar demo <id>: the notification and the status entry with sample data, for checking how they look.
// Pure: tested without the engine. register.ts draws them through the real paths and never touches the watched state.

import { statusText } from './watch'
import type { Check, Git, Remote } from './watch'

export const DEMO_IDS = ['notify', 'status'] as const
export type DemoId = (typeof DEMO_IDS)[number]

/** A demo status entry clears itself after this long. */
export const DEMO_STATUS_MS = 2 * 60_000

export type DemoAsk = { kind: 'list' } | { kind: 'off' } | { kind: 'id'; id: DemoId } | { kind: 'unknown'; text: string }

/** The words after `demo`: nothing is `list` (answered with the ids), and so is an id nobody knows. */
export const parseDemo = (args: string): DemoAsk | null => {
  const m = /^\s*demo(?:\s+([\s\S]*))?$/i.exec(args)
  if (m === null) return null
  const w = (m[1] ?? '').trim().toLowerCase()
  if (w === '') return { kind: 'list' }
  if (w === 'off') return { kind: 'off' }
  const id = DEMO_IDS.find(d => d === w)
  return id === undefined ? { kind: 'unknown', text: w } : { kind: 'id', id }
}

export const demoIds = (): string => `/radar demo ${DEMO_IDS.join(' | ')} | off`

export const DEMO_NOTIFY_TEXT = 'CI on PR #41 (feat/x at c81aad2) finished: 1 failed (test), 5 passed. (demo)'

const OID = 'c81aad28f3305006a57d9e0f71e702e6a37b662f'

const sampleGit = (): Git => ({
  oid: OID,
  branch: 'feat/x',
  upstream: 'origin/feat/x',
  ahead: 2,
  behind: 1,
  staged: 1,
  unstaged: 1,
  untracked: 1,
  conflicts: 0,
  entries: ['1 .M N... 100644 100644 100644 aaa aaa src/a.ts', '1 A. N... 000000 100644 100644 000 bbb src/b.ts', '? notes.md'],
})

const check = (name: string, bucket: Check['bucket'], now: number): Check => ({
  name,
  workflow: 'ci',
  bucket,
  startedAt: new Date(now - 3 * 60_000).toISOString(),
  completedAt: bucket === 'pending' ? '' : new Date(now - 60_000).toISOString(),
  link: '',
})

const sampleRemote = (now: number): Remote => ({
  branch: 'feat/x',
  oid: OID,
  pr: {
    number: 41,
    title: 'Parser',
    url: '',
    state: 'OPEN',
    isDraft: false,
    headOid: OID,
    reviewDecision: '',
    checks: [
      check('lint', 'pass', now),
      check('build', 'pass', now),
      check('unit', 'pass', now),
      check('test', 'fail', now),
      check('e2e', 'pending', now),
      check('deploy', 'pending', now),
    ],
    notes: [],
  },
  runs: [],
})

/** `feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 3m · 1 failed (demo)`, built by the real status text from sample facts. */
export const demoStatusText = (now: number): string => `${statusText(sampleGit(), sampleRemote(now), now) ?? ''} (demo)`

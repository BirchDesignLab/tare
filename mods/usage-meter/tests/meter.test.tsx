import type { ModelUsage, On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import type { Ledger } from '../types'
import { statusText, usd } from '../hooks/format'
import { applyStep, buildMonthView, dayKey, newLedger, pace, withAgent } from '../hooks/ledger'
import { LIST_PRICES, callCost, parseOverrides, rebuildCost } from '../hooks/pricing'
import { buildReport, parseShortstat } from '../hooks/report'

const OCT_22 = Date.UTC(2026, 9, 22, 18, 0)
const USAGE: ModelUsage = {
  input_tokens: 10,
  output_tokens: 1000,
  cache_read_input_tokens: 150_000,
  cache_creation_input_tokens: 2000,
}

// The kit has no toBeCloseTo: equal to `digits` decimal places.
const near = (actual: number | undefined, expected: number, digits: number) =>
  expect(Math.round((actual ?? NaN) * 10 ** digits)).toBe(Math.round(expected * 10 ** digits))

const ledgerWith = (steps: number): Ledger => {
  let l = newLedger({ sessionId: 's1', path: '/m/2026-10/s1.json', startedAt: OCT_22, cwd: 'C:/git/demo' })
  for (let i = 0; i < steps; i++) {
    l = applyStep(l, { at: OCT_22 + i * 1000, day: '2026-10-22', kind: 'main', model: 'claude-opus-5-5', usage: USAGE, cost: 0.06 })
  }

  return l
}

describe('pricing', () => {
  test('prices an Opus 5.5 call at list price, 5m cache writes', () => {
    // 10 in * $4 + 2000 written * $4 * 1.25 + 150k read * $0.2 + 1000 out * $20, per million
    near(callCost(LIST_PRICES, 'claude-opus-5-5', USAGE, '5m'), 0.06004, 6)
    near(callCost(LIST_PRICES, 'claude-opus-5-5', USAGE, '1h'), 0.06604, 6)
  })

  test('Haiku 5.5 has its over-100k price; an unknown model is priced as Opus 5.5', () => {
    const big = callCost(LIST_PRICES, 'claude-haiku-5-5', USAGE, '5m')
    near(big, (10 * 0.5 + 2000 * 0.5 * 1.25 + 150_000 * 0.05 + 1000 * 2.5) / 1e6, 9)
    near(callCost(LIST_PRICES, 'mystery-model', USAGE, '5m'), 0.06004, 6)
  })

  test('overrides go ahead of the list; bad JSON is ignored', () => {
    const table = [...parseOverrides('{"opus-5-5":{"in":1,"out":1,"read":1}}'), ...LIST_PRICES]
    near(callCost(table, 'claude-opus-5-5', USAGE, '5m'), (10 + 2500 + 150_000 + 1000) / 1e6, 9)
    expect(parseOverrides('{not json')).toEqual([])
  })

  test('a cold cache costs the write over the read', () => {
    near(rebuildCost(LIST_PRICES, 'claude-opus-5-5', 200_000, '5m'), (200_000 * (5 - 0.2)) / 1e6, 9)
  })
})

describe('ledger', () => {
  test('a step adds to totals, kind, model, day, bucket and the main thread', () => {
    const l = ledgerWith(2)
    expect(l.totals.calls).toBe(2)
    near(l.byKind.main?.cost, 0.12, 9)
    expect(l.byModel['claude-opus-5-5']?.calls).toBe(2)
    expect(l.byDay['2026-10-22']?.calls).toBe(2)
    expect(l.histCalls).toEqual([0, 2, 0, 0, 0])
    expect(l.last.mainCtx).toBe(152_010)
  })

  test('calls an agent made before its spawn answered move to the kind it turned out to be', () => {
    const before = applyStep(ledgerWith(1), {
      at: OCT_22,
      day: '2026-10-22',
      kind: 'other',
      agentId: 'a1',
      model: 'claude-sonnet-5-5',
      usage: USAGE,
      cost: 0.5,
    })
    const after = withAgent(before, 'a1', { kind: 'workflow', type: 'general-purpose', runId: 'wf_1' })
    expect(after.byKind.other?.calls).toBe(0)
    expect(after.byKind.workflow?.calls).toBe(1)
    near(after.byKind.workflow?.cost, 0.5, 9)
    expect(after.agents.a1?.kind).toBe('workflow')
    expect(after.last.mainCtx).toBe(152_010)
  })

  test('days follow the engine time zone, not the module environment', () => {
    // 02:00 UTC on Oct 23 is 19:00 on Oct 22 at UTC-7 (offset 420)
    expect(dayKey(Date.UTC(2026, 9, 23, 2, 0), 420)).toBe('2026-10-22')
    expect(dayKey(Date.UTC(2026, 9, 23, 2, 0), 0)).toBe('2026-10-23')
  })

  test('pace projects the month from the days gone', () => {
    near(pace(100, '2026-10', Date.UTC(2026, 9, 11, 0, 0), 0), 310, 6)
    expect(pace(100, '2026-09', Date.UTC(2026, 9, 11, 0, 0), 0)).toBe(100)
  })
})

describe('format and report', () => {
  test('the status entry shows what is known', () => {
    const l = { ...ledgerWith(3), engine: { costUsd: 4.1, rateLimits: [{ kind: 'five_hour', percentUsed: 41 }], rateLimitKinds: ['five_hour'] } }
    const month = buildMonthView('2026-10', [], OCT_22)
    const text = statusText({ ledger: l, month: { ...month, cost: 300 }, monthKey: '2026-10', budget: 500, isWorking: false, cacheLeftMs: 180_000 })
    expect(text).toBe('152k ctx · $0.06/call · session $4.10 · Oct $300 of $500 · 5h 41% · cache 3m')
    expect(usd(1234.5)).toBe('$1,235')
  })

  test('a session that just opened shows the limits another session last saw, until its own measure', () => {
    const fresh = newLedger({ sessionId: 's2', path: '/m/2026-10/s2.json', startedAt: OCT_22, cwd: 'C:/git/demo' })
    const other = {
      ...ledgerWith(1),
      updatedAt: OCT_22 - 60_000,
      engine: {
        rateLimits: [
          { kind: 'five_hour', percentUsed: 23, resetsAt: new Date(OCT_22 + 3_600_000).toISOString() },
          { kind: 'seven_day', percentUsed: 6, resetsAt: new Date(OCT_22 - 1000).toISOString() },
        ],
        rateLimitKinds: ['five_hour', 'seven_day'],
      },
    }
    const month = buildMonthView('2026-10', [other], OCT_22)
    // The seven-day window has reset since: it is left out.
    expect(month.rateLimits).toEqual([other.engine.rateLimits[0]])
    expect(statusText({ ledger: fresh, month, monthKey: '2026-10', budget: 0, isWorking: false })).toBe('session $0.00 · Oct $0.06 · 5h 23%')
  })

  test('git shortstat output counts commits and lines', () => {
    const out = '@abc\n\n 2 files changed, 10 insertions(+), 3 deletions(-)\n@def\n\n 1 file changed, 1 insertion(+)\n'
    expect(parseShortstat(out)).toEqual({ commits: 2, added: 11, removed: 3 })
  })

  test('the report sums the month and writes one CSV row per session', () => {
    const l = { ...ledgerWith(2), repo: { root: 'C:/git/demo', name: null, branch: 'main' } }
    const report = buildReport({
      month: '2026-10',
      ledgers: [l],
      output: [{ root: 'C:/git/demo', commits: 4, added: 100, removed: 20 }],
      generatedAt: OCT_22,
      tzOffset: 0,
      ledgerRoot: '/m',
      version: 'test',
    })
    near(report.total, 0.12, 9)
    expect(report.md).toContain('# Claude Code usage: Oct 2026')
    expect(report.md).toContain('| Spend per commit | $0.03 |')
    expect(report.csv.trim().split('\n')).toHaveLength(2)
  })
})

const world = (on: On, files: Map<string, string>, statuses: string[]) => {
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: 'C:\\git\\demo' }))
  on('session.repo', () => ({ value: { root: 'C:\\git\\demo', remote: null, internal: false, name: null } }))
  on('session.version', () => ({ value: { version: '2.1.308' } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'main\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.exists', (_, e) => ({ value: files.has(e.path) }))
  on('fs.read', (_, e) => {
    const text = files.get(e.path)

    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)

    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.status', (_, e) => {
    statuses.push(e.text ?? '')

    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
}

test('a model call is priced, shown and written to the ledger', async ($, on) => {
  const files = new Map<string, string>()
  const statuses: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, statuses)
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: { ...USAGE, model: 'claude-opus-5-5' },
    }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', effort: 'high', messageCount: 1 })
  let read = await stream.next()
  while (read.done !== true) read = await stream.next()
  expect(read.value.answer).toBe('ok')
  await clock.settle()
  expect(statuses.at(-1)).toContain('152k ctx · $0.06/call · session $0.06')

  await clock.advance(15_000)
  // $.fs hands its hooks the path with the platform's separators.
  const written = files.get('C:\\Users\\dev\\.claude\\usage-meter\\2026-10\\sess-1.json')
  expect(written).toBeDefined()
  const ledger = JSON.parse(written ?? '{}') as Ledger
  expect(ledger.totals.calls).toBe(1)
  expect(ledger.byKind.main?.calls).toBe(1)
  expect(ledger.repo?.branch).toBe('main')
})

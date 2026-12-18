import type { ModelUsage, On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { solo } from '../solo'

import type { Ledger } from '../../hooks/features/usage-meter/state'
import { dur, paneRows, paneSections, rowText, statusParts, statusText, usd, versus } from '../../hooks/features/usage-meter/format'
import { applyStep, buildMonthView, dayKey, familyOf, latestBySession, newLedger, pace, withAgent, withEngine } from '../../hooks/features/usage-meter/ledger'
import { LIST_PRICES, callCost, isPriced, parseOverrides, rebuildCost } from '../../hooks/features/usage-meter/pricing'
import { bandKey, besideMoved, isBesideDrawn, resetFooter } from '../../hooks/features/usage-meter/statusline'
import { buildReport, countPrs, parseShortstat } from '../../hooks/features/usage-meter/report'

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
  test('prices an Opus 5.5 call at list price, 5m cache writes', solo('usage-meter'), () => {
    // 10 in * $4 + 2000 written * $4 * 1.25 + 150k read * $0.2 + 1000 out * $20, per million
    near(callCost(LIST_PRICES, 'claude-opus-5-5', USAGE, '5m'), 0.06004, 6)
    near(callCost(LIST_PRICES, 'claude-opus-5-5', USAGE, '1h'), 0.06604, 6)
  })

  test('Haiku 5.5 has its over-100k price; an unknown model is priced as Opus 5.5', solo('usage-meter'), () => {
    const big = callCost(LIST_PRICES, 'claude-haiku-5-5', USAGE, '5m')
    near(big, (10 * 0.5 + 2000 * 0.5 * 1.25 + 150_000 * 0.05 + 1000 * 2.5) / 1e6, 9)
    near(callCost(LIST_PRICES, 'mystery-model', USAGE, '5m'), 0.06004, 6)
  })

  test('retired Opus 4 and 4.1 have their own price; Opus 4.5 and later keep the opus row', solo('usage-meter'), () => {
    const at = (inP: number, outP: number, readP: number): number => (10 * inP + 2000 * inP * 1.25 + 150_000 * readP + 1000 * outP) / 1e6
    for (const model of ['claude-opus-4-20250514', 'claude-opus-4-1-20250805', 'claude-opus-4-1', 'claude-opus-4-0', 'claude-opus-4-1@20250805']) {
      near(callCost(LIST_PRICES, model, USAGE, '5m'), at(15, 75, 1.5), 9)
    }
    for (const model of ['claude-opus-4-5', 'claude-opus-4-8-20260101', 'claude-opus-5']) {
      near(callCost(LIST_PRICES, model, USAGE, '5m'), at(5, 25, 0.5), 9)
    }
  })

  test('overrides go ahead of the list; bad JSON is ignored', solo('usage-meter'), () => {
    const table = [...parseOverrides('{"opus-5-5":{"in":1,"out":1,"read":1}}'), ...LIST_PRICES]
    near(callCost(table, 'claude-opus-5-5', USAGE, '5m'), (10 + 2500 + 150_000 + 1000) / 1e6, 9)
    expect(parseOverrides('{not json')).toEqual([])
  })

  test('a transcript\'s 1h part of a cache write is priced at 2x, the rest at the TTL given', solo('usage-meter'), () => {
    // 1500 of the 2000 written at 2x, 500 at 1.25x
    near(callCost(LIST_PRICES, 'claude-opus-5-5', USAGE, '5m', 1500), (40 + 500 * 5 + 1500 * 8 + 30_000 + 20_000) / 1e6, 9)
  })

  test('a cold cache costs the write over the read', solo('usage-meter'), () => {
    near(rebuildCost(LIST_PRICES, 'claude-opus-5-5', 200_000, '5m'), (200_000 * (5 - 0.2)) / 1e6, 9)
  })
})

describe('ledger', () => {
  test('a step adds to totals, kind, model, day, bucket and the main thread', solo('usage-meter'), () => {
    const l = ledgerWith(2)
    expect(l.totals.calls).toBe(2)
    near(l.byKind.main?.cost, 0.12, 9)
    expect(l.byModel['claude-opus-5-5']?.calls).toBe(2)
    expect(l.byDay['2026-10-22']?.calls).toBe(2)
    expect(l.histCalls).toEqual([0, 2, 0, 0, 0])
    expect(l.last.mainCtx).toBe(152_010)
  })

  test('calls an agent made before its spawn answered move to the kind it turned out to be', solo('usage-meter'), () => {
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

  test('days follow the engine time zone, not the module environment', solo('usage-meter'), () => {
    // 02:00 UTC on Oct 23 is 19:00 on Oct 22 at UTC-7 (offset 420)
    expect(dayKey(Date.UTC(2026, 9, 23, 2, 0), 420)).toBe('2026-10-22')
    expect(dayKey(Date.UTC(2026, 9, 23, 2, 0), 0)).toBe('2026-10-23')
  })

  test("a resumed session adds the engine's figure from earlier processes", solo('usage-meter'), () => {
    const l = ledgerWith(1)
    const resumed = { ...l, engine: { ...l.engine, costBase: 2 } }
    expect(withEngine(resumed, { cost: { usd: 0.5 }, context: { window: 200_000 }, rateLimits: [] }).engine.costUsd).toBe(2.5)
    expect(withEngine(l, { cost: { usd: 0.5 }, context: { window: 200_000 }, rateLimits: [] }).engine.costUsd).toBe(0.5)
  })

  test('a session in two month folders counts once, the newer file; the month view reads one per session', solo('usage-meter'), () => {
    const old = { ...ledgerWith(1), updatedAt: OCT_22 }
    const newer = { ...ledgerWith(3), path: '/m/2026-11/s1.json', updatedAt: OCT_22 + 1000 }
    const other = { ...ledgerWith(2), sessionId: 's2', updatedAt: OCT_22 }
    const kept = latestBySession([newer, other, old])
    expect(kept.map(l => [l.sessionId, l.totals.calls])).toEqual([['s1', 3], ['s2', 2]])
    expect(latestBySession([old, newer])[0]?.path).toBe('/m/2026-11/s1.json')
    const view = buildMonthView('2026-10', latestBySession([old, newer, other]), OCT_22)
    expect(view.sessions).toBe(2)
    expect(view.calls).toBe(5)
  })

  test('families: Mythos is Fable, an unknown model is other', solo('usage-meter'), () => {
    expect(familyOf('claude-mythos-5-2')).toBe('fable')
    expect(familyOf('claude-fable-5-1')).toBe('fable')
    expect(familyOf('claude-haiku-5-5')).toBe('haiku')
    expect(familyOf('mystery-model')).toBe('other')
    expect(isPriced(LIST_PRICES, 'claude-sonnet-5')).toBe(true)
    expect(isPriced(LIST_PRICES, 'mystery-model')).toBe(false)
  })

  test('pace projects the month from the days gone', solo('usage-meter'), () => {
    near(pace(100, '2026-10', Date.UTC(2026, 9, 11, 0, 0), 0), 310, 6)
    expect(pace(100, '2026-09', Date.UTC(2026, 9, 11, 0, 0), 0)).toBe(100)
  })
})

describe('format and report', () => {
  test('the status entry shows what is known', solo('usage-meter'), () => {
    const l = { ...ledgerWith(3), engine: { costUsd: 4.1, rateLimits: [{ kind: 'five_hour', percentUsed: 41 }], rateLimitKinds: ['five_hour'] } }
    const month = buildMonthView('2026-10', [], OCT_22)
    const text = statusText({ ledger: l, month: { ...month, cost: 300 }, monthKey: '2026-10', budget: 500, isWorking: false, cacheLeftMs: 180_000 })
    expect(text).toBe('5h 41% · 152k ctx · $0.06/call · session $4.10 · Oct $300 of $500 · cache 3m')
    // with the band showing the context, the status leaves it out
    const withBand = statusText({ ledger: l, month: { ...month, cost: 300 }, monthKey: '2026-10', budget: 500, isWorking: false, cacheLeftMs: 180_000, hasBand: true })
    expect(withBand).toBe('5h 41% · $0.06/call · session $4.10 · Oct $300 of $500 · cache 3m')
    expect(statusParts({ ledger: l, month: { ...month, cost: 300 }, monthKey: '2026-10', budget: 500, isWorking: false, cacheLeftMs: 180_000, hasBand: true })).toEqual({
      limits: '5h 41%',
      rest: '$0.06/call · session $4.10 · Oct $300 of $500 · cache 3m',
    })
    expect(usd(1234.5)).toBe('$1,235')
  })

  test('a session that just opened shows the limits another session last saw, until its own measure', solo('usage-meter'), () => {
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
    expect(statusText({ ledger: fresh, month, monthKey: '2026-10', budget: 0, isWorking: false })).toBe('5h 23% · session $0.00 · Oct $0.06')
  })

  test('once its own measure reports no limits (no subscription), the status shows none, not another session\'s', solo('usage-meter'), () => {
    const fresh = newLedger({ sessionId: 's2', path: '/m/2026-10/s2.json', startedAt: OCT_22, cwd: 'C:/git/demo' })
    const measured = withEngine(fresh, { context: { window: 200_000 }, rateLimits: [] })
    const other = {
      ...ledgerWith(1),
      updatedAt: OCT_22 - 60_000,
      engine: { rateLimits: [{ kind: 'five_hour', percentUsed: 23 }], rateLimitKinds: ['five_hour'] },
    }
    const month = buildMonthView('2026-10', [other], OCT_22)
    expect(statusText({ ledger: measured, month, monthKey: '2026-10', budget: 0, isWorking: false })).toBe('session $0.00 · Oct $0.06')
  })

  test('the pane says once why no rate limits show', solo('usage-meter'), () => {
    const fresh = withEngine(newLedger({ sessionId: 's0', path: '/m/2026-10/s0.json', startedAt: OCT_22, cwd: 'C:/git/demo' }), {
      context: { window: 200_000 },
      rateLimits: [],
    })
    const rows = paneSections({
      ledger: fresh,
      month: null,
      monthKey: '2026-10',
      now: OCT_22 + 5000,
      tzOffset: 0,
      budget: 0,
      ttl: '1h',
      ttlSource: 'learned',
      subagentTtl: '5m',
      subagentTtlSource: 'default',
      prices: LIST_PRICES,
    }).flatMap(section => section.rows.map(rowText))
    expect(rows.filter(row => row.startsWith('rate limits'))).toEqual([
      'rate limits: none reported (only on Pro, Max and Ultra plans, or behind a gateway spend limit)',
    ])
  })

  test('engine versus estimate says how far apart they are', solo('usage-meter'), () => {
    expect(versus(undefined, 1.2)).toBe('est. $1.20 (no engine figure yet)')
    expect(versus(2, 2.2)).toBe('engine $2.00 · est. $2.20 (est. 10% above)')
    expect(versus(2, 1.5)).toBe('engine $2.00 · est. $1.50 (est. 25% below)')
    expect(versus(2, 2.001)).toBe('engine $2.00 · est. $2.00 (est. matches)')
  })

  test('a session with no call yet says so, and the pane asks for every row it has', solo('usage-meter'), () => {
    const fresh = newLedger({ sessionId: 's0', path: '/m/2026-10/s0.json', startedAt: OCT_22, cwd: 'C:/git/demo' })
    const sections = paneSections({
      ledger: fresh,
      month: null,
      monthKey: '2026-10',
      now: OCT_22 + 5000,
      tzOffset: 0,
      budget: 0,
      ttl: '1h',
      ttlSource: 'learned',
      subagentTtl: '5m',
      subagentTtlSource: 'default',
      prices: LIST_PRICES,
    })
    const rows = sections.flatMap(section => section.rows.map(rowText))
    expect(rows).toContain('cache TTL main 1h (learned) · agents 5m (default) · no call yet')
    expect(rows).toContain('demo (this) · spent $0.00 · no call yet')
    expect(paneRows(sections)).toBe(sections.length * 2 + 1 + rows.length)
    expect(dur(3_600_000)).toBe('1h')
    expect(dur(3_900_000)).toBe('1h 5m')
  })

  test('the report counts PRs from gh and leaves them out where gh could not say', solo('usage-meter'), () => {
    expect(countPrs('[{"number":1},{"number":2}]')).toBe(2)
    expect(countPrs('no git remotes found')).toBeUndefined()
    const l = { ...ledgerWith(2), repo: { root: 'C:/git/demo', name: null, branch: 'main' } }
    const report = buildReport({
      month: '2026-10',
      ledgers: [l],
      output: [
        { root: 'C:/git/demo', commits: 4, added: 100, removed: 20, prs: { opened: 3, merged: 2 } },
        { root: 'C:/git/local', commits: 1, added: 1, removed: 0, prError: 'no git remote' },
      ],
      generatedAt: OCT_22,
      tzOffset: 0,
      ledgerRoot: '/m',
      version: 'test',
    })
    expect(report.md).toContain('| PRs opened / merged (yours, gh) | 3 / 2 (1 of 2 repos) |')
    expect(report.md).toContain('| Spend per merged PR | $0.06 |')
    expect(report.md).toContain('No PR counts for `C:/git/local`: no git remote')
  })

  test('git shortstat output counts commits and lines', solo('usage-meter'), () => {
    const out = '@abc\n\n 2 files changed, 10 insertions(+), 3 deletions(-)\n@def\n\n 1 file changed, 1 insertion(+)\n'
    expect(parseShortstat(out)).toEqual({ commits: 2, added: 11, removed: 3 })
  })

  test('the report sums the month and writes one CSV row per session', solo('usage-meter'), () => {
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

/** Where the session is: a test moves it by changing the fields. */
type Where = { cwd: string; repo: { root: string; remote: null; internal: false; name: null } | null }
const DEMO: Where = { cwd: 'C:\\git\\demo', repo: { root: 'C:\\git\\demo', remote: null, internal: false, name: null } }

const world = (on: On, files: Map<string, string>, statuses: string[], toasts: string[] = [], where: Where = DEMO) => {
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: where.cwd }))
  on('session.repo', () => ({ value: where.repo }))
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
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
}

test('a model call is priced, shown and written to the ledger', solo('usage-meter'), async ($, on) => {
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
  // no band is drawn here, so the status entry keeps the context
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

// The desktop app starts a session ahead of time in a spare folder (~/.claude/spares/spare-XXXX), not a repository,
// and moves it to the project when the person picks one. The ledger was described once, at the start, so /meter named
// the session after the spare folder and booked its spend to no repository.
test('a session that started in a spare folder is described again once it has moved to the project', solo('usage-meter'), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  const where: Where = { cwd: 'C:\\Users\\dev\\.claude\\spares\\spare-0lGnTX', repo: null }
  world(on, files, [], [], where)
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn' as const, usage: { ...USAGE, model: 'claude-opus-5-5' } }
  })

  await $.session.start({ cwd: where.cwd, surface: 'desktop', isInteractive: true })
  await clock.settle()
  where.cwd = 'C:\\git\\demo'
  where.repo = { root: 'C:\\git\\demo', remote: null, internal: false, name: null }
  await $.turn.start({ text: 'hi', turnId: 't1' })
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', effort: 'high', messageCount: 1 })
  let read = await stream.next()
  while (read.done !== true) read = await stream.next()
  await clock.settle()
  await clock.advance(15_000)

  const ledger = JSON.parse(files.get('C:\\Users\\dev\\.claude\\usage-meter\\2026-10\\sess-1.json') ?? '{}') as Ledger
  expect(ledger.cwd).toBe('C:/git/demo')
  expect(ledger.repo).toEqual({ root: 'C:/git/demo', name: null, branch: 'main' })
})

test('a session with no model calls writes no ledger', solo('usage-meter'), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await clock.advance(60_000)
  await $.session.end({ sessionId: 'sess-1', reason: 'other', resume: { id: 'sess-1' } })
  await clock.settle()
  expect([...files.keys()]).toEqual([])
})

test('the cache TTL in the settings prices main and agent cache writes', solo('usage-meter'), async ($, on) => {
  const files = new Map<string, string>()
  const statuses: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, statuses)
  on('settings.read', () => ({ value: { promptCacheTtl: '1h', subagentPromptCacheTtl: '1h' } }))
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
  for (const agentId of [undefined, 'a1']) {
    const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1, ...(agentId === undefined ? {} : { agentId }) })
    let read = await stream.next()
    while (read.done !== true) read = await stream.next()
  }
  await clock.advance(15_000)
  const ledger = JSON.parse(files.get('C:\\Users\\dev\\.claude\\usage-meter\\2026-10\\sess-1.json') ?? '{}') as Ledger
  near(ledger.byKind.main?.cost, 0.06604, 6)
  near(ledger.agents.a1?.acc.cost, 0.06604, 6)
})

test('a model with no list price is priced as Opus 5.5 and said once: a toast per model per process', solo('usage-meter'), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  const toasts: string[] = []
  world(on, files, [], toasts)
  const models = ['claude-newmodel-9', 'claude-newmodel-9', 'claude-opus-5-5']
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn' as const, usage: { ...USAGE, model: models.shift() ?? '' } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  for (let i = 0; i < 3; i++) {
    const stream = $.turn.step({ turnId: 't1', index: i, model: 'claude-opus-5-5', messageCount: 1 })
    let read = await stream.next()
    while (read.done !== true) read = await stream.next()
  }
  await clock.advance(15_000)
  expect(toasts.filter(t => t.includes('no list price'))).toEqual([
    "usage-meter: claude-newmodel-9 has no list price; its calls are estimated at Opus 5.5's. priceOverrides sets one.",
  ])
  const ledger = JSON.parse(files.get('C:\\Users\\dev\\.claude\\usage-meter\\2026-10\\sess-1.json') ?? '{}') as Ledger
  near(ledger.byModel['claude-newmodel-9']?.cost, 2 * 0.06004, 6)
})

// #84: the footer's memory of the band (module state) starts fresh when the plugin loads again.
describe('the footer starts clean after a reload', () => {
  const fake = { clock: { after: () => undefined } } as unknown as Parameters<typeof besideMoved>[0]

  test('resetFooter forgets that the beside cell was drawn', () => {
    besideMoved(fake, true)
    expect(isBesideDrawn()).toBe(true)
    resetFooter()
    expect(isBesideDrawn()).toBe(false)
  })

  test('an alarm swapping for the other kind moves the band: the key says whether the alarm says the context', () => {
    expect(bandKey('usage-meter', true)).not.toBe(bandKey('usage-meter', false))
    // only usage-meter's alarms have the two kinds; the gauge and others are one key each
    expect(bandKey('usage-meter/rest', true)).toBe(bandKey('usage-meter/rest', false))
    expect(bandKey('inbox-batcher', true)).toBe(bandKey('inbox-batcher', false))
    expect(bandKey(undefined, true)).toBe(bandKey(undefined, false))
  })
})

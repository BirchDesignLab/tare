import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { solo } from '../solo'

import type { Ledger, LiveRow, MonthView, RateLimit, TrailSample } from '../../hooks/features/usage-meter/state'
import { fillEta, forecastSection, statusEtas, withBurn, withTrail } from '../../hooks/features/usage-meter/forecast'
import { statusText } from '../../hooks/features/usage-meter/format'
import { buildMonthView, newLedger, parseLedger, withEngine } from '../../hooks/features/usage-meter/ledger'

// The forecast: when a limit window fills at the current pace, from 5-minute readings merged across live sessions.
const MIN = 60_000
const T0 = Date.UTC(2026, 11, 1, 12, 0)
const iso = (ms: number): string => new Date(ms).toISOString()
const FIVE: RateLimit = { kind: 'five_hour', percentUsed: 26, resetsAt: iso(T0 + 180 * MIN) }
const at = (minutes: number, pct: number, kind = 'five_hour'): TrailSample => ({ kind, at: T0 + minutes * MIN, pct })
// 20, 23, 26 over ten minutes: 36%/h, full 74 points after 12:10, at 14:13; the window resets at 15:00.
const RISING = [at(0, 20), at(5, 23), at(10, 26)]
const NOW = T0 + 11 * MIN

const fresh = (): Ledger => newLedger({ sessionId: 's1', path: '/m/2026-12/s1.json', startedAt: T0 - 60 * MIN, cwd: 'C:/git/demo' })
const measured = (limits: RateLimit[], trail?: TrailSample[]): Ledger => {
  const l = withEngine(fresh(), { context: { window: 200_000 }, rateLimits: limits })
  return trail === undefined ? l : { ...l, trail }
}
const monthWith = (rows: LiveRow[]): MonthView => ({ ...buildMonthView('2026-12', [], NOW), live: rows })
const row = (over: Partial<LiveRow>): LiveRow => ({ sessionId: 's2', label: 'api@main', ctx: 0, cost: 0, lastMainAt: NOW, updatedAt: NOW, ...over })

describe('forecast maths', () => {
  test('a rising trail fills before the reset: shown, with the pace', solo('usage-meter'), () => {
    const f = fillEta(RISING, FIVE, NOW)
    expect('eta' in f && iso(f.eta).slice(11, 16)).toBe('14:13')
    expect('eta' in f && Math.round(f.perHour)).toBe(36)
  })

  test('hidden: too few readings, too short a span, flat, falling, fills after the reset, no reset time', solo('usage-meter'), () => {
    const why = (trail: TrailSample[], limit: RateLimit = FIVE): string | undefined => {
      const f = fillEta(trail, limit, NOW)
      return 'why' in f ? f.why : undefined
    }
    expect(why(RISING.slice(1))).toBe('needs 3 readings over 10 minutes')
    expect(why([at(2, 20), at(5, 23), at(10, 26)])).toBe('needs 3 readings over 10 minutes')
    expect(why([at(0, 20), at(5, 20), at(10, 20)])).toBe('not rising')
    expect(why([at(0, 26), at(5, 23), at(10, 20)])).toBe('not rising')
    expect(why([at(0, 20), at(5, 20.5), at(10, 21)])).toBe('resets first')
    expect(why(RISING, { kind: 'five_hour', percentUsed: 26 })).toBe('no reset time')
    expect(why([at(0, 98), at(5, 99), at(10, 100)])).toBe('at the limit')
    expect(why(RISING.map(s => ({ ...s, kind: 'spend_limit' })), { ...FIVE, kind: 'spend_limit' })).toBe('not a 5h or 7d window')
  })

  test('readings from before the window reset are left out', solo('usage-meter'), () => {
    // The window began at 11:55: 80 and 90 belong to the one before it.
    const limit = { kind: 'five_hour', percentUsed: 6, resetsAt: iso(T0 + 295 * MIN) }
    const f = fillEta([at(-20, 80), at(-10, 90), at(0, 2), at(5, 4), at(10, 6)], limit, NOW)
    expect('eta' in f && iso(f.eta).slice(11, 16)).toBe('16:05')
  })

  test('merging adds samples, it is not a sum: two sessions make three readings', solo('usage-meter'), () => {
    const own = measured([FIVE], [at(0, 20), at(10, 26)])
    expect(statusEtas(own, null, NOW, 0)).toEqual({})
    const month = monthWith([row({ trail: [at(5, 23)] })])
    expect(statusEtas(own, month, NOW, 0)).toEqual({ five_hour: '14:13' })
  })

  test('samples every 5 minutes per 5h and 7d window, 24 each; spend limits and no limits add nothing', solo('usage-meter'), () => {
    const seven = { kind: 'seven_day', percentUsed: 40, resetsAt: iso(T0 + 3 * 24 * 60 * MIN) }
    const spend = { kind: 'spend_limit', percentUsed: 10 }
    let l = withTrail(fresh(), [FIVE, seven, spend], T0)
    expect(l.trail?.map(s => s.kind)).toEqual(['five_hour', 'seven_day'])
    expect(withTrail(l, [FIVE, seven], T0 + 4 * MIN).trail).toHaveLength(2)
    for (let i = 1; i <= 30; i++) l = withTrail(l, [FIVE, seven], T0 + i * 5 * MIN)
    expect(l.trail?.filter(s => s.kind === 'five_hour')).toHaveLength(24)
    expect(l.trail?.at(-1)?.at).toBe(T0 + 150 * MIN)
    const none = fresh()
    expect(withTrail(none, [], T0)).toBe(none)
  })

  test('spend lands in 5-minute buckets, the newest 12', solo('usage-meter'), () => {
    let l = withBurn(withBurn(fresh(), T0 + 1000, 0.5), T0 + 4 * MIN, 0.25)
    expect(l.burn).toEqual([{ at: T0, cost: 0.75 }])
    for (let i = 1; i <= 20; i++) l = withBurn(l, T0 + i * 5 * MIN, 1)
    expect(l.burn).toHaveLength(12)
    expect(l.burn?.[0]?.at).toBe(T0 + 45 * MIN)
  })
})

describe('forecast surfaces', () => {
  test('the status segment carries the fill time after the window', solo('usage-meter'), () => {
    const l = measured([FIVE], RISING)
    const etas = statusEtas(l, null, NOW, 0)
    expect(statusText({ ledger: l, month: null, monthKey: '2026-12', budget: 0, isWorking: false, etas })).toBe('session $0.00 · 5h 26%→14:13')
    expect(statusText({ ledger: l, month: null, monthKey: '2026-12', budget: 0, isWorking: false })).toBe('session $0.00 · 5h 26%')
  })

  test('/meter shows both windows and each live session\'s share of the last hour', solo('usage-meter'), () => {
    const seven = { kind: 'seven_day', percentUsed: 40, resetsAt: iso(T0 + 3 * 24 * 60 * MIN) }
    const l = { ...measured([FIVE, seven], RISING), burn: [{ at: T0 - 120 * MIN, cost: 9 }, { at: T0, cost: 1 }] }
    const month = monthWith([row({ burn: [{ at: T0 + 5 * MIN, cost: 3 }] }), row({ sessionId: 's3', label: 'old@dev' })])
    expect(forecastSection({ ledger: l, month, now: NOW, tzOffset: 0 })).toEqual({
      heading: 'Limits forecast',
      rows: [
        '5h 26% · full about 14:13 at this pace (+36%/h) · resets 15:00',
        '7d 40% · no forecast: needs 3 readings over 10 minutes · resets Dec 4 12:00',
        'last hour $4.00: api@main 75% · demo (this) 25%',
      ],
    })
  })

  test('old ledgers without the new fields parse and show no forecast; no limits (a Team seat) show nothing', solo('usage-meter'), () => {
    const { trail: _t, burn: _b, ...old } = measured([FIVE])
    const parsed = parseLedger(JSON.stringify(old))
    expect(parsed).not.toBeNull()
    if (parsed === null) return
    expect(statusEtas(parsed, null, NOW, 0)).toEqual({})
    expect(forecastSection({ ledger: parsed, month: null, now: NOW, tzOffset: 0 })?.rows).toEqual([
      '5h 26% · no forecast: needs 3 readings over 10 minutes · resets 15:00',
      'last hour: no spend recorded',
    ])
    const team = measured([], RISING)
    expect(statusEtas(team, null, NOW, 0)).toEqual({})
    expect(forecastSection({ ledger: team, month: null, now: NOW, tzOffset: 0 })).toBeUndefined()
  })
})

const world = (on: On, files: Map<string, string>, statuses: string[], toasts: string[]) => {
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: 'C:\\git\\demo' }))
  on('session.repo', () => ({ value: null }))
  on('session.version', () => ({ value: { version: '2.1.311' } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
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
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_, e) {
    const usage = { input_tokens: 10, output_tokens: 1000, cache_read_input_tokens: 150_000, cache_creation_input_tokens: 2000, model: 'claude-opus-5-5' }
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn' as const, usage }
  })
}

// One main call, so the ledger has something to write.
const call = async ($: { turn: { start: (i: never) => Promise<unknown>; step: (i: never) => AsyncGenerator<unknown, unknown> } }) => {
  await $.turn.start({ text: 'hi', turnId: 't1' } as never)
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1 } as never)
  let read = await stream.next()
  while (read.done !== true) read = await stream.next()
}
const LEDGER = 'C:\\Users\\dev\\.claude\\usage-meter\\2026-12\\sess-1.json'

// A resumed session's ledger on disk, so one measure makes the third reading without ten minutes of clock.
const seed = (files: Map<string, string>, trail?: TrailSample[]) => {
  const l = { ...fresh(), sessionId: 'sess-1', path: LEDGER, totals: { calls: 1, in: 0, cw: 0, cr: 0, out: 0, cost: 0, ctxSum: 0, peakCtx: 0 } }
  files.set(LEDGER, JSON.stringify(trail === undefined ? l : { ...l, trail }))
}

// 50, 58, then 66 now: full about 21 minutes later, under 30, though 66% is under the 80% alert line.
const measure66 = async ($: { session: { measure: (input: never) => Promise<unknown> } }) => {
  const input = { context: { window: 200_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 66, resetsAt: iso(T0 + 180 * MIN) }], changed: ['rateLimits'] }
  await $.session.measure(input as never)
}

test('a measure adds a reading; the status and the limit alert show a fill under 30 minutes out', solo('usage-meter'), async ($, on) => {
  const files = new Map<string, string>()
  const statuses: string[] = []
  const toasts: string[] = []
  const clock = mock.clock(on, { now: T0 })
  world(on, files, statuses, toasts)
  seed(files, [at(-10, 50), at(-5, 58)])
  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await call($ as never)
  await measure66($ as never)
  await clock.settle()
  expect(statuses.at(-1)).toMatch(/ · 5h 66%→\d\d:\d\d$/)
  expect(toasts.filter(t => t.startsWith('5h limit at 66%, full about '))).toHaveLength(1)
  await clock.advance(15_000)
  const l = JSON.parse(files.get(LEDGER) ?? '{}') as Ledger
  expect(l.trail?.map(s => s.pct)).toEqual([50, 58, 66])
  expect(l.burn?.length).toBe(1)
})

test('forecast off: no reading or spend is kept and the status and alerts are as before', solo('usage-meter', { forecast: false }), async ($, on) => {
  const files = new Map<string, string>()
  const statuses: string[] = []
  const toasts: string[] = []
  const clock = mock.clock(on, { now: T0 })
  world(on, files, statuses, toasts)
  seed(files)
  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await call($ as never)
  await measure66($ as never)
  await clock.settle()
  expect(statuses.at(-1)).toMatch(/ · 5h 66%$/)
  expect(toasts.filter(t => t.includes('limit at'))).toEqual([])
  await clock.advance(15_000)
  const l = JSON.parse(files.get(LEDGER) ?? '{}') as Ledger
  expect(l.totals.calls).toBe(2)
  expect(l.trail).toBeUndefined()
  expect(l.burn).toBeUndefined()
})


import type { ModelUsage, On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { also, MOUNT_MS, solo } from '../solo'

import type { Hold, Ledger } from '../../hooks/features/usage-meter/state'
import { STOPPED, chargeCarry, dropCarry, emptyWaste, holdCarry, isUsualHour, missOf, planPing, toolKey } from '../../hooks/features/usage-meter/cache'
import type { PlanInput, Shape } from '../../hooks/features/usage-meter/cache'
import { paneSections, rowText, wasteRows } from '../../hooks/features/usage-meter/format'
import { buildMonthView, newLedger } from '../../hooks/features/usage-meter/ledger'
import { LIST_PRICES } from '../../hooks/features/usage-meter/pricing'

const MINUTE = 60_000
const OCT_22 = Date.UTC(2026, 9, 22, 18, 0)
const LEDGER_PATH = 'C:\\Users\\dev\\.claude\\usage-meter\\2026-10\\sess-1.json'
const HOLD_PATH = 'C:\\Users\\dev\\.claude\\usage-meter\\keeper\\sess-1.json'

const near = (actual: number | undefined, expected: number, digits: number) =>
  expect(Math.round((actual ?? NaN) * 10 ** digits)).toBe(Math.round(expected * 10 ** digits))

// A 300k main-thread context: a warm call reads it, a cold one writes it.
const WARM: ModelUsage = { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 295_000, cache_creation_input_tokens: 5000 }
const COLD: ModelUsage = { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 20_000, cache_creation_input_tokens: 280_000 }

const plan = (over: Partial<PlanInput>): ReturnType<typeof planPing> =>
  planPing({
    now: OCT_22 + 50 * MINUTE,
    policy: 'auto',
    ttl: '1h',
    cacheAt: OCT_22,
    ctx: 300_000,
    floor: 100_000,
    isWorking: false,
    work: { agents: 0, shells: 0 },
    hold: null,
    gapPings: 0,
    dayPings: 0,
    maxGapPings: 2,
    isUsualHour: true,
    ...over,
  })

// Tests that walk an hour of timers cost ~1 s alone but ran 4-5 s on a loaded CI runner, at the kit's 5 s limit: give them room.
const WALK = { timeoutMs: 15_000 }

describe('keeper plan', () => {
  test('a big idle cache in the usual hours is pinged five minutes before it lapses, twice a gap at most', solo('usage-meter'), () => {
    expect(plan({})).toEqual({ ping: false, willPing: true, reason: 'likely back', at: OCT_22 + 55 * MINUTE })
    expect(plan({ now: OCT_22 + 55.5 * MINUTE }).ping).toBe(true)
    expect(plan({ now: OCT_22 + 55.5 * MINUTE, gapPings: 2 })).toEqual({ ping: false, willPing: false, reason: 'likely back: 2 pings this gap' })
  })

  test('work running holds it longer; a hold wins over the policy and the floor; Let go and off stop it', solo('usage-meter'), () => {
    expect(plan({ gapPings: 5, work: { agents: 1, shells: 0 } }).reason).toBe('work running')
    expect(plan({ isUsualHour: false }).reason).toBe('outside usual hours')
    expect(plan({ ctx: 50_000, hold: 'warm' }).reason).toBe('kept warm')
    expect(plan({ ctx: 50_000 }).reason).toBe('context under the floor')
    expect(plan({ hold: 'let-go' }).willPing).toBe(false)
    expect(plan({ policy: 'off' }).reason).toBe('keeper off')
    expect(plan({ policy: 'by hand' }).reason).toBe('by hand')
    expect(plan({ now: OCT_22 + 61 * MINUTE }).reason).toBe('cache cold')
    expect(plan({ isWorking: true }).reason).toBe('a turn is running')
  })

  test('by hand spends only on Keep warm: not for running work, typing or usual hours', solo('usage-meter'), () => {
    const byHand = { policy: 'by hand' as const }
    expect(plan(byHand)).toEqual({ ping: false, willPing: false, reason: 'by hand' })
    expect(plan({ ...byHand, work: { agents: 1, shells: 2 } }).reason).toBe('by hand')
    expect(plan({ ...byHand, ttl: '5m', now: OCT_22 + 4.5 * MINUTE, work: { agents: 0, shells: 1 } }).ping).toBe(false)
    expect(plan({ ...byHand, now: OCT_22 + 57 * MINUTE, typedAgoMs: 5000 }).ping).toBe(false)
    expect(plan({ ...byHand, hold: 'warm' })).toEqual({ ping: false, willPing: true, reason: 'kept warm', at: OCT_22 + 55 * MINUTE })
    expect(plan({ ...byHand, hold: 'warm', now: OCT_22 + 55.5 * MINUTE }).ping).toBe(true)
  })

  test('a Keep warm gets 12 pings once: a real call ending the gap does not hand it 12 more', solo('usage-meter'), () => {
    const due = { policy: 'by hand' as const, hold: 'warm' as const, now: OCT_22 + 55.5 * MINUTE }
    // Eleven sent on this hold, the gap count back at zero after a call nobody typed: one left.
    expect(plan({ ...due, gapPings: 0, holdPings: 11 }).ping).toBe(true)
    expect(plan({ ...due, gapPings: 0, holdPings: 12 })).toEqual({ ping: false, willPing: false, reason: 'kept warm: 12 pings on this Keep warm' })
    // The gap count no longer caps a hold, and a hold with no count yet starts at none.
    expect(plan({ ...due, gapPings: 12, holdPings: 3 }).ping).toBe(true)
    expect(plan({ ...due, gapPings: 12 }).ping).toBe(true)
    // Work running under auto is still capped by the gap.
    expect(plan({ now: OCT_22 + 55.5 * MINUTE, work: { agents: 1, shells: 0 }, gapPings: 12, isUsualHour: false }).reason).toBe('work running: 12 pings this gap')
  })

  test('a Keep warm stopped by its ping has its own stop: pressed again it tries once more; the auto policy stays stopped for the gap (#77)', solo('usage-meter'), () => {
    const due = { now: OCT_22 + 55.5 * MINUTE, hold: 'warm' as const, gapPings: STOPPED }
    // a stopped gap does not stop a new Keep warm
    expect(plan(due)).toEqual({ ping: true, willPing: true, reason: 'kept warm', at: OCT_22 + 55 * MINUTE })
    // the hold's own stop does, with its reason
    expect(plan({ ...due, holdStop: 'failed' })).toEqual({ ping: false, willPing: false, reason: 'the ping failed' })
    expect(plan({ ...due, holdStop: 'missed' }).reason).toBe('the ping missed the cache')
    expect(plan({ ...due, holdStop: 'nothing-to-fork' }).reason).toBe('nothing to fork until you send a message')
    // the auto policy is unchanged
    expect(plan({ now: OCT_22 + 55.5 * MINUTE, gapPings: STOPPED })).toEqual({ ping: false, willPing: false, reason: 'stopped for this gap' })
  })

  test('a 5m cache is pinged only while work runs; typing near the lapse pings at once', solo('usage-meter'), () => {
    expect(plan({ ttl: '5m', now: OCT_22 + 4.5 * MINUTE }).reason).toBe('no work running')
    expect(plan({ ttl: '5m', now: OCT_22 + 4.5 * MINUTE, work: { agents: 0, shells: 1 } }).ping).toBe(true)
    expect(plan({ now: OCT_22 + 57 * MINUTE, typedAgoMs: 5000, isUsualHour: false })).toMatchObject({ ping: true, reason: 'typing' })
  })

  test('typing pings a 5m cache only in its last minute: a prompt sent sooner reads the cache itself', solo('usage-meter'), () => {
    const typing = { ttl: '5m' as const, typedAgoMs: 5000, isUsualHour: false }
    expect(plan({ ...typing, now: OCT_22 + MINUTE }).ping).toBe(false)
    expect(plan({ ...typing, now: OCT_22 + 3.5 * MINUTE }).ping).toBe(false)
    expect(plan({ ...typing, now: OCT_22 + 4.5 * MINUTE })).toMatchObject({ ping: true, reason: 'typing' })
  })

  test('a ping that found no cache stops typing pings too, for that gap', solo('usage-meter'), () => {
    const typing = { now: OCT_22 + 57 * MINUTE, typedAgoMs: 5000, isUsualHour: false }
    expect(plan(typing).ping).toBe(true)
    expect(plan({ ...typing, gapPings: STOPPED }).ping).toBe(false)
  })

  test('usual hours come from the prompt counts once there are enough', solo('usage-meter'), () => {
    expect(isUsualHour([], 3)).toBe(false)
    expect(isUsualHour([], 9)).toBe(true)
    const hours = Array.from({ length: 24 }, (_, h) => (h === 3 ? 10 : h >= 9 && h <= 17 ? 20 : 0))
    expect(isUsualHour(hours, 3)).toBe(true)
    expect(isUsualHour(hours, 20)).toBe(false)
  })
})

describe('miss causes', () => {
  const shape: Shape = { model: 'claude-opus-5-5', effort: 'high', tools: 'a', system: 's', compactions: 0 }
  const miss = (over: Partial<Parameters<typeof missOf>[0]>) =>
    missOf({ usage: COLD, now: OCT_22 + 10 * MINUTE, ttl: '1h', cacheAt: OCT_22, prev: shape, shape, isResumed: false, ...over })

  test('a call that reads its cache is no miss; the first call of a new session is none either', solo('usage-meter'), () => {
    expect(miss({ usage: WARM })).toBeUndefined()
    expect(miss({ cacheAt: undefined, prev: undefined })).toBeUndefined()
  })

  test('each cause by what changed, in order', solo('usage-meter'), () => {
    expect(miss({ shape: { ...shape, compactions: 1 } })).toBe('compaction')
    expect(miss({ now: OCT_22 + 61 * MINUTE })).toBe('idle past TTL')
    expect(miss({ shape: { ...shape, model: 'claude-sonnet-5-5' } })).toBe('model switch')
    expect(miss({ prev: { ...shape, model: 'claude-opus-4-6' }, shape: { ...shape, model: 'claude-opus-4-6', effort: 'max' } })).toBe('effort change')
    expect(miss({ shape: { ...shape, effort: 'max' } })).toBe('unknown')
    expect(miss({ shape: { ...shape, tools: 'b' } })).toBe('tools changed')
    expect(miss({ shape: { ...shape, system: 't' } })).toBe('system prompt changed')
    expect(miss({})).toBe('unknown')
    expect(miss({ prev: undefined, isResumed: true })).toBe('resume')
  })
})

describe('waste', () => {
  test('carry charges every held result at each later call, and a compaction drops what is held', solo('usage-meter'), () => {
    const held = holdCarry(holdCarry(emptyWaste(), 'Read', 10_000), 'Bash:status poll', 2000)
    const charged = chargeCarry(chargeCarry(held, LIST_PRICES, 'claude-opus-5-5', 50_000), LIST_PRICES, 'claude-opus-5-5', 50_000)
    near(charged.carry.Read?.cost, (2 * 10_000 * 0.2) / 1e6, 9)
    expect(dropCarry(charged).carry.Read).toEqual({ n: 1, tokens: 0, cost: charged.carry.Read?.cost ?? 0 })
    expect(toolKey('PowerShell', 'Start-Sleep 30')).toBe('PowerShell:sleep/wait')
    expect(toolKey('mcp__ccd_session__list_sessions')).toBe('mcp:ccd_session')
  })

  test('the waste rows price each line and their sum', solo('usage-meter'), () => {
    const w = { ...emptyWaste(), misses: { 'idle past TTL': { n: 2, tokens: 600_000, cost: 4.5 }, 'model switch': { n: 1, tokens: 300_000, cost: 2.25 } } }
    const rows = wasteRows(w, { pings: 3, pingCost: 0.25, saves: 1, saved: 2.3, gapPings: 0, dayPings: 3, work: { agents: 0, shells: 0 } }, 20)
    expect(rows[0]).toBe('idle rebuilds 2 · $4.50 (the cache lapsed past its TTL)')
    expect(rows[1]).toBe('in-TTL rebuilds 1 · $2.25: model switch 1 $2.25')
    expect(rows[2]).toBe('keeper: 3 pings $0.25 · 1 rebuild avoided $2.30 · net $2.05')
    expect(rows.at(-1)).toBe("sum $6.75 of $20.0 spent (34%); the lines overlap (a poll's result is carry too)")
  })
})

describe('switchboard', () => {
  test("a live session's row: warm minutes, the next call both ways, the keeper's plan, what it waits on", solo('usage-meter'), () => {
    const other: Ledger = {
      ...newLedger({ sessionId: 's2', path: '/m/2026-10/s2.json', startedAt: OCT_22 - 60 * MINUTE, cwd: 'C:/git/lane' }),
      updatedAt: OCT_22 - 2 * MINUTE,
      engine: { costUsd: 12.5, ctxTokens: 300_000, rateLimits: [], rateLimitKinds: [] },
      last: { mainAt: OCT_22 - 18 * MINUTE, mainCtx: 300_000, mainModel: 'claude-opus-5-5', mainCosts: [] },
      keeper: {
        cacheAt: OCT_22 - 18 * MINUTE,
        pings: 0,
        pingCost: 0,
        saves: 0,
        saved: 0,
        gapPings: 0,
        dayPings: 0,
        reason: 'work running',
        nextAt: OCT_22 + 37 * MINUTE,
        work: { agents: 2, shells: 0 },
        aliveAt: OCT_22 - MINUTE,
        ttl: '1h',
      },
    }
    const sections = paneSections({
      ledger: null,
      month: buildMonthView('2026-10', [other], OCT_22),
      monthKey: '2026-10',
      now: OCT_22,
      tzOffset: 0,
      budget: 0,
      ttl: '1h',
      ttlSource: 'learned',
      subagentTtl: '5m',
      subagentTtlSource: 'default',
      prices: LIST_PRICES,
    })
    const row = sections.find(section => section.heading === 'Live sessions')?.rows[0]
    expect(row === undefined ? '' : rowText(row)).toBe(
      'lane · 300k ctx · cache 42m · next call $0.06 now, $2.40 cold · idle 18m · ping in 37m (work running) · waits on 2 agents · spent $12.5',
    )
    expect(typeof row === 'object' && row.canPing).toBe(true)
  })
})

const world = (on: On, files: Map<string, string>, toasts: string[], settings: Record<string, unknown> = { promptCacheTtl: '1h' }) => {
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: 'C:\\git\\demo' }))
  on('session.repo', () => ({ value: null }))
  on('session.version', () => ({ value: { version: '2.1.308' } }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('settings.read', () => ({ value: settings }))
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
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
}

const answering = (on: On, usages: ModelUsage[]) =>
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: { ...(usages.shift() ?? WARM), model: 'claude-opus-5-5' },
    }
  })

const step = async ($: Engine, turnId: string) => {
  await $.turn.start({ text: 'go', turnId })
  const stream = $.turn.step({ turnId, index: 0, model: 'claude-opus-5-5', effort: 'high', messageCount: 1 })
  let read = await stream.next()
  while (read.done !== true) read = await stream.next()
  await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId, reason: 'answer' })
}

const ledgerOf = (files: Map<string, string>): Ledger => JSON.parse(files.get(LEDGER_PATH) ?? '{}') as Ledger

test('by default the keeper spends nothing unasked', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD])
  let forks = 0
  on('model.fork', () => {
    forks += 1

    return { value: { isAnswered: true, text: 'ok', usage: WARM } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(58 * MINUTE)
  expect(forks).toBe(0)
  expect(ledgerOf(files).keeper?.reason).toBe('by hand')
})

// Split from the test above: each loads the whole plugin and walks an hour of timers, and together they ran at the
// kit's 5 s limit.
test('Keep warm (a hold file) is what makes the by-hand keeper ping', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD])
  let forks = 0
  on('model.fork', () => {
    forks += 1

    return { value: { isAnswered: true, text: 'ok', usage: WARM } }
  })

  await $.session.start({ cwd: 'C:\git\demo', surface: 'desktop', isInteractive: true })
  // Another session's switchboard (or this one's band) asks to keep it warm: the next gap's ping goes out.
  await step($, 't1')
  files.set(HOLD_PATH, JSON.stringify({ hold: 'warm', at: OCT_22 + MINUTE } satisfies Hold))
  await clock.advance(56 * MINUTE)
  expect(forks).toBe(1)
})

// A turn nobody typed (a plugin's wake-up, a digest) is a real call: it ends the idle gap, but the person is not
// back, so the hold stays and its pings keep counting. On a 5m cache so the test walks minutes, not hours.
const FIVE_MINUTE_CACHE = { timeoutMs: MOUNT_MS, options: { ...solo('usage-meter').options, cacheTtl: '5m' } }

test('a call nobody typed ends the gap but not the count of pings on a Keep warm', FIVE_MINUTE_CACHE, async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD, WARM])
  let forks = 0
  on('model.fork', () => {
    forks += 1

    return { value: { isAnswered: true, text: 'ok', usage: WARM } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  files.set(HOLD_PATH, JSON.stringify({ hold: 'warm', at: OCT_22 + 10_000 } satisfies Hold))
  await clock.advance(4.5 * MINUTE)
  expect(forks).toBe(1)
  await step($, 't2')
  await clock.advance(4.5 * MINUTE)
  expect(forks).toBe(2)
  const keeper = ledgerOf(files).keeper
  expect(keeper?.gapPings).toBe(1)
  expect(keeper?.holdPings).toBe(2)
  expect(keeper?.holdAt).toBe(OCT_22 + 10_000)
})

test('a ping whose fork fails stops the keeper for the gap: no retry every tick', FIVE_MINUTE_CACHE, async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD])
  let forks = 0
  on('model.fork', () => {
    forks += 1
    throw new Error('overloaded')
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  files.set(HOLD_PATH, JSON.stringify({ hold: 'warm', at: OCT_22 + 10_000 } satisfies Hold))
  // Due at 4:00; the ticks at 4:20 and 4:40 would send it again.
  await clock.advance(4.9 * MINUTE)
  expect(forks).toBe(1)
  expect(ledgerOf(files).keeper?.gapPings).toBe(STOPPED)
})

/** What tare writes to its store, by key: registered before the world's store, so it sees each write. */
const storeSets = (on: On): Map<string, unknown> => {
  const seen = new Map<string, unknown>()
  on('store.set', {}, (_, e, next) => {
    seen.set(e.key, e.value)

    return next(e)
  })

  return seen
}

// No TTL in the settings: the meter learns it. A full rewrite after an idle gap may be a lapsed 5m cache, or a
// changed system prompt, a tool-list change, an eviction: one such observation must not teach every session.
test('one idle gap that rewrote the cache teaches no TTL; a second one agreeing teaches 5m', solo('usage-meter'), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  const stored = storeSets(on)
  world(on, files, [], {})
  answering(on, [COLD, COLD, COLD])

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(10 * MINUTE)
  await step($, 't2')
  expect(stored.get('learnedTtl')).toBeUndefined()
  await clock.advance(10 * MINUTE)
  await step($, 't3')
  expect(stored.get('learnedTtl')).toMatchObject({ ttl: '5m' })
})

test('a rewrite the ledger puts down to another cause (a compaction) is no sign of the TTL', solo('usage-meter'), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  const stored = storeSets(on)
  world(on, files, [], {})
  answering(on, [COLD, COLD, COLD])
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'Summary.', toolUses: [] }] }) as never)

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(10 * MINUTE)
  await step($, 't2')
  await clock.advance(10 * MINUTE)
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'go', toolUses: [] }] } as never)
  await step($, 't3')
  expect(stored.get('learnedTtl')).toBeUndefined()
})

test('the keeper pings before the 1h cache lapses, and the call after the lapse reads it: a rebuild avoided', solo('usage-meter', { keeper: 'auto' }, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD, WARM])
  const forks: string[] = []
  on('model.fork', (_, e) => {
    forks.push(e.prompt)

    return { value: { isAnswered: true, text: 'ok', usage: { input_tokens: 16, output_tokens: 4, cache_read_input_tokens: 295_000, cache_creation_input_tokens: 5000 } } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(54 * MINUTE)
  expect(forks).toHaveLength(0)
  await clock.advance(2 * MINUTE)
  expect(forks).toEqual(['Reply with the single word: ok'])
  await clock.advance(14 * MINUTE)
  await step($, 't2')
  await clock.advance(20_000)
  const l = ledgerOf(files)
  expect(l.keeper?.pings).toBe(1)
  expect(l.keeper?.saves).toBe(1)
  near(l.keeper?.saved, (300_010 * (4 * 2 - 0.2)) / 1e6, 6)
  // The ping is in the ledger as its own kind, and the main thread's last call is the real one.
  expect(l.byKind.keeper?.calls).toBe(1)
  expect(l.last.mainCosts).toHaveLength(2)
  expect(l.waste?.misses).toEqual({})
})

test('Let it go writes the hold file, and the keeper sends no ping in that gap', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD])
  let forks = 0
  on('model.fork', () => {
    forks += 1

    return { value: { isAnswered: true, text: 'ok', usage: WARM } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  // Another session's switchboard lets this one go.
  files.set(HOLD_PATH, JSON.stringify({ hold: 'let-go', at: OCT_22 + MINUTE } satisfies Hold))
  await clock.advance(58 * MINUTE)
  expect(forks).toBe(0)
  expect(ledgerOf(files).keeper?.reason).toBe('let cool')
})

test('a miss inside the TTL is named, priced and toasted', solo('usage-meter'), async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, toasts)
  answering(on, [COLD, COLD])

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(5 * MINUTE)
  await step($, 't2')
  await clock.advance(20_000)
  const l = ledgerOf(files)
  expect(l.waste?.misses.unknown?.n).toBe(1)
  near(l.waste?.misses.unknown?.cost, (280_000 * (4 * 2 - 0.2)) / 1e6, 6)
  expect(toasts.some(text => text.startsWith('cache rebuilt (unknown): 280k written again'))).toBe(true)
})

test('a prompt into a big cold cache asks first; Cancel holds it back and puts it in the box', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD])
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true }
  })
  const asked: string[] = []
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const question = e.questions[0]?.question ?? ''
    asked.push(question)

    return { result: { questions: e.questions, answers: { [question]: 'Cancel' } } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(61 * MINUTE)
  const sent = await $.prompt.submit({ text: 'carry on', origin: { kind: 'composer' }, wait: false })
  expect(asked[0]).toBe('The cache is cold on 300k: this prompt writes it again, about $2.40 (a warm call reads it for $0.06). Send it?')
  expect(sent.drop).toBe('held back: the cache is cold; the prompt is back in the box.')
  expect(filled).toEqual(['carry on'])
})

const BAND = {
  plugin: 'tare',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: { hasSurvey: false, isWorking: false, isCollapsed: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
} as const

test('with the handoff feature on, Hand off on the handover row and in the cold-send guard starts handoff directly', also(solo('usage-meter', {}, WALK), 'handoff'), async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, toasts)
  answering(on, [COLD])
  // No /handoff command run: usage-meter calls handoff's startHandoff, which opens its pane and writes behind it.
  const ran: string[] = []
  on('command.run', { command: 'handoff' }, (_, e) => {
    ran.push(`handoff ${e.args}`.trim())

    return { text: '' }
  })
  const opened: string[] = []
  on('ui.open', (_, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('prompt.fill', () => ({ isFilled: true }))
  const options: string[][] = []
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const question = e.questions[0]
    options.push((question?.options ?? []).map(o => o.label))

    return { result: { questions: e.questions, answers: { [question?.question ?? '']: 'Hand off instead' } } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(20_000)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ key: 'hide-handover' })).toBeDefined()
    if (surface === 'desktop') await ui.press({ key: 'hand-off-handover' })
    await ui.unmount()
  }
  await clock.advance(1)
  expect(opened).toEqual(['handoff'])
  expect(toasts.some(text => text.startsWith('writing the handoff from the'))).toBe(true)

  await clock.advance(61 * MINUTE)
  const sent = await $.prompt.submit({ text: 'carry on', origin: { kind: 'composer' }, wait: false })
  expect(options[0]).toEqual(['Send', 'Compact first', 'Hand off instead', 'Cancel'])
  expect(sent.drop).toBe('held back: the cache is cold. /handoff writes the handoff from the transcript; the prompt is back in the box.')
  await clock.advance(1)
  // The press found the cache warm (a fork); the guard's Hand off instead writes from the transcript, as /handoff transcript.
  const started = toasts.filter(text => text.startsWith('writing the handoff from the'))
  expect(started).toHaveLength(2)
  expect(started[1]).toStartWith('writing the handoff from the transcript')
  expect(ran).toEqual([])
})

test('with the handoff feature off, the handover row offers Hide alone and the cold-send guard no Hand off', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, [])
  answering(on, [COLD])
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Hand off', source: 'plugin' }] }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('prompt.fill', () => ({ isFilled: true }))
  const options: string[][] = []
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const question = e.questions[0]
    options.push((question?.options ?? []).map(o => o.label))

    return { result: { questions: e.questions, answers: { [question?.question ?? '']: 'Cancel' } } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(20_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ key: 'hide-handover' })).toBeDefined()
  expect(await ui.find({ key: 'hand-off-handover' })).toBeUndefined()
  await ui.unmount()

  await clock.advance(61 * MINUTE)
  await $.prompt.submit({ text: 'carry on', origin: { kind: 'composer' }, wait: false })
  expect(options[0]).toEqual(['Send', 'Compact first', 'Cancel'])
})

// What /compact does in the engine, as far as a plugin sees it: a main-thread session.compact event whose trigger is
// `manual` (a plugin's own $.session.compact() runs with trigger `plugin` and no instructions, and is refused in the
// desktop app). `ran` collects what was sent; `events` what the session.compact hooks saw.
const typedCompact = ($: Engine, on: On, summary: () => unknown, inline = true) => {
  const ran: string[] = []
  const events: { trigger: unknown; instructions: unknown }[] = []
  on('session.compact', (_, e) => {
    events.push({ trigger: e.trigger, instructions: e.instructions })
    return summary() as never
  })
  on('command.run', { command: 'compact' }, async (_, e) => {
    ran.push(`/${e.command} ${e.args}`.trim())
    if (inline) await fire()
    return { text: '' }
  })
  // The engine runs a queued /compact later, at idle; `fire` is that moment, or a /compact the person typed.
  const fire = async () => {
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [] }] } as never)
  }
  return { ran, events, fire }
}
const SUMMARY = { messages: [{ role: 'user', text: 'Summary.', toolUses: [] }] }

// #29: a refused compaction looked like a dead button, and "Compact first" sent the prompt cold anyway.
for (const surface of ['terminal', 'desktop'] as const) {
  test(`the band Compact (${surface}) sends /compact as typed, says when it finishes and why when it is refused`, solo('usage-meter', {}, WALK), async ($, on) => {
    const files = new Map<string, string>()
    const toasts: string[] = []
    const clock = mock.clock(on, { now: OCT_22 })
    world(on, files, toasts)
    answering(on, [COLD])
    let refuse = true
    const { ran, events } = typedCompact($, on, () => (refuse ? { skip: 'nothing to compact yet' } : SUMMARY))

    await $.session.start({ cwd: 'C:\\git\\demo', surface, isInteractive: true })
    await step($, 't1')
    await clock.advance(20_000)
    for (const shouldRefuse of [true, false]) {
      refuse = shouldRefuse
      const ui = await $.ui.mount({ ...BAND, surface })
      await ui.press({ key: 'compact-handover' })
      await ui.unmount()
      await clock.advance(1)
    }
    expect(toasts.filter(t => t.startsWith('Compact'))).toEqual(['Compact refused: nothing to compact yet', 'Compacted.'])
    // #29: the same /compact on both surfaces, not $.session.compact() (trigger plugin, refused in the desktop app)
    expect(ran).toEqual(['/compact', '/compact'])
    expect(events.map(e => e.trigger)).toEqual(['manual', 'manual'])
  })
}

// $.command.run settles when /compact is queued; the compaction runs later. The toast comes when it does, once.
test('a queued /compact that runs after the button returned says Compacted. once; a typed /compact says nothing', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, toasts)
  answering(on, [COLD])
  let veto: string | undefined
  const { ran, fire } = typedCompact($, on, () => (veto === undefined ? SUMMARY : { skip: veto }), false)
  const said = () => toasts.filter(t => t.startsWith('Compact'))

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'terminal', isInteractive: true })
  await step($, 't1')
  await clock.advance(20_000)
  const press = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    await ui.press({ key: 'compact-handover' })
    await ui.unmount()
    await clock.advance(1)
  }

  await fire() // typed, nothing pending
  expect(said()).toEqual([])
  await press()
  expect(ran).toEqual(['/compact'])
  expect(said()).toEqual([]) // queued, not run yet
  await fire()
  expect(said()).toEqual(['Compacted.'])
  await fire() // a typed /compact afterwards: the ask is spent
  expect(said()).toEqual(['Compacted.'])

  veto = 'nothing to compact yet'
  await press()
  await fire()
  await fire()
  expect(said()).toEqual(['Compacted.', 'Compact refused: nothing to compact yet'])
})

test('an ask no compaction answers expires: a typed /compact later says nothing', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, toasts)
  answering(on, [COLD])
  const { fire } = typedCompact($, on, () => SUMMARY, false)

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'terminal', isInteractive: true })
  await step($, 't1')
  await clock.advance(20_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'compact-handover' })
  await ui.unmount()
  await clock.advance(11 * MINUTE)
  await fire()
  expect(toasts.filter(t => t.startsWith('Compact'))).toEqual([])
})

// #29, owner test 2026-12-18 (desktop, idle): the engine holds a queued command until the next submit, so a
// $.command.run for it does not settle at idle. The button must not wait on it (a spinner, nothing ran) and says so.
test('the band Compact does not wait for a /compact that only runs with the next message', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, toasts)
  answering(on, [COLD])
  on('session.compact', () => SUMMARY as never)
  on('command.run', { command: 'compact' }, () => new Promise(() => undefined)) // queued; settles never, at idle
  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  await clock.advance(20_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const pressed = ui.press({ key: 'compact-handover' }).then(() => 'returned')
  const result = await Promise.race([pressed, new Promise(r => setTimeout(() => r('spinning'), 200))])
  expect(result).toBe('returned')
  await ui.unmount()
  await clock.advance(1)
  expect(toasts.filter(t => t.startsWith('Queued')).concat(toasts.filter(t => t.startsWith('Sent')))).toEqual(['Queued: /compact runs with your next message.'])
  // the answer path stays: when the queued /compact does run
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [] }] } as never)
  expect(toasts.filter(t => t.startsWith('Compact'))).toEqual(['Compacted.'])
})

// A /compact the engine will not run (no command, a turn guard) says why in the toast.
test('when the engine refuses the /compact itself, the toast says why', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, toasts)
  answering(on, [COLD])
  on('command.run', { command: 'compact' }, () => {
    throw new Error('past a Stop')
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'terminal', isInteractive: true })
  await step($, 't1')
  await clock.advance(20_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'compact-handover' })
  await ui.unmount()
  await clock.advance(1)
  const said = toasts.filter(t => t.startsWith('Compact'))
  expect(said).toHaveLength(1)
  expect(said[0]).toMatch(/^Compact refused: .*command\.run/)
})

// Desktop app: it draws its own prompt box, which $.prompt.fill cannot write (no_composer), so Cancel and Compact first
// dropped the prompt while saying "The prompt is back in the box".
test('the cold-send guard keeps the prompt in its message where the box cannot be refilled', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, toasts)
  answering(on, [COLD])
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'Summary.', toolUses: [] }] }) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('prompt.fill', () => ({ isFilled: false, refusal: 'no_composer' }))
  let pick = 'Cancel'
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const question = e.questions[0]
    return { result: { questions: e.questions, answers: { [question?.question ?? '']: pick } } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  for (const choice of ['Cancel', 'Compact first']) {
    pick = choice
    await clock.advance(61 * MINUTE)
    const sent = await $.prompt.submit({ text: 'fix the parser\nthen run tests', origin: { kind: 'composer' }, wait: false })
    expect(sent.drop).toContain('fix the parser\nthen run tests')
    expect(sent.drop).not.toContain('back in the box')
    await clock.advance(1)
  }
})

test('"Compact first" holds the prompt back, compacts once the hook returns, and says how it went', solo('usage-meter', {}, WALK), async ($, on) => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const clock = mock.clock(on, { now: OCT_22 })
  world(on, files, toasts)
  answering(on, [COLD])
  let refuse = true
  const { ran, events } = typedCompact($, on, () => (refuse ? { skip: 'nothing to compact yet' } : SUMMARY))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const question = e.questions[0]
    return { result: { questions: e.questions, answers: { [question?.question ?? '']: 'Compact first' } } }
  })

  await $.session.start({ cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true })
  await step($, 't1')
  for (const shouldRefuse of [true, false]) {
    refuse = shouldRefuse
    await clock.advance(61 * MINUTE)
    const sent = await $.prompt.submit({ text: 'carry on', origin: { kind: 'composer' }, wait: false })
    expect(sent.drop).toBe('held back: compacting first; the prompt is back in the box. Send it again once compaction is done.')
    await clock.advance(1)
  }
  expect(filled).toEqual(['carry on', 'carry on'])
  expect(toasts.filter(t => t.startsWith('Compact'))).toEqual(['Compact refused: nothing to compact yet', 'Compacted.'])
  expect(ran).toEqual(['/compact', '/compact'])
  expect(events.map(e => e.trigger)).toEqual(['manual', 'manual'])
})

// usage-meter's part of the shared skeleton: the status string, the band at rest (the gauge) and its alarm rows, the
// cache clock beside the prompt, the tool-row chip, "What did this cost?", the spinner's suffix, the terminal-only
// receipt, and the Meter's kept-cold list and hour-of-week map.

import type { ModelUsage, On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { also, MOUNT_MS, solo } from '../solo'

import { WIDTH, linesAt, countdownAt } from '../../hooks/features/usage-meter/cacheclock'
import { statusText } from '../../hooks/features/usage-meter/format'
import { paneSections, rowText } from '../../hooks/features/usage-meter/format'
import { busiest, busiestText, hourMapSvg, hourRows, weekGrid } from '../../hooks/features/usage-meter/hours'
import { hourKey, newLedger } from '../../hooks/features/usage-meter/ledger'
import { ACTION_LABELS } from '../../hooks/features/usage-meter/live'
import { LIST_PRICES } from '../../hooks/features/usage-meter/pricing'
import { costNote } from '../../hooks/features/usage-meter/receipts'
import { chipOf, outputTokens } from '../../hooks/features/usage-meter/skeleton'
import { NEUTRAL } from '../../hooks/shared/modecss'
import { weightText } from '../../hooks/shared/weight'
import type { Ledger } from '../../hooks/features/usage-meter/state'

const MINUTE = 60_000
const DEC_2 = Date.UTC(2026, 11, 2, 10, 0)

const usageOf = (ctx: number): ModelUsage => ({ input_tokens: 10, output_tokens: 500, cache_read_input_tokens: ctx - 5010, cache_creation_input_tokens: 5000 })

const BAND = {
  plugin: 'tare',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: { hasSurvey: false, isWorking: false, isCollapsed: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
} as const
const PANE_PROPS = { title: 'Usage meter', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } as const
const BESIDE = { plugin: 'tare', component: 'BesidePrompt', requestId: 'beside', props: { maxColumns: 30, floatRows: 5, floatColumns: 30, isWorking: false, view: {} } } as const

// What the fork answers; a test sets it.
type Forked = { deny: string } | { value: { isAnswered: false; reason: 'nothing-to-fork' } | { isAnswered: true; text: string; usage: ModelUsage } }
const NO_FORK = (): Forked => ({ value: { isAnswered: false, reason: 'nothing-to-fork' } })
let forkAs: () => Forked = NO_FORK

const world = (on: On, files = new Map<string, string>(), toasts: string[] = [], logs: string[] = [], statuses: string[] = []) => {
  forkAs = NO_FORK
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
  on('settings.read', () => ({ value: { promptCacheTtl: '1h' } }))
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
  on('command.list', () => ({ value: [{ name: 'handoff', description: 'Hand off', source: 'plugin' as const }] }))
  on('model.fork', () => forkAs())
  on('ui.status', (_, e) => {
    statuses.push(e.text ?? '')

    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    if (e.to !== 'debug') logs.push(e.text)

    return { value: undefined }
  })
  on('ui.panes', () => ({ value: [] }))
  // Stands for the engine beneath tare's hooks: what a surface draws when no hook answers, and the props as they arrive.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const p = e.props as { word?: string; suffix?: string }

    return <Text>{p.word === undefined ? 'beneath' : `${p.word}${p.suffix}`}</Text>
  })

  return { files, toasts, logs }
}

const answering = (on: On, usages: ModelUsage[]) =>
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: { ...(usages.shift() ?? usageOf(100_000)), model: 'claude-opus-5-5' },
    }
  })

const call = async ($: Engine, turnId: string, index: number, effort: 'high' | 'xhigh' | 'max' = 'high') => {
  const stream = $.turn.step({ turnId, index, model: 'claude-opus-5-5', effort, messageCount: 1 })
  let read = await stream.next()
  while (read.done !== true) read = await stream.next()
}

/** One turn of `n` calls; left open (no complete) when `open`. */
const turn = async ($: Engine, turnId: string, n = 1, open = false, effort: 'high' | 'xhigh' | 'max' = 'high') => {
  await $.turn.start({ text: 'go', turnId })
  for (let i = 0; i < n; i++) await call($, turnId, i, effort)
  if (!open) await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId, reason: 'answer' })
}

// No TTL setting wins over the learned one: the cache is a 5m one.
const FIVE_MINUTE_CACHE = { timeoutMs: MOUNT_MS, options: { ...solo('usage-meter').options, cacheTtl: '5m' } }

const START = { cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true } as const

/** A drawn row as one line: Text and Button words in order, a Client as CLIENT. */
const wordsOf = async (ui: { drawn: () => Promise<unknown> }): Promise<string> => {
  const out: string[] = []
  const walk = (node: unknown): void => {
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (typeof node === 'string' || typeof node === 'number') return void out.push(String(node))
    if (Array.isArray(node)) return void node.forEach(walk)
    const el = node as { type?: string; props?: { label?: string; children?: unknown }; children?: unknown; text?: string }
    if (el.type === 'Client') return void out.push('CLIENT')
    if (el.type === 'Button' && el.props?.label !== undefined) return void out.push(el.props.label)
    if (el.type === 'Text') return void out.push(flat(el.props?.children ?? el.children ?? el.text))
    walk(el.props?.children ?? el.children)
  }
  const flat = (n: unknown): string => (Array.isArray(n) ? n.map(flat).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : '')
  walk(await ui.drawn())

  // the harness's stand-in for the engine's own row sits after ours
  return out.join(' ').replace(/ beneath$/, '')
}

/** Nine turns climbing to `top`, a minute apart: the pips and the pace. */
const climb = async ($: Engine, clock: { advance: (ms: number) => Promise<void> }, top: number, step: number) => {
  for (let i = 0; i < 9; i++) {
    await turn($, `t${i}`)
    if (i < 8) await clock.advance(MINUTE)
  }
  expect(top - 8 * step).toBeGreaterThan(0)
}

describe('the status string', () => {
  const ledger = (ctx: number): Ledger => {
    const l = newLedger({ sessionId: 's', path: '/p', startedAt: DEC_2, cwd: '/r' })

    return { ...l, last: { ...l.last, mainCtx: ctx, mainCosts: [0.11] }, engine: { ...l.engine, costUsd: 3.8 } }
  }
  const glance = (ctx: number) => ({ ledger: ledger(ctx), month: null, monthKey: '2026-12', budget: 0, isWorking: false, cacheLeftMs: 52 * MINUTE })

  test('context, per call, session, cache: the docs line; past 300k it adds ▲ line', () => {
    expect(statusText(glance(214_000))).toBe('214k ctx · $0.11/call · session $3.80 · cache 52m')
    expect(statusText(glance(300_000))).toStartWith('300k ctx · ')
    expect(statusText(glance(332_000))).toStartWith('332k ctx ▲ line · $0.11/call')
  })

  test('the band shows the context, so the status leaves it out, ▲ line too', () => {
    expect(statusText({ ...glance(214_000), hasBand: true })).toBe('$0.11/call · session $3.80 · cache 52m')
    expect(statusText({ ...glance(332_000), hasBand: true })).toBe('$0.11/call · session $3.80 · cache 52m')
  })

  test('the beside cell says the cache clock and the next price, so the status leaves out `cache` and `/call`', () => {
    expect(statusText({ ...glance(214_000), hasBeside: true })).toBe('214k ctx · session $3.80')
    expect(statusText({ ...glance(214_000), hasBand: true, hasBeside: true })).toBe('session $3.80')
  })

  test('the buttons use the same words everywhere: no "Let it go", no "Let go"', () => {
    expect(Object.values(ACTION_LABELS)).toEqual(['Keep warm', 'Let it cool', 'Let it cool', 'Hand off', 'Compact', 'Hide'])
  })
})

describe('the cache clock', () => {
  const p = { view: 'beside', coldAt: 100 * MINUTE, cooling: 10 * MINUTE, next: '$0.11', cold: '$2.60' } as const

  test('minutes and the next price while warm; m:ss and the cold price within the cooling window; cold after', () => {
    const cell = (top: string, bottom: string, stage: 'warm' | 'cooling' | 'cold') => ({ top: top.padEnd(WIDTH), bottom: bottom.padEnd(WIDTH), stage })
    expect(linesAt(48 * MINUTE, p)).toEqual(cell('cache 52m', 'next $0.11', 'warm'))
    expect(linesAt(96 * MINUTE + 21_000, p)).toEqual(cell('cache 3:39', 'cold $2.60', 'cooling'))
    expect(linesAt(90 * MINUTE, p).stage).toBe('cooling')
    expect(linesAt(100 * MINUTE, p)).toEqual(cell('cache cold', 'cold $2.60', 'cold'))
    expect(linesAt(0, p).top).toBe('cache 1h 40m')
    // the cell keeps one width
    for (const at of [0, 48 * MINUTE, 96 * MINUTE, 101 * MINUTE]) expect(new Set([linesAt(at, p).top.length, linesAt(at, p).bottom.length])).toEqual(new Set([WIDTH]))
  })

  test('a 5m cache is warm for its first 3 minutes and cooling for the last 2', () => {
    const five = { ...p, coldAt: 5 * MINUTE, cooling: 2 * MINUTE }
    expect(linesAt(MINUTE, five).stage).toBe('warm')
    expect(linesAt(3 * MINUTE + 1000, five).stage).toBe('cooling')
  })

  test('the countdown for an alarm row', () => {
    expect(countdownAt(96 * MINUTE + 21_000, p)).toBe('cools in 3:39')
    expect(countdownAt(48 * MINUTE, p)).toBe('cools in 52m')
    // the cooling row reads `Cache` then this: it must not say "Cache cache cold"
    expect(countdownAt(101 * MINUTE, p)).toBe('cold now')
  })
})

describe('the tool-row chip', () => {
  test('weight from 5k tokens, an agent report whenever it has one; one decimal under 10k', () => {
    expect(outputTokens({ file: { content: 'x'.repeat(31_200) }, n: 4 })).toBe(7800)
    expect(outputTokens(undefined)).toBe(0)
    expect(weightText(7800)).toBe('7.8k')
    expect(weightText(12_400)).toBe('12k')
    expect(chipOf('Read', 7800)).toBe('7.8k')
    expect(chipOf('Read', 4999)).toBeUndefined()
    expect(chipOf('Agent', 2400)).toBe('report 2.4k')
    expect(chipOf('Agent', 0)).toBeUndefined()
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    test(`a heavy result carries its chip and no price (${surface})`, solo('usage-meter'), async ($, on) => {
      world(on)
      await $.session.start({ ...START, surface })
      const props = (tool: string, output: unknown) => ({ tool_use_id: 't', tool, input: {}, isRunning: false, isErrored: false, isInterrupted: false, output })
      const mount = (tool: string, output: unknown) => $.ui.mount({ plugin: 'tare', component: 'ToolUse', requestId: 't', surface, props: props(tool, output) })
      const heavy = await mount('Read', { text: 'x'.repeat(31_200) })
      expect((await heavy.find({ type: 'Text', text: /^7\.8k$/ }))?.text).toBe('7.8k')
      expect(await heavy.find({ type: 'Text', text: /\$/ })).toBeUndefined()
      await heavy.unmount()
      const light = await mount('Read', { text: 'x'.repeat(2000) })
      expect(await light.find({ type: 'Text', text: /\d\.\dk/ })).toBeUndefined()
      expect(await light.find({ type: 'Text', text: /beneath/ })).toBeDefined()
      await light.unmount()
      const agent = await mount('Agent', { text: 'x'.repeat(9600) })
      expect((await agent.find({ type: 'Text', text: /report/ }))?.text).toBe('report 2.4k')
      await agent.unmount()
    })
  }
})

describe('at rest the band is the gauge', () => {
  test('desktop: an Svg gauge and the words with the calls to the line, in one row', solo('usage-meter'), async ($, on) => {
    world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    // nine calls of +9.5k up to 214k
    answering(on, Array.from({ length: 9 }, (_, i) => usageOf(214_000 - (8 - i) * 9_500)))
    await $.session.start(START)
    await climb($, clock, 214_000, 9_500)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect((await ui.find({ type: 'Text', text: /to the line/ }))?.text).toBe('214k of 300k · 86k to the line · ≈ 9 calls to the line')
    const svg = await ui.find({ type: 'Svg' })
    expect(svg?.props?.alt).toBe('Context 214k of 300k, 86k to the line')
    expect(String(svg?.props?.source)).toContain('prefers-color-scheme: dark')
    expect(String(svg?.props?.source)).not.toContain('slice')
    // one row, gauge and figures: no label row beneath (the Meter opens with /meter, or What did this cost?)
    expect(await ui.find({ key: 'meter' })).toBeUndefined()
    expect(await ui.find({ type: 'Button', label: 'Meter' })).toBeUndefined()
    await ui.unmount()
  })

  test('terminal: the gauge is Text, the same words, no Svg', solo('usage-meter'), async ($, on) => {
    world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, Array.from({ length: 9 }, (_, i) => usageOf(214_000 - (8 - i) * 9_500)))
    await $.session.start({ ...START, surface: 'terminal' })
    await climb($, clock, 214_000, 9_500)
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await ui.find({ type: 'Svg' })).toBeUndefined()
    expect((await ui.find({ type: 'Text', text: /to the line/ }))?.text).toContain('86k to the line · ≈ 9 calls to the line')
    expect(await ui.find({ type: 'Text', text: /^█+$/ })).toBeDefined()
    expect(await ui.find({ key: 'meter' })).toBeDefined()
    await ui.unmount()
  })

  test('before any call there is no gauge: the band is left to what is beneath', solo('usage-meter'), async ($, on) => {
    world(on)
    mock.clock(on, { now: DEC_2 })
    await $.session.start(START)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ type: 'Svg' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /beneath/ })).toBeDefined()
    await ui.unmount()
  })
})

describe('the status says the context only where the band does not', () => {
  const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
  const climbed = async ($: Engine, on: On, statuses: string[]) => {
    world(on, new Map(), [], [], statuses)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, Array.from({ length: 9 }, (_, i) => usageOf(214_000 - (8 - i) * 9_500)))
    await $.session.start(START)
    await climb($, clock, 214_000, 9_500)
    await clock.advance(10_000)

    return clock
  }

  test('no band drawn yet: the status keeps the context', solo('usage-meter'), async ($, on) => {
    const statuses: string[] = []
    await climbed($, on, statuses)
    expect(statuses.at(-1)).toContain('214k ctx')
  })

  test('the gauge drawn: the context leaves the status at once; the band gone, it comes back', solo('usage-meter'), async ($, on) => {
    const statuses: string[] = []
    const clock = await climbed($, on, statuses)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ type: 'Svg' })).toBeDefined()
    await clock.advance(10)
    expect(statuses.at(-1)).not.toContain('ctx')
    expect(statuses.at(-1)).toContain('$')
    await ui.unmount()
  })

  test('the gauge drawn, then an alarm that does not say the context takes its place: the context is back', also(solo('usage-meter'), 'handoff'), async ($, on) => {
    const statuses: string[] = []
    world(on, new Map(), [], [], statuses)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(268_000)])
    await $.session.start(START)
    await turn($, 't1')
    const rest = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await rest.find({ type: 'Svg' })).toBeDefined()
    await clock.advance(10)
    expect(statuses.at(-1)).not.toContain('ctx')
    await rest.unmount()
    // 52 minutes on a 1h cache: the cooling row, which says the cache and not the context
    await clock.advance(52 * MINUTE)
    const cooling = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await cooling.find({ type: 'Svg' })).toBeUndefined()
    await clock.advance(10)
    expect(statuses.at(-1)).toContain('268k ctx')
    await cooling.unmount()
  })

  test('an alarm that says the context (over the line) is the band: the status leaves it out', also(solo('usage-meter'), 'handoff'), async ($, on) => {
    const statuses: string[] = []
    world(on, new Map(), [], [], statuses)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(332_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(20_000)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: /^32k past the line$/ })).toBeDefined()
    await clock.advance(10)
    expect(statuses.at(-1)).not.toContain('ctx')
    await ui.unmount()
  })

  test('inbox-batcher draws its row in the gauge place: the status says the context', also(solo('usage-meter'), 'inbox-batcher'), async ($, on) => {
    const statuses: string[] = []
    const clock = await climbed($, on, statuses)
    const rest = await $.ui.mount({ ...BAND, surface: 'desktop' })
    await clock.advance(10)
    expect(statuses.at(-1)).not.toContain('ctx')
    await rest.unmount()
    await $.command.run({ command: 'inbox', args: 'demo band', ...CMD })
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ key: 'inbox-now' })).toBeDefined()
    expect(await ui.find({ type: 'Svg' })).toBeUndefined()
    await clock.advance(10)
    expect(statuses.at(-1)).toContain('214k ctx')
    await ui.unmount()
  })
})

describe('an alarm row takes the gauge place', () => {
  const later = (minutes: number) => minutes * MINUTE

  test('over the line and cooling: one combined row with the handoff price and the cold price', also(solo('usage-meter'), 'handoff'), async ($, on) => {
    world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(332_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(later(52))
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ type: 'Svg' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^332k$/ })).toBeDefined()
    const countdown = await ui.find({ type: 'Client' })
    expect(countdown?.props?.module).toMatch(/cacheclock\.tsx$/)
    expect(countdown?.props?.props).toMatchObject({ view: 'countdown', cooling: 10 * MINUTE })
    expect((await ui.find({ key: 'hand-off-handover' }))?.props?.label).toMatch(/^Hand off · \$\d+\.\d\d$/)
    expect((await ui.find({ type: 'Text', text: /^\(cold \$/ }))?.text).toMatch(/^\(cold \$\d+\.\d\d\)$/)
    // one row: the cooling row's own buttons are not stacked beneath
    expect(await ui.find({ key: 'keep-warm-cache' })).toBeUndefined()
    // the comparison the row exists for stays together: the cold price right after Hand off, then Compact and Hide
    const words = await wordsOf(ui)
    expect(words).toMatch(/^332k · CLIENT · Hand off · \$\d+\.\d\d \(cold \$\d+\.\d\d\) · Compact · Hide$/)
    await ui.unmount()
  })

  test('cooling alone: the countdown, the cold price, Keep warm, Hand off, Let it cool', also(solo('usage-meter'), 'handoff'), async ($, on) => {
    world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(268_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(later(52))
    for (const surface of ['desktop', 'terminal'] as const) {
      const ui = await $.ui.mount({ ...BAND, surface })
      // the buttons are told apart: their labels hold a · of their own
      expect(await wordsOf(ui)).toMatch(/^Cache CLIENT \(cold \$\d+\.\d\d\) · Keep warm · \$\d+\.\d\d · Hand off · \$\d+\.\d\d · Let it cool$/)
      expect(await ui.find({ type: 'Text', text: /^Cache$/ })).toBeDefined()
      expect(await ui.find({ type: 'Client' })).toBeDefined()
      expect((await ui.find({ key: 'keep-warm-cache' }))?.props?.label).toMatch(/^Keep warm · \$\d+\.\d\d$/)
      expect((await ui.find({ key: 'hand-off-cache' }))?.props?.label).toMatch(/^Hand off · \$\d+\.\d\d$/)
      expect((await ui.find({ key: 'let-go-cache' }))?.props?.label).toBe('Let it cool')
      expect(await ui.find({ type: 'Svg' })).toBeUndefined()
      await ui.unmount()
    }
  })

  test('over the line alone: Hand off and Compact; Hide shows the gauge again', also(solo('usage-meter'), 'handoff'), async ($, on) => {
    world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(332_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(20_000)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: /^32k past the line$/ })).toBeDefined()
    expect((await ui.find({ key: 'compact-handover' }))?.props?.label).toBe('Compact')
    expect(await ui.find({ key: 'hand-off-handover' })).toBeDefined()
    await ui.press({ key: 'hide-handover' })
    expect((await ui.find({ type: 'Text', text: /past the line/ }))?.text).toBe('332k of 300k · 32k past the line')
    expect(await ui.find({ type: 'Svg' })).toBeDefined()
    await ui.unmount()
  })

  test('a 5m cache can be warm: no cooling row at 2 minutes, a row in its last 2', FIVE_MINUTE_CACHE, async ($, on) => {
    world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(250_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(later(2))
    const warm = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await warm.find({ key: 'keep-warm-cache' })).toBeUndefined()
    expect(await warm.find({ type: 'Svg' })).toBeDefined()
    await warm.unmount()
    await clock.advance(later(1) + 20_000)
    const cooling = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await cooling.find({ key: 'keep-warm-cache' })).toBeDefined()
    expect(await cooling.find({ type: 'Svg' })).toBeUndefined()
    await cooling.unmount()
  })
})

describe('what is not an alarm leaves the gauge in place', () => {
  for (const effort of ['xhigh', 'max'] as const) {
    test(`a main thread at ${effort} is no band row: the gauge shows, the Meter has it`, solo('usage-meter'), async ($, on) => {
      world(on)
      mock.clock(on, { now: DEC_2 })
      answering(on, [usageOf(214_000)])
      await $.session.start(START)
      await turn($, 't1', 1, false, effort)
      const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
      expect(await ui.find({ type: 'Svg' })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /Heavy main thread/ })).toBeUndefined()
      await ui.unmount()
    })
  }

  test('Keep warm: the cooling row goes and the gauge is back; the status says kept; no "Cache kept warm" row', also(solo('usage-meter', {}, { timeoutMs: 15_000 }), 'handoff'), async ($, on) => {
    world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(268_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(52 * MINUTE)
    const cooling = await $.ui.mount({ ...BAND, surface: 'desktop' })
    await cooling.press({ key: 'keep-warm-cache' })
    await cooling.unmount()
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ type: 'Svg' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /kept warm/ })).toBeUndefined()
    expect(await ui.find({ key: 'release-cache' })).toBeUndefined()
    await ui.unmount()
  })

  test('a kept cache never outranks the line: past 300k the row is the line row with Hand off', also(solo('usage-meter'), 'handoff'), async ($, on) => {
    world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(332_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(20_000)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ key: 'hand-off-handover' })).toBeDefined()
    expect(await ui.find({ key: 'release-cache' })).toBeUndefined()
    await ui.unmount()
  })
})

describe('Keep warm says what it did', () => {
  const ledgerFile = (files: Map<string, string>): Ledger => JSON.parse([...files.entries()].find(([k]) => k.endsWith('sess-1.json') && k.includes('2026-12'))?.[1] ?? '{}') as Ledger
  const press = async ($: Engine, clock: { advance: (ms: number) => Promise<void> }) => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    await ui.press({ key: 'keep-warm-cache' })
    await ui.unmount()
    await clock.advance(1)
  }
  const KEEP = also(solo('usage-meter', {}, { timeoutMs: 15_000 }), 'handoff')

  test('the press says when the ping goes', KEEP, async ($, on) => {
    const { toasts } = world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(268_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(52 * MINUTE)
    await press($, clock)
    expect(toasts.filter(t => t.startsWith('Keeping warm'))).toEqual([expect.stringMatching(/^Keeping warm: a ping at \d\d:\d\d \(~\$0\.\d\d\), up to 12\.$/)])
  })

  test('pressed once the ping is due, it says it is pinging now', KEEP, async ($, on) => {
    const { toasts } = world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(268_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(56 * MINUTE)
    await press($, clock)
    expect(toasts.filter(t => t.startsWith('Keeping warm'))).toEqual([expect.stringMatching(/^Keeping warm: pinging now \(~\$0\.\d\d\)\.$/)])
  })

  test('a ping that finds nothing to fork says so, and the outcome stays on the keeper and in the Meter', KEEP, async ($, on) => {
    const { toasts, files } = world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(268_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(56 * MINUTE)
    await press($, clock)
    await clock.advance(MINUTE)
    expect(toasts).toContain("Couldn't keep warm: nothing to fork (an app restart or resume leaves no snapshot). Send a message to warm it.")
    expect(ledgerFile(files).keeper?.lastPing).toMatchObject({ result: 'nothing-to-fork' })
    // a later tick rewrites the reason but not the outcome
    await clock.advance(5 * MINUTE)
    expect(ledgerFile(files).keeper?.lastPing).toMatchObject({ result: 'nothing-to-fork' })
    const pane = await $.ui.mount({ plugin: 'tare', component: 'Pane', requestId: 'usage-meter', surface: 'desktop', props: PANE_PROPS })
    expect(await pane.find({ type: 'Text', text: /last ping \d\d:\d\d nothing to fork/ })).toBeDefined()
    await pane.unmount()
  })

  for (const [result, answer, toast] of [
    ['held', () => ({ value: { isAnswered: true as const, text: 'ok', usage: usageOf(268_000) } }), /^Kept warm \(\$0\.\d\d\)\.$/],
    ['missed', () => ({ value: { isAnswered: true as const, text: 'ok', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 268_000 } } }), /^Ping missed the cache\.$/],
    ['failed', () => ({ deny: 'overloaded' }), /^Couldn't keep warm: .*overloaded.*\.$/],
  ] as const) {
    test(`a ping that ${result} says so and keeps the outcome`, KEEP, async ($, on) => {
      const { toasts, files } = world(on)
      const clock = mock.clock(on, { now: DEC_2 })
      answering(on, [usageOf(268_000)])
      forkAs = answer
      await $.session.start(START)
      await turn($, 't1')
      await clock.advance(56 * MINUTE)
      await press($, clock)
      await clock.advance(MINUTE)
      expect(toasts.some(t => toast.test(t))).toBe(true)
      expect(ledgerFile(files).keeper?.lastPing).toMatchObject({ result, isHeld: true })
    })
  }

  // #77: a Keep warm whose ping stopped is pressed again for one fresh try; the band shows the stop and the way out.
  const stoppedBand = async ($: Engine) => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const words = await wordsOf(ui)
    const keys = { keep: (await ui.find({ key: 'keep-warm-cache' })) !== undefined, letGo: (await ui.find({ key: 'let-go-cache' })) !== undefined }
    await ui.unmount()

    return { words, ...keys }
  }
  for (const [result, answer, why] of [
    ['failed', () => ({ deny: 'overloaded' }) as Forked, 'the ping failed'],
    ['missed', () => ({ value: { isAnswered: true as const, text: 'ok', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 268_000 } } }) as Forked, 'the ping missed the cache'],
  ] as const) {
    test(`after a ${result} ping the band shows the stop and Keep warm again tries once more`, KEEP, async ($, on) => {
      const { toasts } = world(on)
      const clock = mock.clock(on, { now: DEC_2 })
      answering(on, [usageOf(268_000)])
      let forks = 0
      forkAs = () => {
        forks += 1

        return answer()
      }
      await $.session.start(START)
      await turn($, 't1')
      await clock.advance(56 * MINUTE)
      await press($, clock)
      await clock.advance(MINUTE)
      expect(forks).toBe(1)
      // no more pings by itself while the hold stands
      await clock.advance(2 * MINUTE)
      expect(forks).toBe(1)
      const stopped = await stoppedBand($)
      expect(stopped.words).toMatch(new RegExp(`^Keep warm stopped · ${why} · Keep warm · \\$\\d+\\.\\d\\d · Let it cool$`))
      expect(stopped).toMatchObject({ keep: true, letGo: true })
      // pressed again: a new hold, one fresh try
      await clock.advance(1)
      await press($, clock)
      await clock.advance(MINUTE)
      expect(forks).toBe(2)
      expect(toasts.filter(t => t.startsWith('Keeping warm: pinging now'))).toHaveLength(2)
    })
  }

  test('with nothing to fork the press says so at once, sends no ping, and the band still offers Keep warm and Let it cool', KEEP, async ($, on) => {
    const { toasts } = world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(268_000)])
    let forks = 0
    forkAs = () => {
      forks += 1

      return NO_FORK()
    }
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(56 * MINUTE)
    await press($, clock)
    await clock.advance(MINUTE)
    expect(forks).toBe(1)
    const stopped = await stoppedBand($)
    expect(stopped.words).toMatch(/^Keep warm stopped · nothing to fork until you send a message · Keep warm · \$\d+\.\d\d · Let it cool$/)
    expect(stopped).toMatchObject({ keep: true, letGo: true })
    // a new press is refused with the reason, no fork
    await clock.advance(1)
    await press($, clock)
    expect(forks).toBe(1)
    expect(toasts).toContain("Can't keep warm: nothing to fork until you send a message")
    // a real call ends it: Keep warm is offered and pings again
    await turn($, 't2')
    expect((await stoppedBand($)).words).not.toMatch(/stopped/)
  })

  test('a due ping skipped because a turn is running is recorded, not dropped', KEEP, async ($, on) => {
    const { toasts, files } = world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(268_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(52 * MINUTE)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    await ui.press({ key: 'keep-warm-cache' })
    await ui.unmount()
    // a turn starts and never ends: isWorking stays true past the ping's due time
    await $.turn.start({ text: 'go', turnId: 't2' })
    await clock.advance(6 * MINUTE)
    expect(ledgerFile(files).keeper?.lastPing).toMatchObject({ result: 'skipped', detail: 'a turn is running' })
    expect(toasts.some(t => t.startsWith("Couldn't keep warm: a turn is running"))).toBe(true)
  })
})

describe('Keep warm stays visible beside the prompt', () => {
  test('the cache clock says kept in its label while kept, and cold stays cold', () => {
    const p = { view: 'beside', coldAt: 100 * MINUTE, cooling: 10 * MINUTE, next: '$0.11', cold: '$2.60', isKept: true } as const
    expect(linesAt(48 * MINUTE, p).top).toBe('kept 52m'.padEnd(WIDTH))
    expect(linesAt(96 * MINUTE + 21_000, p).top).toBe('kept 3:39'.padEnd(WIDTH))
    expect(linesAt(101 * MINUTE, p).top).toBe('cache cold'.padEnd(WIDTH))
    expect(linesAt(48 * MINUTE, { ...p, isKept: false }).top).toBe('cache 52m'.padEnd(WIDTH))
  })

  test('the cell is drawn with isKept once Keep warm is pressed', also(solo('usage-meter', {}, { timeoutMs: 15_000 }), 'handoff'), async ($, on) => {
    world(on)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(268_000)])
    await $.session.start(START)
    await turn($, 't1')
    await clock.advance(52 * MINUTE)
    const before = await $.ui.mount({ ...BESIDE, surface: 'desktop' })
    expect((await before.find({ type: 'Client' }))?.props?.props).toMatchObject({ isKept: false })
    await before.unmount()
    const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
    await band.press({ key: 'keep-warm-cache' })
    await band.unmount()
    await clock.advance(1)
    const after = await $.ui.mount({ ...BESIDE, surface: 'desktop' })
    expect((await after.find({ type: 'Client' }))?.props?.props).toMatchObject({ isKept: true })
    await after.unmount()
  })
})

describe('the resting gauge follows the look', () => {
  const withLook = (look: string) => {
    const base = also(solo('usage-meter'), 'look')

    return { ...base, options: { ...(base.options as Record<string, string>), lookTheme: look } }
  }
  const sourceOf = async ($: Engine, on: On, look: string) => {
    world(on)
    mock.clock(on, { now: DEC_2 })
    on('theme.set', () => ({ value: { isDrawn: true, requestId: 'r' } }))
    on('theme.clear', () => ({ value: { isDrawn: false, reason: 'cleared' } }))
    on('config.set', (_, e) => ({ value: e.value }))
    answering(on, [usageOf(214_000)])
    await $.session.start(START)
    await turn($, 't1')
    // the look's one-time ask outranks the gauge until it is answered
    const ask = await $.ui.mount({ ...BAND, surface: 'desktop' })
    if ((await ask.find({ key: 'look-keep' })) !== undefined) await ask.press({ key: 'look-keep' })
    await ask.unmount()
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const svg = await ui.find({ type: 'Svg' })
    const words = (await ui.find({ type: 'Text', text: /to the line/ }))?.text
    await ui.unmount()

    return { source: String(svg?.props?.source), words, look }
  }

  test('no look chosen: the shared ruler', withLook('none'), async ($, on) => {
    const got = await sourceOf($, on, 'none')
    expect(got.source).toContain('viewBox="0 0 420 30"')
    expect(got.words).toContain('86k to the line')
  })

  test("a chosen look draws its own gauge in the ruler's place; the words stay", withLook('meniscus'), async ($, on) => {
    const got = await sourceOf($, on, 'meniscus')
    // Meniscus's hairline, not the shared ruler's red zone and needle
    expect(got.source).toContain('class="hairline')
    expect(got.source).not.toContain('class="f-danger" opacity=".75"')
    expect(got.words).toContain('86k to the line')
  })
})

describe('beside the prompt', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`the cache clock is a Client with both prices (${surface}); nothing while a turn runs`, solo('usage-meter'), async ($, on) => {
      world(on)
      const clock = mock.clock(on, { now: DEC_2 })
      answering(on, [usageOf(214_000)])
      await $.session.start({ ...START, surface })
      await turn($, 't1')
      await clock.advance(MINUTE)
      const ui = await $.ui.mount({ ...BESIDE, surface })
      const cell = await ui.find({ type: 'Client' })
      expect(cell?.props?.module).toMatch(/cacheclock\.tsx$/)
      expect(cell?.props?.props).toMatchObject({ view: 'beside', coldAt: DEC_2 + 60 * MINUTE, cooling: 10 * MINUTE })
      expect(String((cell?.props?.props as { next: string }).next)).toMatch(/^\$0\.\d\d$/)
      expect(String((cell?.props?.props as { cold: string }).cold)).toMatch(/^\$\d\.\d\d$/)
      await ui.unmount()
      const working = await $.ui.mount({ ...BESIDE, surface, props: { ...BESIDE.props, isWorking: true } })
      expect(await working.find({ type: 'Client' })).toBeUndefined()
      await working.unmount()
      const narrow = await $.ui.mount({ ...BESIDE, surface, props: { ...BESIDE.props, maxColumns: 8 } })
      expect(await narrow.find({ type: 'Client' })).toBeUndefined()
      await narrow.unmount()
    })
  }
})

describe('the status leaves out what the beside cell says', () => {
  const settled = async ($: Engine, on: On, statuses: string[]) => {
    world(on, new Map(), [], [], statuses)
    const clock = mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(214_000)])
    await $.session.start({ ...START, surface: 'desktop' })
    await turn($, 't1')
    await clock.advance(MINUTE)

    return clock
  }

  test('cell not drawn yet: the status keeps cache and /call; drawn: both leave at once; narrow again: they return', solo('usage-meter'), async ($, on) => {
    const statuses: string[] = []
    const clock = await settled($, on, statuses)
    expect(statuses.at(-1)).toContain('cache ')
    expect(statuses.at(-1)).toContain('/call')
    const ui = await $.ui.mount({ ...BESIDE, surface: 'desktop' })
    expect(await ui.find({ type: 'Client' })).toBeDefined()
    await clock.advance(10)
    expect(statuses.at(-1)).not.toContain('cache')
    expect(statuses.at(-1)).not.toContain('/call')
    expect(statuses.at(-1)).toContain('session $')
    await ui.unmount()
    const narrow = await $.ui.mount({ ...BESIDE, surface: 'desktop', props: { ...BESIDE.props, maxColumns: 8 } })
    await clock.advance(10)
    expect(statuses.at(-1)).toContain('cache ')
    expect(statuses.at(-1)).toContain('/call')
    await narrow.unmount()
  })

  test('a turn running does not bring them back: the cell is still the one drawn', solo('usage-meter'), async ($, on) => {
    const statuses: string[] = []
    const clock = await settled($, on, statuses)
    const ui = await $.ui.mount({ ...BESIDE, surface: 'desktop' })
    await clock.advance(10)
    const working = await $.ui.mount({ ...BESIDE, requestId: 'beside-2', surface: 'desktop', props: { ...BESIDE.props, isWorking: true } })
    await clock.advance(10)
    expect(statuses.at(-1)).not.toContain('/call')
    await working.unmount()
    await ui.unmount()
  })
})

describe('a turn costs', () => {
  test('the note: ≈ price, calls, tokens read from the cache', () => {
    expect(costNote(9, 0.31, 205_000)).toBe('≈ $0.31 · 9 calls · 205k read from cache')
    expect(costNote(1, 0.13, 262_000)).toBe('≈ $0.13 · 1 call · 262k read from cache')
  })

  const REPLY = { row: { component: 'AssistantMessage', requestId: 'r1' } } as const

  test('right-click on a reply: "What did this cost?" with "Last turn: ≈ …" under it; the spinner suffix counts the running turn', solo('usage-meter'), async ($, on) => {
    world(on)
    mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(200_000), usageOf(210_000), usageOf(220_000)])
    await $.session.start(START)
    const menu = (props: Record<string, unknown> = REPLY) => $.ui.mount({ plugin: 'tare', component: 'ContextMenu', requestId: 'menu', surface: 'desktop', props })
    const spinner = () => $.ui.mount({ plugin: 'tare', component: 'Spinner', requestId: 'spin', surface: 'desktop', props: { word: 'Running', message: null, suffix: '…', mode: 'tool-use' } })
    // before any call: no row, no suffix
    const none = await menu()
    expect(await none.find({ key: 'cost' })).toBeUndefined()
    await none.unmount()
    // mid turn: three calls
    await turn($, 't1', 3, true)
    const spin = await spinner()
    expect((await spin.find({ type: 'Text', text: /Running/ }))?.text).toMatch(/^Running… · 3 calls · \$\d+\.\d\d this turn$/)
    await spin.unmount()
    await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
    const after = await spinner()
    expect((await after.find({ type: 'Text', text: /Running/ }))?.text).toBe('Running…')
    await after.unmount()
    const ui = await menu()
    expect(await ui.find({ key: 'cost' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /read from cache/ }))?.text).toMatch(/^Last turn: ≈ \$\d+\.\d\d · 3 calls · \d+k read from cache$/)
    await ui.unmount()
    // not on a link, code, a selection or a row of another kind: the price belongs to a reply only
    for (const props of [{}, { link: { href: 'https://example.com/' } }, { row: { component: 'UserMessage', requestId: 'u1' } }, { code: { text: 'x', isBlock: false } }]) {
      const other = await menu(props)
      expect(await other.find({ key: 'cost' })).toBeUndefined()
      await other.unmount()
    }
  })

  test('only main-turn calls are tallied: a background agent landing after the turn does not start a new "last turn"', solo('usage-meter'), async ($, on) => {
    world(on)
    mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(200_000), usageOf(210_000), usageOf(50_000)])
    await $.session.start(START)
    await turn($, 't1', 2)
    // an agent's call (its own agentId) arrives once the turn is over
    await $.turn.start({ text: 'agent', turnId: 'a1', agentId: 'ag1' } as never)
    const stream = $.turn.step({ turnId: 'a1', index: 0, model: 'claude-opus-5-5', effort: 'high', messageCount: 1, agentId: 'ag1' } as never)
    let read = await stream.next()
    while (read.done !== true) read = await stream.next()
    const ui = await $.ui.mount({ plugin: 'tare', component: 'ContextMenu', requestId: 'menu', surface: 'desktop', props: { row: { component: 'AssistantMessage', requestId: 'r1' } } })
    expect((await ui.find({ type: 'Text', text: /read from cache/ }))?.text).toMatch(/^Last turn: ≈ \$\d+\.\d\d · 2 calls · /)
    await ui.unmount()
    const spin = await $.ui.mount({ plugin: 'tare', component: 'Spinner', requestId: 'spin', surface: 'desktop', props: { word: 'Running', message: null, suffix: '…', mode: 'tool-use' } })
    expect((await spin.find({ type: 'Text', text: /Running/ }))?.text).toBe('Running…')
    await spin.unmount()
  })
})

describe('the turn receipt is a terminal line only', () => {
  for (const [surface, lines] of [['terminal', 1], ['desktop', 0]] as const) {
    test(`${surface}: ${lines} receipt line`, solo('usage-meter'), async ($, on) => {
      const w = world(on)
      mock.clock(on, { now: DEC_2 })
      answering(on, [usageOf(100_000)])
      await $.session.start({ ...START, surface })
      await turn($, 't1')
      expect(w.logs.filter(text => text.startsWith('usage-meter: 1 call'))).toHaveLength(lines)
    })
  }
})

describe('the Meter pane', () => {
  const ledger = (): Ledger => {
    const l = newLedger({ sessionId: 's', path: '/p', startedAt: DEC_2, cwd: '/r' })

    return {
      ...l,
      last: { ...l.last, mainCtx: 200_000, mainModel: 'claude-opus-5-5', mainCosts: [0.1] },
      totals: { ...l.totals, calls: 100 },
      hourly: { [hourKey(DEC_2, 0)]: 3.1, '2026-12-01T09': 1.2, '2026-12-08T10': 0.5 },
    }
  }
  const month = { month: '2026-12', refreshedAt: DEC_2, sessions: 1, cost: 5, calls: 1000, byDay: {}, byModel: {}, byRepo: {}, byHour: { '2026-12-09T10': 1 }, live: [] }
  const input = { ledger: ledger(), month, monthKey: '2026-12', now: DEC_2, tzOffset: 0, budget: 0, ttl: '1h' as const, ttlSource: 'config' as const, subagentTtl: '5m' as const, subagentTtlSource: 'default' as const, prices: LIST_PRICES }

  test('hours: Mon-Sun rows, the busiest hour in words (summed over the weekday in the month)', () => {
    const grid = weekGrid({ [hourKey(DEC_2, 0)]: 3.1, '2026-12-09T10': 1, '2026-12-01T09': 1.2 })
    // Dec 2 2026 is a Wednesday, Dec 9 the next one: 10:00 on Wednesdays holds 4.10
    expect(busiest(grid)).toEqual({ day: 'Wed', hour: 10, cost: 4.1 })
    expect(busiestText(grid)).toBe('busiest: Wed 10:00-11:00 · $4.10 that hour')
    expect(hourRows(grid)).toHaveLength(7)
    expect(hourRows(grid)[2]).toStartWith('Wed ')
    // the map is ink, not accent: a look may make accent red, and a heatmap of spend is not an alarm
    const svg = hourMapSvg(grid, NEUTRAL)
    expect(svg).not.toMatch(/class="[fs]-accent"/)
    expect(svg).toContain('class="f-inkSoft"')
    expect(busiestText(weekGrid(undefined))).toContain('no spend by the hour yet')
  })

  test('the sections end with kept cold (priced) and the hour map; the status rows say cache, not warm', () => {
    const sections = paneSections({ ...input, kept: [{ who: 'lean-gate', tokens: 6100 }] })
    const kept = sections.find(s => s.heading.startsWith('Kept cold'))
    // 6.1k tokens x 1101 calls (the month's 1000 and this session's 100 are summed) x the read price
    expect(kept?.heading).toMatch(/^Kept cold, Dec · about \$\d/)
    expect(kept?.rows.map(rowText)[0]).toMatch(/^lean-gate · 6\.1k tok a call · about \$\d+\.\d\d$/)
    const hours = sections.find(s => s.id === 'hours')
    expect(hours?.rows.map(rowText).at(-1)).toMatch(/^busiest: Wed 10:00-11:00 · \$4\.10 that hour$/)
    expect(sections.at(-1)?.id).toBe('hours')
    const live = sections.find(s => s.heading === 'Live sessions')?.rows.map(rowText).join(' ')
    expect(live).not.toContain('warm ')
  })

  test('nothing kept out says so', () => {
    const kept = paneSections({ ...input }).find(s => s.heading.startsWith('Kept cold'))
    expect(kept?.rows.map(rowText)).toEqual(['nothing kept out of the calls yet (lean-gate off, or nothing turned off)'])
  })

  test('desktop draws the map as an Svg with the busiest hour in its alt; the terminal as text rows', solo('usage-meter'), async ($, on) => {
    world(on)
    mock.clock(on, { now: DEC_2 })
    answering(on, [usageOf(100_000)])
    await $.session.start(START)
    await turn($, 't1')
    const desktop = await $.ui.mount({ plugin: 'tare', component: 'Pane', requestId: 'usage-meter', surface: 'desktop', props: PANE_PROPS })
    const svg = await desktop.find({ type: 'Svg' })
    expect(String(svg?.props?.alt)).toContain('busiest:')
    expect(String(svg?.props?.source)).toContain('prefers-color-scheme: dark')
    expect(await desktop.find({ type: 'Text', text: /^Wed [▁-█·]{24}$/ })).toBeUndefined()
    await desktop.unmount()
    const terminal = await $.ui.mount({ plugin: 'tare', component: 'Pane', requestId: 'usage-meter', surface: 'terminal', props: PANE_PROPS })
    expect(await terminal.find({ type: 'Svg' })).toBeUndefined()
    expect(await terminal.find({ type: 'Text', text: /^Mon [▁-█·]{24}$/ })).toBeDefined()
    await terminal.unmount()
  })
})

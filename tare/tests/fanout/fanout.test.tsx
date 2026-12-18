import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { solo } from '../solo'

import { capRefusal, configOf, lineText, median, parseLedger, PRIOR_TOKENS, returnText, tokensOf } from '../../hooks/features/fanout/policy'
import type { Config } from '../../hooks/features/fanout/policy'

const CFG: Config = { lineK: 300, returnWarnTokens: 6000, maxConcurrent: 0, maxPerTurn: 0 }
const LEDGER_DIR = 'C:/Users/dev/.claude/tare/fanout'

describe('policy', () => {
  test('defaults: line 300k, return warning 6000, no caps; bad numbers fall back', solo('fanout'), () => {
    expect(configOf({})).toEqual(CFG)
    expect(configOf({ lineK: -3, returnWarnTokens: 'x', maxConcurrent: 2.9, maxPerTurn: 5 })).toEqual({ ...CFG, maxConcurrent: 2, maxPerTurn: 5 })
    expect(configOf({ returnWarnTokens: 0 }).returnWarnTokens).toBe(0)
  })

  test('tokens are characters over four; the median of the newest returns, a prior with none', solo('fanout'), () => {
    expect(tokensOf('x'.repeat(4001))).toBe(1001)
    expect(median([])).toBe(PRIOR_TOKENS)
    const rows = [5, 1, 9].map(tokens => ({ at: 1, type: 'Explore', tokens }))
    expect(median(rows)).toBe(5)
    expect(median([...rows, { at: 1, type: 'x', tokens: 7 }])).toBe(6)
  })

  test('a cap refuses only when set, and names its option', solo('fanout'), () => {
    expect(capRefusal(CFG, 50, 50)).toBeUndefined()
    expect(capRefusal({ ...CFG, maxConcurrent: 3 }, 2, 9)).toBeUndefined()
    expect(capRefusal({ ...CFG, maxConcurrent: 3 }, 3, 0)).toContain('fanoutMaxConcurrent')
    expect(capRefusal({ ...CFG, maxPerTurn: 4 }, 0, 4)).toContain('fanoutMaxPerTurn')
  })

  test('the line and return texts name their numbers and settings', solo('fanout'), () => {
    const line = lineText(270_000, 4, 9000, 300)
    expect(line).toContain('~270k')
    expect(line).toContain('4 subagents')
    expect(line).toContain('~306k')
    expect(line).toContain('fanoutLineK')
    const ret = returnText(8200, 6000)
    expect(ret).toContain('~8.2k tokens')
    expect(ret).toContain('file path')
    expect(ret).toContain('fanoutReturnWarnTokens')
  })

  test('a ledger parses; a broken one is empty', solo('fanout'), () => {
    expect(parseLedger('{"returns":[{"at":1,"type":"Explore","tokens":40},{"at":"no"}]}')).toEqual([{ at: 1, type: 'Explore', tokens: 40 }])
    expect(parseLedger('{oops')).toEqual([])
  })
})

type W = {
  toasts: string[]
  files: Map<string, string>
  calls: string[]
  setTokens: (n: number) => void
  reply: (text: string) => void
  hold: () => { reached: Promise<void>; release: () => void }
  /** The next Agent call goes to the background: its result is the launch notice, carrying this id. */
  background: (agentId: string) => void
  clock: ReturnType<typeof mock.clock>
}

const world = (on: On, usageThrows = false): W => {
  let tokens = 10_000
  let replyText = 'done'
  let held: { reached: () => void; gate: Promise<void> } | undefined
  let launch: string | undefined
  const w: W = {
    clock: mock.clock(on),
    toasts: [],
    files: new Map(),
    calls: [],
    setTokens: n => {
      tokens = n
    },
    reply: t => {
      replyText = t
    },
    background: id => {
      launch = id
    },
    hold: () => {
      let reached = (): void => {}
      let release = (): void => {}
      const r = new Promise<void>(res => (reached = res))
      const gate = new Promise<void>(res => (release = res))
      held = { reached, gate }
      return { reached: r, release }
    },
  }
  mock.store(on, { welcomed: ['fanout'] })
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.usage', () => {
    if (usageThrows) throw new Error('boom')
    return { value: { startedAt: 0, context: { tokens, window: 200_000 }, rateLimits: [] } }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '0', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  const key = (p: string): string => p.replace(/\\/g, '/')
  on('fs.exists', (_, e) => ({ value: w.files.has(key(e.path)) }))
  on('fs.read', (_, e) => {
    const t = w.files.get(key(e.path))
    return t === undefined ? { deny: 'ENOENT' } : { value: t }
  })
  on('fs.write', (_, e) => {
    w.files.set(key(e.path), e.text)
    return { value: undefined }
  })
  on('tool.call', async (_, e) => {
    w.calls.push(e.tool)
    const h = held
    held = undefined
    if (h !== undefined) {
      h.reached()
      await h.gate
    }
    if (launch !== undefined) {
      const agentId = launch
      launch = undefined
      // What the engine hands back for a background agent (CLI 2.1.334): a notice, not the report.
      return { result: { isAsync: true, status: 'async_launched', agentId, description: 'look' }, text: 'Async agent launched successfully.' } as never
    }
    const text = replyText
    return { result: { status: 'completed', agentId: 'a1', content: [{ type: 'text', text }] }, text } as never
  })
  on('agent.report', (_, e) => ({ text: e.text }))
  return w
}

const START = { cwd: 'C:/repo', surface: 'terminal', isInteractive: true } as const
const AGENT = { tool: 'Agent', description: 'look', prompt: 'look around', subagent_type: 'Explore' } as const
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}
const ledgerOf = (w: W): { returns: { tokens: number; type: string }[] } | undefined => {
  const path = [...w.files.keys()].find(p => p.startsWith(LEDGER_DIR) && p.endsWith('/sess-1.json'))
  return path === undefined ? undefined : JSON.parse(w.files.get(path) ?? '{}')
}
const spawnText = async ($: Engine, call: object = AGENT): Promise<{ deny?: string; context?: readonly string[] }> =>
  (await $.tool.call(call as never)) as { deny?: string; context?: readonly string[] }

test('each return gets a ledger row in tokens; a subagent of a subagent is not counted', solo('fanout'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.reply('x'.repeat(4000))
  await spawnText($)
  await spawnText($, { ...AGENT, agentId: 'sub-1' })
  await settle()
  expect(ledgerOf(w)?.returns).toEqual([expect.objectContaining({ type: 'Explore', tokens: 1000 })])
})

test('a return over the line gets one context line asking for a summary and a path; 0 turns it off', solo('fanout'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.reply('y'.repeat(30_000))
  const r = await spawnText($)
  expect(r.context?.join('\n')).toContain('file path')
  w.reply('short')
  expect((await spawnText($)).context ?? []).toEqual([])
})

// The desktop app runs every agent in the background: the Agent call returns a launch notice at once and the report
// comes later through agent.report. fanout sizes it there, by the id the notice carried.
const REPORT = { subagentType: 'Explore', provider: { plugin: 'core', tier: 'core' }, status: 'completed' } as const
const report = async ($: Engine, agentId: string, text: string, extra: object = {}): Promise<string | undefined> =>
  ((await $.agent.report({ ...REPORT, agentId, text, ...extra } as never)) as { text?: string }).text

test('a background agent: its report is sized when it arrives, with the row and the line; other reports pass untouched', solo('fanout'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.background('bg-1')
  expect((await spawnText($)).context ?? []).toEqual([])
  await settle()
  expect(ledgerOf(w)?.returns ?? []).toEqual([])

  const big = 'y'.repeat(30_000)
  const told = await report($, 'bg-1', big)
  expect(told).toStartWith(big)
  expect(told).toContain('file path')
  await settle()
  expect(ledgerOf(w)?.returns).toEqual([expect.objectContaining({ type: 'Explore', tokens: 7500 })])

  // Once: the same id again, an agent the Agent call already sized, and a subagent's report to its parent.
  expect(await report($, 'bg-1', big)).toBe(big)
  expect(await report($, 'a1', big)).toBe(big)
  w.background('bg-2')
  await spawnText($)
  expect(await report($, 'bg-2', big, { parentAgentId: 'bg-1' })).toBe(big)
  // A run that failed or was stopped is not a report to size.
  w.background('bg-3')
  await spawnText($)
  expect(await report($, 'bg-3', big, { status: 'failed' })).toBe(big)
  await settle()
  expect(ledgerOf(w)?.returns).toHaveLength(1)
})

test('return warning 0: no line', solo('fanout', { returnWarnTokens: 0 }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.reply('y'.repeat(30_000))
  expect((await spawnText($)).context ?? []).toEqual([])
})

test('caps are off by default: twelve spawns in one turn all run', solo('fanout'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  for (let i = 0; i < 12; i++) expect((await spawnText($)).deny).toBeUndefined()
  expect(w.calls).toHaveLength(12)
})

test('maxPerTurn refuses past the cap and starts over each turn', solo('fanout', { maxPerTurn: 2 }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await spawnText($)
  await spawnText($)
  expect((await spawnText($)).deny).toContain('fanoutMaxPerTurn')
  expect(w.calls).toHaveLength(2)
  await $.turn.start({ text: 'again', turnId: 't2' })
  expect((await spawnText($)).deny).toBeUndefined()
})

test('maxConcurrent counts agents still out, and frees a slot when one returns', solo('fanout', { maxConcurrent: 1 }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const h = w.hold()
  const first = $.tool.call(AGENT as never)
  await h.reached
  expect((await spawnText($)).deny).toContain('fanoutMaxConcurrent')
  h.release()
  await first
  expect((await spawnText($)).deny).toBeUndefined()
})

test('context plus agents out times the median past the line: one toast, one line on the next Agent result', solo('fanout', { lineK: 50 }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.setTokens(40_000)
  w.reply('z'.repeat(40_000)) // 10k tokens: the median from now on
  await spawnText($)
  expect(w.toasts).toEqual([])
  const h = w.hold()
  const out = $.tool.call(AGENT as never)
  await h.reached
  // 40k + 1 out x 10k = 50k: at the line, not past it. A second agent out passes it.
  const r = await spawnText($)
  expect(w.toasts).toHaveLength(1)
  expect(w.toasts[0]).toContain('fanout')
  expect(r.context?.join('\n')).toContain('fanoutLineK')
  h.release()
  const first = (await out) as { context?: readonly string[] }
  expect((first.context ?? []).join('\n')).not.toContain('fanoutLineK')
  await spawnText($)
  expect(w.toasts).toHaveLength(1)
})

test('a throw inside fanout lets the spawn through', solo('fanout'), async ($, on) => {
  const w = world(on, true)
  await $.session.start(START)
  expect((await spawnText($)).deny).toBeUndefined()
  expect(w.calls).toEqual(['Agent'])
})

// The agent row says what its report weighs. A sync Agent result names its agent; a background one reports later.
const ROW = { id: 'a1', description: 'look', type: 'Explore', status: 'idle', label: 'Looking around', rowIds: ['a1'], isHidden: false } as const

test('the agent row shows the report weight once the report is in: sync and background', solo('fanout'), async ($, on) => {
  const w = world(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{String((e.props as { label?: string }).label)}</Text>
  })
  await $.session.start(START)
  const row = (id: string, surface: 'terminal' | 'desktop') => $.ui.mount({ plugin: 'tare', component: 'AgentRow', requestId: id, surface, props: { ...ROW, id } as never })
  const before = await row('a1', 'desktop')
  expect((await before.find({ type: 'Text', text: /Looking/ }))?.text).toBe('Looking around')
  await before.unmount()
  w.reply('x'.repeat(9600))
  await spawnText($)
  await settle()
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await row('a1', surface)
    expect((await ui.find({ type: 'Text', text: /Looking/ }))?.text).toBe('Looking around · report 2.4k')
    await ui.unmount()
  }
  w.background('bg-1')
  await spawnText($)
  await report($, 'bg-1', 'y'.repeat(24_000))
  const bg = await row('bg-1', 'desktop')
  expect((await bg.find({ type: 'Text', text: /Looking/ }))?.text).toBe('Looking around · report 6.0k')
  await bg.unmount()
})

// The desktop app runs every agent in the background, so a launch is not "out" for the span of its Agent call: the
// agent counts from its launch notice until its report (any status) arrives, or until it has gone unheard for too long.
const MINUTE = 60_000

test('maxConcurrent counts background agents from launch to report; a launch over it is refused like a foreground one', solo('fanout', { maxConcurrent: 2 }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.background('bg-1')
  expect((await spawnText($)).deny).toBeUndefined()
  w.background('bg-2')
  expect((await spawnText($)).deny).toBeUndefined()
  const over = await spawnText($)
  expect(over.deny).toContain('fanoutMaxConcurrent')
  expect(over.deny).toContain('2 subagents')
  expect(w.calls).toHaveLength(2)
  // A report frees a slot; so does a run that failed or was stopped. A second report for the same id frees nothing more.
  await report($, 'bg-1', 'done')
  await report($, 'bg-1', 'done')
  w.background('bg-3')
  expect((await spawnText($)).deny).toBeUndefined()
  expect((await spawnText($)).deny).toContain('fanoutMaxConcurrent')
  await report($, 'bg-2', 'x', { status: 'failed' })
  expect((await spawnText($)).deny).toBeUndefined()
})

test('background agents and a foreground one in flight count together', solo('fanout', { maxConcurrent: 2 }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.background('bg-1')
  await spawnText($)
  const h = w.hold()
  const first = $.tool.call(AGENT as never)
  await h.reached
  expect((await spawnText($)).deny).toContain('fanoutMaxConcurrent')
  h.release()
  await first
  expect((await spawnText($)).deny).toBeUndefined()
})

test('a background agent whose end is never seen stops holding its slot after 30 minutes; a late report is still sized', solo('fanout', { maxConcurrent: 1 }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.background('bg-1')
  await spawnText($)
  await w.clock.advance(29 * MINUTE)
  expect((await spawnText($)).deny).toContain('fanoutMaxConcurrent')
  await w.clock.advance(2 * MINUTE)
  expect((await spawnText($)).deny).toBeUndefined()
  const big = 'y'.repeat(30_000)
  expect(await report($, 'bg-1', big)).toContain('file path')
})

test('no cap set: background agents are never refused', solo('fanout'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  for (let i = 0; i < 6; i++) {
    w.background(`bg-${i}`)
    expect((await spawnText($)).deny).toBeUndefined()
  }
})

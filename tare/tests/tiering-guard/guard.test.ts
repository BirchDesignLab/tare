import { describe, expect, mock, test } from 'claude-code/testing'
import type { MockClock } from 'claude-code/testing'
import type { On } from 'claude-code'

import { levelOptions, solo, world as tareWorld } from '../solo'

import { asksFirst, configOf, decideSpawn, DEFAULT_TABLE, family, highEffortOf, isFable, lowered, parseTable, statusText } from '../../hooks/features/tiering-guard/policy'
import type { Config } from '../../hooks/features/tiering-guard/policy'
import { DEFAULT_ROUTES, fanOutText, HOLD_MS, parseRoutes, routeFor, scanScript, scriptAtHigh, Stagger } from '../../hooks/features/tiering-guard/route'

const CFG: Config = {
  noModel: 'default',
  table: DEFAULT_TABLE,
  blockFable: false,
  highEffort: 'ask',
  fanOutAsk: 10,
  router: true,
  routes: DEFAULT_ROUTES,
  stagger: true,
}
const OPUS = 'claude-opus-5-5'
const FABLE = 'claude-fable-5-1'
const MYTHOS = 'claude-mythos-5-2'
const facts = (over: Partial<Parameters<typeof decideSpawn>[1]> = {}) => ({
  subagentType: 'general-purpose',
  parentModel: OPUS,
  fork: false,
  isResume: false,
  ...over,
})

describe('policy', () => {
  test('a dispatch with no model gets its type default; Explore goes to haiku', solo('tiering-guard'), () => {
    expect(decideSpawn(CFG, facts({ subagentType: 'Explore' }))).toEqual({ kind: 'default', model: 'haiku' })
    expect(decideSpawn(CFG, facts())).toEqual({ kind: 'default', model: 'sonnet' })
    expect(decideSpawn(CFG, facts({ subagentType: 'someone:reviewer' }))).toEqual({ kind: 'default', model: 'sonnet' })
  })

  test('an explicit model, our own tiered types, keep entries, forks and resumes pass', solo('tiering-guard'), () => {
    expect(decideSpawn(CFG, facts({ model: 'opus' })).kind).toBe('pass')
    expect(decideSpawn(CFG, facts({ subagentType: 'tare:haiku' })).kind).toBe('pass')
    // The standalone plugin's names still count as our tiered types.
    expect(decideSpawn(CFG, facts({ subagentType: 'tiering-guard:haiku' })).kind).toBe('pass')
    const keep = { ...CFG, table: { ...DEFAULT_TABLE, 'my:agent': 'keep' } }
    expect(decideSpawn(keep, facts({ subagentType: 'my:agent' })).kind).toBe('pass')
    expect(decideSpawn(CFG, facts({ fork: true })).kind).toBe('pass')
    expect(decideSpawn(CFG, facts({ isResume: true })).kind).toBe('pass')
  })

  test("the session type means the session's own model on purpose: it passes, except onto Fable where Fable is blocked", solo('tiering-guard'), () => {
    const session = { subagentType: 'tare:session' }
    expect(decideSpawn(CFG, facts(session)).kind).toBe('pass')
    expect(decideSpawn({ ...CFG, noModel: 'refuse' }, facts({ subagentType: 'tiering-guard:session' })).kind).toBe('pass')
    expect(decideSpawn({ ...CFG, blockFable: true }, facts({ subagentType: 'tiering-guard:session', parentModel: FABLE })).kind).toBe('deny')
    expect(decideSpawn(CFG, facts({ ...session, model: 'inherit' })).kind).toBe('pass')
    expect(decideSpawn({ ...CFG, noModel: 'refuse' }, facts(session)).kind).toBe('pass')
    const block = { ...CFG, blockFable: true }
    expect(decideSpawn(block, facts(session)).kind).toBe('pass')
    expect(decideSpawn(block, facts({ ...session, parentModel: FABLE })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ ...session, model: 'inherit', parentModel: FABLE })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ ...session, model: FABLE })).kind).toBe('deny')
  })

  test('xhigh and max ask only at a fan-out; refuse stops every one; allow none', solo('tiering-guard'), () => {
    expect(asksFirst(CFG, 1)).toBe(false)
    expect(asksFirst(CFG, 9)).toBe(false)
    expect(asksFirst(CFG, 10)).toBe(true)
    expect(asksFirst(CFG, Number.POSITIVE_INFINITY)).toBe(true)
    expect(asksFirst({ ...CFG, fanOutAsk: 1 }, 1)).toBe(true)
    expect(asksFirst({ ...CFG, highEffort: 'refuse' }, 1)).toBe(true)
    expect(asksFirst({ ...CFG, highEffort: 'allow' }, 500)).toBe(false)
    expect(configOf({}).cfg.fanOutAsk).toBe(10)
    expect(configOf({ fanOutAsk: 3.7 }).cfg.fanOutAsk).toBe(3)
    expect(configOf({ fanOutAsk: -1 }).cfg.fanOutAsk).toBe(10)
  })

  test('refuse mode refuses a dispatch with no model and says how to fix it', solo('tiering-guard'), () => {
    const d = decideSpawn({ ...CFG, noModel: 'refuse' }, facts({ subagentType: 'Explore' }))
    expect(d.kind).toBe('deny')
    expect(d.kind === 'deny' ? d.reason : '').toContain('Pass model')
  })

  test('blockFable refuses Fable by name, by inheritance and by fork; off, Fable passes', solo('tiering-guard'), () => {
    const block = { ...CFG, blockFable: true }
    expect(decideSpawn(block, facts({ model: 'fable' })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ model: 'inherit', parentModel: FABLE })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ fork: true, parentModel: FABLE })).kind).toBe('deny')
    expect(decideSpawn({ ...block, noModel: 'allow' }, facts({ parentModel: FABLE })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ parentModel: FABLE }))).toEqual({ kind: 'default', model: 'sonnet' })
    expect(decideSpawn(CFG, facts({ model: 'fable' })).kind).toBe('pass')
  })

  test('blockFable refuses Mythos as Fable: by name, inherit, fork, the session type, no model and a typeModels entry', solo('tiering-guard'), () => {
    const block = { ...CFG, blockFable: true }
    expect(isFable(MYTHOS)).toBe(true)
    expect(family(MYTHOS)).toBe('fable')
    expect(decideSpawn(block, facts({ model: MYTHOS })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ model: 'mythos' })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ model: 'inherit', parentModel: MYTHOS })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ fork: true, parentModel: MYTHOS })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ subagentType: 'tare:session', parentModel: MYTHOS })).kind).toBe('deny')
    expect(decideSpawn({ ...block, noModel: 'allow' }, facts({ parentModel: MYTHOS })).kind).toBe('deny')
    expect(decideSpawn({ ...block, table: { ...DEFAULT_TABLE, Plan: MYTHOS } }, facts({ subagentType: 'Plan' })).kind).toBe('deny')
    expect(routeFor({ ...DEFAULT_ROUTES, judgment: { model: MYTHOS } }, 'judgment', 'general-purpose', true)).toBeUndefined()
    expect(scanScript(`agent('x', { model: '${MYTHOS}' })`).fable).toBe(true)
    // Off, Mythos passes; a fork of an Opus session passes either way.
    expect(decideSpawn(CFG, facts({ model: MYTHOS })).kind).toBe('pass')
    expect(decideSpawn(block, facts({ fork: true })).kind).toBe('pass')
  })

  test('the user table merges over the built-in one; bad JSON keeps the built-in table', solo('tiering-guard'), () => {
    expect(parseTable('{"Explore":"sonnet","x":"opus"}').table).toMatchObject({ Explore: 'sonnet', x: 'opus', Plan: 'sonnet' })
    const bad = parseTable('{oops')
    expect(bad.table).toEqual(DEFAULT_TABLE)
    expect(bad.error).toContain('typeModels')
    expect(configOf({ noModel: 'nonsense', blockFable: true }).cfg).toMatchObject({ noModel: 'default', blockFable: true, highEffort: 'ask' })
  })

  test('xhigh and max are found by effort or by type name, and lowered to high', solo('tiering-guard'), () => {
    expect(highEffortOf({ effort: 'max' })).toBe('max')
    expect(highEffortOf({ subagent_type: 'tare:opus-xhigh' })).toBe('xhigh')
    expect(highEffortOf({ effort: 'high', subagent_type: 'Explore' })).toBeNull()
    expect(lowered({ subagent_type: 'tare:opus-xhigh' }).subagent_type).toBe('tare:opus-high')
    expect(lowered({ subagent_type: 'tiering-guard:opus-xhigh' }).subagent_type).toBe('tiering-guard:opus-high')
    expect(lowered({ effort: 'max', subagent_type: 'Plan' }).effort).toBe('high')
  })

  test('the status text shows the mix in tier order', solo('tiering-guard'), () => {
    expect(statusText({ models: {}, defaulted: 0, refused: 0 })).toBeUndefined()
    expect(statusText({ models: { opus: 1, haiku: 3 }, defaulted: 2, refused: 1 })).toBe('agents haiku 3 · opus 1 · 2 defaulted · 1 refused')
    expect(statusText({ models: { sonnet: 2 }, defaulted: 0, routed: 2, refused: 0 })).toBe('agents sonnet 2 · 2 routed')
  })
})

describe('route', () => {
  test('the user routes merge over the built-in ones; a bad route keeps the built-in ones', solo('tiering-guard'), () => {
    expect(parseRoutes('{"judgment":"sonnet high","lookup":"haiku"}').routes).toMatchObject({
      judgment: { model: 'sonnet', effort: 'high' },
      lookup: { model: 'haiku' },
      research: { model: 'sonnet', effort: 'medium' },
    })
    expect(parseRoutes('{"judgment":"opus extreme"}').error).toContain('judgment')
    expect(parseRoutes('{"vibes":"opus"}').error).toContain('unknown kind vibes')
    expect(configOf({ router: false }).cfg).toMatchObject({ router: false, stagger: true })
  })

  test('read-only types are capped at sonnet; a blocked Fable route falls back', solo('tiering-guard'), () => {
    expect(routeFor(DEFAULT_ROUTES, 'judgment', 'Explore', false)).toEqual({ route: { model: 'sonnet', effort: 'high' }, capped: true })
    expect(routeFor(DEFAULT_ROUTES, 'judgment', 'general-purpose', false)).toEqual({ route: { model: 'opus', effort: 'high' }, capped: false })
    // A plan is judgment: Plan is no longer held at sonnet.
    expect(routeFor(DEFAULT_ROUTES, 'judgment', 'Plan', false)).toEqual({ route: { model: 'opus', effort: 'high' }, capped: false })
    expect(routeFor({ ...DEFAULT_ROUTES, judgment: { model: 'fable' } }, 'judgment', 'general-purpose', true)).toBeUndefined()
  })

  test('the fan-out price and the workflow scan', solo('tiering-guard'), () => {
    expect(fanOutText(3, 'opus')).toBe('3 agents × ~46k cold prefix ≈ $0.69 on opus')
    // A full id is priced by its own row; an unknown model falls back to Opus 5.5 and says so.
    expect(fanOutText(1, 'claude-sonnet-4-6')).toBe('1 agent × ~46k cold prefix ≈ $0.17 on sonnet')
    // Mythos 5.2 has its own row (8 per million in); Fable 5.1 keeps 10.
    expect(fanOutText(4, MYTHOS)).toBe('4 agents × ~46k cold prefix ≈ $1.84 on fable')
    expect(fanOutText(4, FABLE)).toBe('4 agents × ~46k cold prefix ≈ $2.30 on fable')
    expect(fanOutText(3, 'mystery-model')).toBe('3 agents × ~46k cold prefix ≈ $0.69 on mystery-model (est.: priced as Opus 5.5)')
    const script = "agent('a', { model: 'sonnet', effort: 'xhigh' })\nagent(\"b\", { model: \"opus\" })"
    expect(scanScript(script)).toEqual({ level: 'xhigh', fable: false, sites: 2, fans: false, model: 'opus' })
    expect(scanScript("await parallel(tasks.map(t => () => agent(t, { effort: 'max' })))").fans).toBe(true)
    expect(scanScript("for (const t of tasks) await agent(t)").fans).toBe(true)
    expect(scanScript("agent('x', { effort: 'max', model: 'claude-fable-5-1' })")).toMatchObject({ level: 'max', fable: true })
    expect(scriptAtHigh(script)).toContain("effort: 'high'")
  })

  test('the stagger: one leader per key; followers wait until it opens or the hold runs out', solo('tiering-guard'), () => {
    const s = new Stagger()
    const a = s.join('main|gp|sonnet', 0)
    expect(a.role).toBe('lead')
    expect(s.join('main|gp|sonnet', 1000)).toMatchObject({ role: 'follow', waitMs: HOLD_MS - 1000 })
    expect(s.join('main|gp|haiku', 1000).role).toBe('lead')
    if (a.role === 'lead') s.led(a.group, 'a1')
    expect(s.isLeader('a1')).toBe(true)
    s.opened('a1')
    expect(s.isLeader('a1')).toBe(false)
    expect(s.join('main|gp|sonnet', 2000).role).toBe('lead')
    expect(s.join('main|gp|sonnet', 2000 + HOLD_MS).role).toBe('lead')
  })
})

// The engine beneath: a spawn resolves to the model it was given (or the parent's), the Agent tool to a plain result.
// The dialogs the last world asked: the question and its option labels.
const asked: { question: string; options: string[] }[] = []

const world = (
  on: On,
  answer: () => string,
  kind: () => string | undefined = () => undefined,
): { statuses: string[]; spawned: (string | undefined)[]; descriptions: string[]; calls: unknown[]; toasts: string[]; clock: MockClock } => {
  const descriptions: string[] = []
  const statuses: string[] = []
  const spawned: (string | undefined)[] = []
  const calls: unknown[] = []
  const toasts: string[] = []
  asked.length = 0
  mock.store(on)
  const clock = mock.clock(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', (_, e) => {
    statuses.push(e.text ?? '')
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('model.classify', () => ({ value: kind() }))
  on('agent.spawn', (_, e) => {
    spawned.push(e.model)
    descriptions.push(e.description)
    return { model: e.model ?? e.parentModel, agentId: `a${spawned.length}` }
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'AskUserQuestion') {
      const question = e.questions[0]?.question ?? ''
      asked.push({ question, options: (e.questions[0]?.options ?? []).map(o => o.label) })
      return { result: { questions: e.questions, answers: { [question]: answer() } } }
    }
    calls.push(e)
    return { result: {} }
  })
  return { statuses, spawned, descriptions, calls, toasts, clock }
}

const START = { cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true } as const
const SPAWN = {
  tool_use_id: 'tu1',
  prompt: 'find the config loader',
  description: 'find loader',
  subagentType: 'general-purpose',
  provider: { plugin: 'engine', tier: 'core' },
  parentModel: OPUS,
  background: false,
  fork: false,
} as const

test('a spawn with no model runs on its default and the status counts it', solo('tiering-guard'), async ($, on) => {
  const w = world(on, () => 'Run it')
  await $.session.start(START)
  const r = await $.agent.spawn({ ...SPAWN, subagentType: 'Explore' })
  expect(r.model).toBe('haiku')
  await $.agent.spawn({ ...SPAWN, subagentType: 'general-purpose', model: 'opus' })
  expect(w.spawned).toEqual(['haiku', 'opus'])
  expect(w.statuses.at(-1)).toBe('agents haiku 1 · opus 1 · 1 defaulted')
})

test('refuse mode and blockFable deny the spawn', solo('tiering-guard', { noModel: 'refuse', blockFable: true }), async ($, on) => {
  const w = world(on, () => 'Run it')
  await $.session.start(START)
  expect((await $.agent.spawn({ ...SPAWN, subagentType: 'Explore' })).deny).toContain('no model given for Explore')
  expect((await $.agent.spawn({ ...SPAWN, model: 'fable' })).deny).toContain('Fable is blocked')
  expect(w.spawned).toEqual([])
  expect(w.statuses.at(-1)).toBe('agents 2 refused')
})

test('one deep agent runs as asked; ten in one step ask first', solo('tiering-guard'), async ($, on) => {
  const w = world(on, () => 'Refuse')
  on('turn.step', async function* (_, e) {
    yield { kind: 'text', index: 0, text: 'ok', ref: 0 }
    const toolUses = Array.from({ length: 10 }, (_u, i) => ({ id: `tu${i}`, name: 'Agent', input: {} }))
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses, stopReason: 'tool_use', usage: null } as never
  })
  await $.session.start(START)
  const call = { tool: 'Agent', description: 'deep review', prompt: 'review', subagent_type: 'tare:opus-xhigh' } as const
  expect((await $.tool.call(call)).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Agent', description: 'think', prompt: 'think', effort: 'max' })).deny).toBeUndefined()
  expect(asked).toHaveLength(0)

  await drain($.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1 }))
  expect((await $.tool.call(call)).deny).toContain('effort xhigh refused')
  expect(asked).toHaveLength(1)
  expect(asked[0]?.question).toContain('10 agents')
  expect(w.calls).toHaveLength(2)
})

test('xhigh asks first: run, lower or refuse', solo('tiering-guard', { fanOutAsk: 1 }), async ($, on) => {
  let pick = 'Run at xhigh'
  const w = world(on, () => pick)
  await $.session.start(START)
  const call = { tool: 'Agent', description: 'deep review', prompt: 'review', subagent_type: 'tare:opus-xhigh' } as const

  expect((await $.tool.call(call)).deny).toBeUndefined()
  pick = 'Use high'
  await $.tool.call(call)
  pick = 'Refuse'
  const refused = (await $.tool.call(call)).deny ?? ''
  expect(refused).toContain('effort xhigh refused')
  expect(refused).toContain('the user chose Refuse. Do not retry it at this effort')
  pick = 'only after lunch'
  expect((await $.tool.call(call)).deny).toContain('the user answered instead: "only after lunch"')

  const types = w.calls.map(c => (c as { subagent_type?: string }).subagent_type)
  expect(types).toEqual(['tare:opus-xhigh', 'tare:opus-high'])
  expect((await $.tool.call({ tool: 'Agent', description: 'quick', prompt: 'look', effort: 'low' })).deny).toBeUndefined()
})

// tare: the feature's own welcome is gone; the entry module's one welcome names it, once.
test('the first session after install says the guard is on, once', solo('tiering-guard'), async ($, on) => {
  const w = world(on, () => 'Refuse')
  // The entry module registers /tare before its welcome.
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  await $.session.start(START)
  await $.session.start(START)
  expect(w.toasts).toHaveLength(1)
  expect(w.toasts[0]).toStartWith('on at core: tiering-guard')
})

const STEP = { turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1 } as const

// A step read to its end, as the engine reads it.
const drain = async <C, R>(stream: AsyncGenerator<C, R>): Promise<R> => {
  for (;;) {
    const s = await stream.next()
    if (s.done === true) return s.value
  }
}

test('the router: the classification picks model and effort, shows in the description, and sets effort per step', solo('tiering-guard'), async ($, on) => {
  let kind: string | undefined = 'judgment'
  const w = world(on, () => 'Refuse', () => kind)
  const efforts: unknown[] = []
  on('turn.step', async function* (_, e) {
    efforts.push(e.effort)
    yield { kind: 'text', index: 0, text: 'ok', ref: 0 }
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await $.session.start(START)
  const r = await $.agent.spawn({ ...SPAWN, description: 'design the cache' })
  expect(r.model).toBe('opus')
  expect(w.descriptions.at(-1)).toBe('design the cache [judgment: opus high]')
  // The route is said when the agent is launched, not only on its row afterwards.
  expect(w.toasts.at(-1)).toBe('design the cache: opus high (judgment)')
  await $.agent.spawn({ ...SPAWN, subagentType: 'Explore', tool_use_id: 'tu2' })
  expect(w.spawned.at(-1)).toBe('sonnet')
  expect(w.descriptions.at(-1)).toContain('read-only cap')
  kind = 'nonsense'
  await $.agent.spawn({ ...SPAWN, subagentType: 'Explore', tool_use_id: 'tu3' })
  expect(w.spawned.at(-1)).toBe('haiku')
  expect(w.statuses.at(-1)).toBe('agents haiku 1 · sonnet 1 · opus 1 · 2 routed · 1 defaulted')

  expect(w.toasts.at(-1)).toBe('find loader: haiku (type default)')

  await drain($.turn.step({ ...STEP, effort: 'low', ...(r.agentId === undefined ? {} : { agentId: r.agentId }) }))
  await drain($.turn.step({ ...STEP, effort: 'low', agentId: 'other' }))
  expect(efforts).toEqual(['high', 'low'])
})

test('an effort the caller gave stands: high or more routes as judgment with no classification, and is never lowered', solo('tiering-guard'), async ($, on) => {
  let classified = 0
  const w = world(on, () => 'Refuse', () => {
    classified += 1
    return 'lookup'
  })
  const efforts: unknown[] = []
  on('turn.step', async function* (_, e) {
    efforts.push(e.effort)
    yield { kind: 'text', index: 0, text: 'ok', ref: 0 }
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await $.session.start(START)
  // The Agent call carries the effort; the spawn that follows has the same tool_use_id.
  await $.tool.call({ tool: 'Agent', tool_use_id: 'deep1', description: 'rethink the picture', prompt: 'design it', effort: 'xhigh' } as never)
  const r = await $.agent.spawn({ ...SPAWN, tool_use_id: 'deep1', description: 'rethink the picture' })
  expect(r.model).toBe('opus')
  expect(classified).toBe(0)
  expect(w.descriptions.at(-1)).toBe('rethink the picture [effort xhigh asked: opus]')
  expect(w.toasts.at(-1)).toBe('rethink the picture: opus xhigh (effort xhigh asked)')
  // Its own xhigh is left alone on every request: the route's high does not replace it.
  await drain($.turn.step({ ...STEP, effort: 'xhigh', ...(r.agentId === undefined ? {} : { agentId: r.agentId }) }))
  expect(efforts).toEqual(['xhigh'])

  // A low effort says nothing about depth: the task is still classified, and the low still stands.
  await $.tool.call({ tool: 'Agent', tool_use_id: 'low1', description: 'find loader', prompt: 'find it', effort: 'low' } as never)
  const l = await $.agent.spawn({ ...SPAWN, tool_use_id: 'low1' })
  expect(l.model).toBe('haiku')
  expect(classified).toBe(1)
  await drain($.turn.step({ ...STEP, effort: 'low', ...(l.agentId === undefined ? {} : { agentId: l.agentId }) }))
  expect(efforts).toEqual(['xhigh', 'low'])
})

test('router off: the type table alone decides', solo('tiering-guard', { router: false }), async ($, on) => {
  const w = world(on, () => 'Refuse', () => 'judgment')
  await $.session.start(START)
  expect((await $.agent.spawn(SPAWN)).model).toBe('sonnet')
  expect(w.descriptions).toEqual(['find loader'])
})

test('the stagger holds a sibling until the first has streamed', solo('tiering-guard', { router: false }), async ($, on) => {
  const w = world(on, () => 'Refuse')
  const clock = w.clock
  let release = (): void => {}
  const gate = new Promise<void>(r => (release = r))
  on('turn.step', async function* (_, e) {
    await gate
    yield { kind: 'text', index: 0, text: 'ok', ref: 0 }
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await $.session.start(START)
  const first = await $.agent.spawn(SPAWN)
  const leaderStep = drain($.turn.step({ ...STEP, ...(first.agentId === undefined ? {} : { agentId: first.agentId }) }))
  let done = false
  const follower = $.agent.spawn({ ...SPAWN, tool_use_id: 'tu2' }).then(r => ((done = true), r))
  await clock.advance(100)
  expect(done).toBe(false)
  release()
  await leaderStep
  await follower
  expect(w.spawned).toEqual(['sonnet', 'sonnet'])
  // A leader that never streams: its follower goes on once the hold runs out.
  await $.agent.spawn({ ...SPAWN, subagentType: 'Plan', tool_use_id: 'tu3' })
  const second = $.agent.spawn({ ...SPAWN, subagentType: 'Plan', tool_use_id: 'tu4' })
  await clock.advance(HOLD_MS)
  await second
  expect(w.spawned).toHaveLength(4)
})

test('a workflow at xhigh asks with the price, lowers the script, and Fable is refused', solo('tiering-guard', { blockFable: true }), async ($, on) => {
  let pick = 'Use high'
  const w = world(on, () => pick)
  await $.session.start(START)
  // One agent at xhigh is not a fan-out: it launches unasked.
  const single = "export const meta = { name: 'x', description: 'y' }\nawait agent('a', { model: 'opus', effort: 'xhigh' })"
  expect((await $.tool.call({ tool: 'Workflow', script: single })).deny).toBeUndefined()
  expect(asked).toHaveLength(0)
  expect((w.calls.at(-1) as { script: string }).script).toContain("effort: 'xhigh'")
  // A script that maps over tasks is a fan-out of unknown size: it asks.
  const script = "export const meta = { name: 'x', description: 'y' }\nawait parallel(tasks.map(t => () => agent(t, { model: 'opus', effort: 'xhigh' })))"
  await $.tool.call({ tool: 'Workflow', script })
  expect(asked).toHaveLength(1)
  expect((w.calls.at(-1) as { script: string }).script).toContain("effort: 'high'")
  pick = 'Refuse'
  expect((await $.tool.call({ tool: 'Workflow', script })).deny).toContain('effort xhigh refused for this workflow')
  expect((await $.tool.call({ tool: 'Workflow', script: "agent('a', { model: 'fable' })" })).deny).toContain('Fable is blocked')
  expect((await $.tool.call({ tool: 'Workflow', script: "agent('a')" })).deny).toBeUndefined()
})

const tiering = (args: string) =>
  ({ command: 'tiering', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

test('/tiering answers the session mix and the active settings', solo('tiering-guard'), async ($, on) => {
  const w = world(on, () => 'Refuse')
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  await $.session.start(START)
  expect((await $.command.run(tiering(''))).text).toBe(
    'no subagents dispatched yet\nnoModel default · highEffort ask from 10 agents · blockFable off\nrouter on · stagger on',
  )
  await $.agent.spawn({ ...SPAWN, subagentType: 'Explore' })
  const text = (await $.command.run(tiering(''))).text ?? ''
  expect(text.split('\n')[0]).toBe(w.statuses.at(-1))
})

test('/tiering demo dialog asks the real dialog with a sample price, toasts the pick, and dispatches nothing', solo('tiering-guard'), async ($, on) => {
  let pick = 'Run at xhigh'
  const w = world(on, () => pick)
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  await $.session.start(START)
  w.toasts.length = 0

  for (const [chosen, toast] of [
    ['Run at xhigh', 'demo: would run it at xhigh'],
    ['Use high', 'demo: would run it at high'],
    ['Refuse', 'demo: would refuse it'],
  ] as const) {
    pick = chosen
    const ran = await $.command.run(tiering('demo dialog'))
    expect(ran.text).toMatch(/^demo: /)
    expect(ran.text).not.toContain('\n')
    await w.clock.advance(0)
    expect(w.toasts.at(-1)).toBe(toast)
  }
  expect(asked).toHaveLength(3)
  expect(asked[0]?.options).toEqual(['Use high', 'Run at xhigh', 'Refuse'])
  expect(asked[0]?.question).toContain('3 agents × ~46k cold prefix ≈ $0.69 on opus')
  expect(asked[0]?.question).toContain('(demo)')
  // Nothing was dispatched, counted or refused.
  expect(w.calls).toEqual([])
  expect(w.spawned).toEqual([])
  expect(w.statuses.at(-1)).toBe('')
})

test('/tiering demo off clears a dialog left open; demo alone or an unknown id lists the ids', solo('tiering-guard'), async ($, on) => {
  const w = world(on, () => 'Refuse')
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  await $.session.start(START)
  w.toasts.length = 0
  await $.command.run(tiering('demo dialog'))
  expect((await $.command.run(tiering('demo off'))).text).toBe('demo cleared.')
  await w.clock.advance(0)
  expect(w.toasts).toEqual([])
  expect((await $.command.run(tiering('demo'))).text).toBe('demo ids: dialog. /tiering demo off clears.')
  expect((await $.command.run(tiering('demo nope'))).text).toBe('demo ids: dialog. /tiering demo off clears.')
})

// tare: the tiered agent types are registered in code, only while the feature is on.
const registered = (on: On): { name: string; description: string; model?: string; effort?: unknown; prompt: string; tools?: unknown }[] => {
  const specs: { name: string; description: string; model?: string; effort?: unknown; prompt: string; tools?: unknown }[] = []
  on('agent.register', (_, e) => {
    specs.push(e)
    return { value: { agent: `tare:${e.name}` } }
  })
  return specs
}

test('on, the nine tiered agent types are registered as tare:<tier>, as the agent files defined them', solo('tiering-guard'), async ($, on) => {
  const w = tareWorld(on)
  const specs = registered(on)
  await $.session.start(START)
  expect(specs.map(s => s.name)).toEqual([
    'haiku',
    'sonnet-low',
    'sonnet-medium',
    'sonnet-high',
    'opus-low',
    'opus-medium',
    'opus-high',
    'opus-xhigh',
    'session',
  ])
  const by = new Map(specs.map(s => [s.name, s]))
  expect(by.get('haiku')).toMatchObject({ model: 'haiku', description: 'haiku, no effort level. Enumeration, extraction, file search, short summaries.' })
  expect(by.get('haiku')?.effort).toBeUndefined()
  expect(by.get('opus-xhigh')).toMatchObject({ model: 'opus', effort: 'xhigh', description: 'opus at effort xhigh. The dispatch prompt carries the whole task.' })
  expect(by.get('sonnet-low')).toMatchObject({ model: 'sonnet', effort: 'low' })
  expect(by.get('session')).toMatchObject({ model: 'inherit' })
  expect(by.get('session')?.effort).toBeUndefined()
  expect(by.get('session')?.prompt).toStartWith("You are a subagent given the session's own model on purpose")
  expect(by.get('opus-low')?.prompt).toStartWith('You are one subagent in a tiered fleet.')
  expect(by.get('opus-low')?.prompt).toContain('- Never push, open a pull request or merge.')
  // No tools list: every tool the parent has, as the files had.
  expect(specs.every(s => s.tools === undefined)).toBe(true)
  expect(w.commands).toContain('tiering')
})

test('off, no agent type is registered and /tiering is not there', levelOptions('core', { 'tiering-guard': 'off' }), async ($, on) => {
  const w = tareWorld(on)
  const specs = registered(on)
  await $.session.start(START)
  expect(specs).toEqual([])
  expect(w.commands).toContain('tare')
  expect(w.commands).not.toContain('tiering')
})

test('another feature alone on leaves the agent types out', solo('_probe'), async ($, on) => {
  tareWorld(on)
  const specs = registered(on)
  await $.session.start(START)
  expect(specs).toEqual([])
})

test('a registered type that the engine refuses does not keep the others out', solo('tiering-guard'), async ($, on) => {
  const w = tareWorld(on)
  const names: string[] = []
  on('agent.register', (_, e) => {
    if (e.name === 'sonnet-low') throw new Error('refused')
    names.push(e.name)
    return { value: { agent: `tare:${e.name}` } }
  })
  await $.session.start(START)
  expect(names).toHaveLength(8)
  expect(w.logs.some(l => l.startsWith('tare/tiering-guard: agent type sonnet-low'))).toBe(true)
})

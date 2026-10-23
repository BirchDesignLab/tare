import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { configOf, decideSpawn, DEFAULT_TABLE, highEffortOf, lowered, parseTable, statusText } from '../hooks/policy'
import type { Config } from '../hooks/policy'

const CFG: Config = { noModel: 'default', table: DEFAULT_TABLE, blockFable: false, highEffort: 'ask' }
const OPUS = 'claude-opus-5-5'
const FABLE = 'claude-fable-5-1'
const facts = (over: Partial<Parameters<typeof decideSpawn>[1]> = {}) => ({
  subagentType: 'general-purpose',
  parentModel: OPUS,
  fork: false,
  isResume: false,
  ...over,
})

describe('policy', () => {
  test('a dispatch with no model gets its type default; Explore goes to haiku', () => {
    expect(decideSpawn(CFG, facts({ subagentType: 'Explore' }))).toEqual({ kind: 'default', model: 'haiku' })
    expect(decideSpawn(CFG, facts())).toEqual({ kind: 'default', model: 'sonnet' })
    expect(decideSpawn(CFG, facts({ subagentType: 'someone:reviewer' }))).toEqual({ kind: 'default', model: 'sonnet' })
  })

  test('an explicit model, our own tiered types, keep entries, forks and resumes pass', () => {
    expect(decideSpawn(CFG, facts({ model: 'opus' })).kind).toBe('pass')
    expect(decideSpawn(CFG, facts({ subagentType: 'tiering-guard:haiku' })).kind).toBe('pass')
    const keep = { ...CFG, table: { ...DEFAULT_TABLE, 'my:agent': 'keep' } }
    expect(decideSpawn(keep, facts({ subagentType: 'my:agent' })).kind).toBe('pass')
    expect(decideSpawn(CFG, facts({ fork: true })).kind).toBe('pass')
    expect(decideSpawn(CFG, facts({ isResume: true })).kind).toBe('pass')
  })

  test('refuse mode refuses a dispatch with no model and says how to fix it', () => {
    const d = decideSpawn({ ...CFG, noModel: 'refuse' }, facts({ subagentType: 'Explore' }))
    expect(d.kind).toBe('deny')
    expect(d.kind === 'deny' ? d.reason : '').toContain('Pass model')
  })

  test('blockFable refuses Fable by name, by inheritance and by fork; off, Fable passes', () => {
    const block = { ...CFG, blockFable: true }
    expect(decideSpawn(block, facts({ model: 'fable' })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ model: 'inherit', parentModel: FABLE })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ fork: true, parentModel: FABLE })).kind).toBe('deny')
    expect(decideSpawn({ ...block, noModel: 'allow' }, facts({ parentModel: FABLE })).kind).toBe('deny')
    expect(decideSpawn(block, facts({ parentModel: FABLE }))).toEqual({ kind: 'default', model: 'sonnet' })
    expect(decideSpawn(CFG, facts({ model: 'fable' })).kind).toBe('pass')
  })

  test('the user table merges over the built-in one; bad JSON keeps the built-in table', () => {
    expect(parseTable('{"Explore":"sonnet","x":"opus"}').table).toMatchObject({ Explore: 'sonnet', x: 'opus', Plan: 'sonnet' })
    const bad = parseTable('{oops')
    expect(bad.table).toEqual(DEFAULT_TABLE)
    expect(bad.error).toContain('typeModels')
    expect(configOf({ noModel: 'nonsense', blockFable: true }).cfg).toMatchObject({ noModel: 'default', blockFable: true, highEffort: 'ask' })
  })

  test('xhigh and max are found by effort or by type name, and lowered to high', () => {
    expect(highEffortOf({ effort: 'max' })).toBe('max')
    expect(highEffortOf({ subagent_type: 'tiering-guard:opus-xhigh' })).toBe('xhigh')
    expect(highEffortOf({ effort: 'high', subagent_type: 'Explore' })).toBeNull()
    expect(lowered({ subagent_type: 'tiering-guard:opus-xhigh' }).subagent_type).toBe('tiering-guard:opus-high')
    expect(lowered({ effort: 'max', subagent_type: 'Plan' }).effort).toBe('high')
  })

  test('the status text shows the mix in tier order', () => {
    expect(statusText({ models: {}, defaulted: 0, refused: 0 })).toBeUndefined()
    expect(statusText({ models: { opus: 1, haiku: 3 }, defaulted: 2, refused: 1 })).toBe('agents haiku 3 · opus 1 · 2 defaulted · 1 refused')
  })
})

// The engine beneath: a spawn resolves to the model it was given (or the parent's), the Agent tool to a plain result.
const world = (on: On, answer: () => string): { statuses: string[]; spawned: (string | undefined)[]; calls: unknown[]; toasts: string[] } => {
  const statuses: string[] = []
  const spawned: (string | undefined)[] = []
  const calls: unknown[] = []
  const toasts: string[] = []
  mock.store(on)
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
  on('agent.spawn', (_, e) => {
    spawned.push(e.model)
    return { model: e.model ?? e.parentModel, agentId: `a${spawned.length}` }
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'AskUserQuestion') {
      const question = e.questions[0]?.question ?? ''
      return { result: { questions: e.questions, answers: { [question]: answer() } } }
    }
    calls.push(e)
    return { result: {} }
  })
  return { statuses, spawned, calls, toasts }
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

test('a spawn with no model runs on its default and the status counts it', async ($, on) => {
  const w = world(on, () => 'Run it')
  await $.session.start(START)
  const r = await $.agent.spawn({ ...SPAWN, subagentType: 'Explore' })
  expect(r.model).toBe('haiku')
  await $.agent.spawn({ ...SPAWN, subagentType: 'general-purpose', model: 'opus' })
  expect(w.spawned).toEqual(['haiku', 'opus'])
  expect(w.statuses.at(-1)).toBe('agents haiku 1 · opus 1 · 1 defaulted')
})

test('refuse mode and blockFable deny the spawn', { options: { noModel: 'refuse', blockFable: true } }, async ($, on) => {
  const w = world(on, () => 'Run it')
  await $.session.start(START)
  expect((await $.agent.spawn({ ...SPAWN, subagentType: 'Explore' })).deny).toContain('no model given for Explore')
  expect((await $.agent.spawn({ ...SPAWN, model: 'fable' })).deny).toContain('Fable is blocked')
  expect(w.spawned).toEqual([])
  expect(w.statuses.at(-1)).toBe('agents 2 refused')
})

test('xhigh asks first: run, lower or refuse', async ($, on) => {
  let pick = 'Run at xhigh'
  const w = world(on, () => pick)
  await $.session.start(START)
  const call = { tool: 'Agent', description: 'deep review', prompt: 'review', subagent_type: 'tiering-guard:opus-xhigh' } as const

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
  expect(types).toEqual(['tiering-guard:opus-xhigh', 'tiering-guard:opus-high'])
  expect((await $.tool.call({ tool: 'Agent', description: 'quick', prompt: 'look', effort: 'low' })).deny).toBeUndefined()
})

test('the first session after install says what the guard does, once', async ($, on) => {
  const w = world(on, () => 'Refuse')
  await $.session.start(START)
  await $.session.start(START)
  expect(w.toasts).toHaveLength(1)
  expect(w.toasts[0]).toStartWith('on: ')
})

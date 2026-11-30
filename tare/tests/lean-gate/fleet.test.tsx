// tare's own extensions under lean-gate (always on, never a row) and the fleet skills, hidden while fleet-skills is
// off: by lean-gate's own hooks while it is on, by gateFleetSkills (which the entry module calls) while it is off.
// Until the entry module wires gateFleetSkills, these tests register it beneath tare with a ctx saying what the level
// would; the mounts set fleetSkills as that ctx does, so the tests hold once the entry module wires it too.

import { expect, test } from 'claude-code/testing'
import type { TestOptions } from 'claude-code/testing'
import type { On } from 'claude-code'

import { CATALOG } from '../../hooks/catalog'
import { FLEET_SKILLS, gateFleetSkills, isFleetSkillHidden } from '../../hooks/features/lean-gate/fleet'
import { agentGroup, mcpGroup, modGroup, skillGroup } from '../../hooks/features/lean-gate/policy'
import { solo } from '../solo'
import { COMMANDS, SKILLS, START, lean, world } from './world'

const FLEET_LINES = FLEET_SKILLS.map(name => `- tare:${name}: The ${name} template.`)
const TARE_SKILLS = [SKILLS, ...FLEET_LINES, '- tare:sdd-task: Run one plan task.'].join('\n')
const TARE_COMMANDS = [...COMMANDS, { name: 'tare:sdd-task', description: 'Run one plan task.', source: 'plugin' as const, plugin: 'tare' }]
const TARE_AGENT = { agent: 'tare:haiku', description: 'haiku, no effort level.', source: 'plugin', provider: { plugin: 'tare@tare', tier: 'user' as const } }
const TARE_TOOL = { tool: 'mcp__tare__recall', description: 'Recall a handoff.', provider: { plugin: 'tare@tare', tier: 'user' as const } }

/** tare with lean-gate on or off, every other feature off but fleet-skills as asked. */
const mount = (isLeanGateOn: boolean, isFleetOn: boolean): TestOptions => ({
  options: { ...solo('lean-gate').options, leanGate: isLeanGateOn ? 'on' : 'off', fleetSkills: isFleetOn ? 'on' : 'off' },
})

/** Registers the fleet gate beneath tare as the entry module would above it: lean-gate off, fleet-skills as asked. */
const gate = (on: On, isFleetOn: boolean, isLeanGateOn = false): void =>
  gateFleetSkills(on, {
    level: isFleetOn ? 'fleet' : 'core',
    isOn: name => (name === 'fleet-skills' && isFleetOn) || (name === 'lean-gate' && isLeanGateOn),
  })

const listing = (text: string = TARE_SKILLS) => ({ type: 'skill_listing', text, origin: { kind: 'engine' } }) as const
const FLEET_PORTED = CATALOG.find(f => f.name === 'fleet-skills')?.isPorted === true

test("tare's own groups are no group: its plugin, tools, agents and module", solo('lean-gate'), () => {
  expect(skillGroup('tare:lean-manager', undefined)).toBeNull()
  expect(skillGroup('tare:sdd-task', TARE_COMMANDS.at(-1))).toBeNull()
  expect(agentGroup(TARE_AGENT)).toBeNull()
  expect(agentGroup({ ...TARE_AGENT, provider: { plugin: 'tare', tier: 'user' } })).toBeNull()
  expect(mcpGroup('tare', TARE_TOOL.provider)).toBeNull()
  expect(mcpGroup('tare')).toBeNull()
  expect(modGroup({ name: 'tare', tier: 'user' })).toBeNull()
  // Another plugin is still gated.
  expect(skillGroup('caveman:caveman-commit', COMMANDS[1])).toBe('plugin:caveman')
})

test('a fleet skill is hidden only while fleet-skills is off, and only tare\'s', solo('lean-gate'), () => {
  const off = (): boolean => false
  const on = (name: string): boolean => name === 'fleet-skills'
  expect(isFleetSkillHidden('tare:lean-manager', off)).toBe(true)
  expect(isFleetSkillHidden('tare:lean-manager', on)).toBe(false)
  expect(isFleetSkillHidden('lean-sessions:lean-manager', off)).toBe(false)
  expect(isFleetSkillHidden('lean-manager', off)).toBe(false)
  expect(isFleetSkillHidden('tare:sdd-task', off)).toBe(false)
  expect(isFleetSkillHidden(undefined, off)).toBe(false)
})

test('lean-gate leaves tare alone: its skills, agents and tools are on and never listed', solo('lean-gate'), async ($, on) => {
  on('command.list', {}, () => ({ value: TARE_COMMANDS }))
  world(on)
  await $.session.start(START)
  const shown = await $.prompt.attachment(listing())
  expect(shown.text).toContain('- tare:sdd-task')
  expect(shown.text).not.toContain('caveman')
  const skill = await $.tool.call({ tool: 'Skill', skill: 'tare:sdd-task' })
  expect(JSON.stringify(skill)).not.toContain('/lean on')
  expect((await $.agent.offer(TARE_AGENT)).isOffered).toBe(true)
  expect((await $.tool.describe(TARE_TOOL)).isDeferred).toBeUndefined()
  const call = await $.tool.call({ tool: 'mcp__tare__recall' } as never)
  expect(JSON.stringify(call)).not.toContain('lean-gate')
  const list = (await $.command.run(lean('list'))).text
  expect(list).not.toContain('tare')
  expect(list).toContain('plugin:caveman')
})

test("lean-gate on, fleet-skills off: lean-gate's own listing filter and Skill deny hide the fleet skills", mount(true, false), async ($, on) => {
  world(on)
  await $.session.start(START)
  const shown = await $.prompt.attachment(listing())
  for (const name of FLEET_SKILLS) expect(shown.text).not.toContain(`tare:${name}`)
  expect(shown.text).toContain('- tare:sdd-task')
  const skill = await $.tool.call({ tool: 'Skill', skill: 'tare:lean-handoff' })
  expect(JSON.stringify(skill)).toContain("tare:lean-handoff is one of tare's fleet skills, off at level core")
  expect(JSON.stringify(skill)).toContain('/tare level fleet')
  // Only tare's: a skill of the same name from another plugin is gated as that plugin.
  const other = await $.tool.call({ tool: 'Skill', skill: 'lean-sessions:lean-handoff' })
  expect(JSON.stringify(other)).toContain('/lean on plugin:lean-sessions')
  // Not held for an announcement: the level, not /lean, turns them on.
  await $.command.run(lean('on plugin:caveman all'))
  const sent = await $.prompt.submit({ text: 'go', origin: { kind: 'composer' }, wait: false })
  expect(sent.context?.join('\n') ?? '').not.toContain('lean-handoff')
})

test('lean-gate on, fleet-skills on: lean-gate follows ctx.isOn (on once fleet-skills is ported)', mount(true, true), async ($, on) => {
  world(on)
  await $.session.start(START)
  const shown = (await $.prompt.attachment(listing())).text ?? ''
  const skill = JSON.stringify(await $.tool.call({ tool: 'Skill', skill: 'tare:lean-handoff' }))
  expect(shown.includes('- tare:lean-manager')).toBe(FLEET_PORTED)
  expect(skill.includes("tare's fleet skills")).toBe(!FLEET_PORTED)
})

test('lean-gate off, fleet-skills off: gateFleetSkills hides the fleet skills and leaves the rest', mount(false, false), async ($, on) => {
  gate(on, false)
  world(on)
  await $.session.start(START)
  const shown = await $.prompt.attachment(listing())
  for (const name of FLEET_SKILLS) expect(shown.text).not.toContain(`tare:${name}`)
  expect(shown.text).toContain('caveman')
  const skill = await $.tool.call({ tool: 'Skill', skill: 'tare:lean-handoff' })
  expect(JSON.stringify(skill)).toContain("tare:lean-handoff is one of tare's fleet skills, off at level core")
  const other = await $.tool.call({ tool: 'Skill', skill: 'lean-sessions:lean-handoff' })
  expect(JSON.stringify(other)).not.toContain('refused')
  const only = await $.prompt.attachment(listing(['Skills:', '', FLEET_LINES[0] ?? ''].join('\n')))
  expect(only.text).toBeNull()
})

test('lean-gate off, fleet-skills on: gateFleetSkills keeps them listed and lets a Skill call through', mount(false, true), async ($, on) => {
  gate(on, true)
  world(on)
  await $.session.start(START)
  const shown = await $.prompt.attachment(listing())
  for (const name of FLEET_SKILLS) expect(shown.text).toContain(`- tare:${name}`)
  const skill = await $.tool.call({ tool: 'Skill', skill: 'tare:lean-handoff' })
  expect(JSON.stringify(skill)).not.toContain('fleet skills')
  expect(JSON.stringify(skill)).not.toContain('refused')
})

test('gateFleetSkills registers nothing while lean-gate is on: one Skill gate per plugin', mount(false, true), async ($, on) => {
  gate(on, false, true)
  world(on)
  await $.session.start(START)
  const shown = await $.prompt.attachment(listing())
  expect(shown.text).toContain('- tare:lean-manager')
  const skill = await $.tool.call({ tool: 'Skill', skill: 'tare:lean-handoff' })
  expect(JSON.stringify(skill)).not.toContain('fleet skills')
})

test('the fleet gate replays a failure beneath it once it called next', mount(false, true), async ($, on) => {
  gate(on, true)
  let runs = 0
  on('tool.call', { tool: 'Skill' }, () => {
    runs += 1
    throw new Error('beneath failed')
  })
  world(on)
  await $.session.start(START)
  await $.tool.call({ tool: 'Skill', skill: 'tare:lean-manager' }).catch(() => undefined)
  expect(runs).toBe(1)
})

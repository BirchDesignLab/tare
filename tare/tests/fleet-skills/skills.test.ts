// fleet-skills ships files, not hooks: its SKILLS list must match feature.json (the generated catalog) and what
// lean-gate's fleet gate hides by default. That the list matches the folders under tare/skills/ is checked by
// folders.check.mjs beside this file (node; a plugin test cannot read the disk).

import { expect, test } from 'claude-code/testing'

import { CATALOG } from '../../hooks/catalog'
import { SKILLS } from '../../hooks/features/fleet-skills/index'
import { FLEET_SKILLS, isFleetSkillHidden } from '../../hooks/features/lean-gate/fleet'
import { solo, START, world } from '../solo'

test('SKILLS is the catalog entry of fleet-skills and the fleet gate default', async () => {
  expect([...SKILLS]).toEqual(CATALOG.find(f => f.name === 'fleet-skills')?.skills ?? [])
  expect([...SKILLS].sort()).toEqual([...FLEET_SKILLS].sort())
})

test('the gate hides each bundled skill by its tare: name while the feature is off, and none while on', async () => {
  for (const s of SKILLS) {
    expect(isFleetSkillHidden(`tare:${s}`, () => false, SKILLS)).toBe(true)
    expect(isFleetSkillHidden(`tare:${s}`, name => name === 'fleet-skills', SKILLS)).toBe(false)
  }
  expect(isFleetSkillHidden('lean-sessions:lean-manager', () => false, SKILLS)).toBe(false)
})

test('on, the feature registers no command of its own', solo('fleet-skills'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect(w.commands.filter(c => c !== 'tare')).toEqual([])
})

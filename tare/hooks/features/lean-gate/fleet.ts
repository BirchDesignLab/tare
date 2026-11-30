// tare's fleet skills: the skills tare ships for running lanes (the old lean-sessions plugin's). A plugin's skills load
// whatever its module does, so while the fleet-skills feature is off they are taken out of the skill listing and a
// Skill call to one is refused, as lean-gate does for an off group; while it is on they are always on.
//
// Two paths, never both: while lean-gate is on, its own skill-listing filter and Skill-call deny do it (index.tsx,
// through isFleetSkillHidden); while it is off, the entry module's call to gateFleetSkills registers the same two
// hooks. One plugin must not stack a second Skill-call gate over lean-gate's: in one module, a throw in an inner
// registration's hook is answered by the outermost registration's .catch (`called` false, and its `next` runs beneath
// the module), so lean-gate's own fail-closed catch would never answer.

import type { On } from 'claude-code'

import type { Ctx } from '../../shared/feature'
import { SELF, filterSkillListing } from './policy'

/** The fleet-skills feature's skills, by their names under tare/skills/ (the model sees `tare:<name>`). */
export const FLEET_SKILLS: readonly string[] = ['lean-manager', 'lean-handoff', 'lean-lane-brief', 'lean-lane-message', 'lean-planner-brief']

/** The feature whose switch shows them. */
export const FLEET_FEATURE = 'fleet-skills'

/** Whether `name` (a listing's or a Skill call's) is one of tare's fleet skills, hidden because fleet-skills is off. */
export const isFleetSkillHidden = (
  name: unknown,
  isOn: (feature: string) => boolean,
  skills: readonly string[] = FLEET_SKILLS,
): boolean => typeof name === 'string' && name.startsWith(`${SELF}:`) && skills.includes(name.slice(SELF.length + 1)) && !isOn(FLEET_FEATURE)

/** The refusal of a Skill call to one while the feature is off. */
export const fleetOffNote = (skill: string, level: string): string =>
  `${skill} is one of tare's fleet skills, off at level ${level}. If the task needs it, ask the user to turn it on with /tare level fleet (or Fleet skills set to on in /config).`

/**
 * For the entry module, called whatever the level: while lean-gate is off, hides tare's fleet skills while
 * `ctx.isOn('fleet-skills')` is false (out of the skill listing, a Skill call refused); while lean-gate is on it
 * registers nothing, since lean-gate's own hooks do it. `skills` are the names under tare/skills/.
 */
export function gateFleetSkills(on: On, ctx: Pick<Ctx, 'isOn' | 'level'>, skills: readonly string[] = FLEET_SKILLS): void {
  if (ctx.isOn('lean-gate')) return
  const isHidden = (name: unknown): boolean => isFleetSkillHidden(name, ctx.isOn, skills)

  on('prompt.attachment', { type: 'skill_listing' }, async ($, e, next) => {
    const shown = await next(e)
    if (shown.text === null || ctx.isOn(FLEET_FEATURE)) return shown

    return { ...shown, text: filterSkillListing(shown.text, name => !isHidden(name)).text }
  }).catch(($, e, next) => next(e))

  // The catch: refuse a hidden fleet skill; where `next` had run, replay its settle; else refuse, as lean-gate does
  // what it could not check.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) =>
    isHidden(e.skill) ? { deny: fleetOffNote(e.skill, ctx.level) } : next(e),
  ).catch(($, e, next) =>
    isHidden(e.skill)
      ? { deny: fleetOffNote(String(e.skill), ctx.level) }
      : next.called
        ? next(e)
        : { deny: 'tare could not check this skill, so it refused it.' },
  )
}

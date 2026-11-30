// The fleet skills: the old lean-sessions plugin's five skills, shipped as files under tare/skills/<name>/SKILL.md and
// listed as `tare:<name>`. A plugin's skills load whatever its module does, so this feature registers no hook: while
// it is off, the entry module hides them (lean-gate's gateFleetSkills, with SKILLS as its third argument).

import type { Feature } from '../../shared/feature'

/** The skills this feature ships, by their folder names under tare/skills/ (the model sees `tare:<name>`). */
export const SKILLS: readonly string[] = ['lean-manager', 'lean-handoff', 'lean-lane-brief', 'lean-lane-message', 'lean-planner-brief']

export const register: Feature = () => {
  // Nothing to register: the skills are files, and hiding them while off is the entry module's job.
}

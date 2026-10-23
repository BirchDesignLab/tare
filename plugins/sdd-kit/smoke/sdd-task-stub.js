export const meta = {
  name: 'sdd-task-stub',
  description: 'Zero-agent stand-in for sdd-task: returns a canned result so sdd-wave nesting can be smoke-tested in the real runtime',
  phases: [],
}

/*
 * Smoke test for sdd-wave in the real Workflow runtime, with no agents and no repo changes:
 *   Workflow({ scriptPath: "<abs>/sdd-wave.js", args: { ...valid wave args,
 *     sddTaskPath: "<abs>/plugins/sdd-kit/smoke/sdd-task-stub.js" } })
 * Use one task, or make the first task park (a title containing "park"): between two complete tasks
 * the wave runs its verifyHead agent, and the stub's head is not a real sha.
 * Expect status "complete" (or "parked" with stoppedTask set), the task's echoCarries, and echoArgs
 * showing what sdd-wave passed down.
 */
const A = args || {}
const park = String(A.title || '').includes('park')
log(`sdd-task-stub: task ${A.task} from ${A.base}${park ? ' (parks)' : ''}`)
return {
  task: A.task,
  status: park ? 'parked' : 'complete',
  base: A.base,
  head: `${A.base}-t${A.task}`,
  commits: [],
  rounds: 0,
  budget: A.budget || 'standard',
  rulings: [
    { item: 'spec:I1', what: 'w', decision: 'stands', reason: `stub precedent from ${A.task}`, costIfWrong: 'c', fixInstruction: '', command: '', source: 'ruler' },
    { item: 'spec:I2', what: 'w', decision: 'fix', reason: 'settled in its own task', costIfWrong: 'c', fixInstruction: 'f', command: '', source: 'ruler' },
  ],
  supersededRulings: [],
  carryForward: [`obligation from task ${A.task}`],
  deferredMinors: [],
  parked: park ? [{ id: 'spec:I3' }] : [],
  questions: [],
  concerns: [],
  agents: 0,
  echoCarries: A.carries || '',
  echoArgs: Object.keys(A).sort(),
  ledgerLines: [`- Task ${A.task}: ${park ? 'parked' : 'complete'} (sdd-task-stub)`],
}

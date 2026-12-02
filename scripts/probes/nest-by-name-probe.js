export const meta = {
  name: 'tare-nest-by-name-probe',
  description: 'Zero-agent probe: can a workflow nest the user-level sdd-task by name, the way sdd-wave does?',
}
// Why: sdd-wave from a user-level install runs each task as workflow('sdd-task', args). That call by name was never
// seen working. This makes the same call with empty args: sdd-task checks its args before it starts any agent, so a
// refusal that starts with "sdd-task:" proves the name was found and the script ran, at no agent cost. An unknown
// name throws something else.
let outcome
try {
  const res = await workflow('sdd-task', {})
  outcome = { nested: 'returned', res }
} catch (err) {
  const message = String(err && err.message ? err.message : err)
  outcome = { nested: message.includes('sdd-task:') ? 'found and ran: sdd-task refused the empty args' : 'not found or did not run', message }
}
return outcome

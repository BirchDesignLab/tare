export const meta = {
  name: 'tare-user-workflow-probe',
  description: 'Zero-agent probe: does Workflow find a named workflow in ~/.claude/workflows/?',
}
// Copy to ~/.claude/workflows/tare-user-workflow-probe.js and run Workflow({ name: 'tare-user-workflow-probe' }).
// Found and run: a user-level sdd install is possible. Not found: sdd falls back to per-repo installs.
// Starts no agents and costs no tokens beyond the call.
return { found: true, args: args ?? null }

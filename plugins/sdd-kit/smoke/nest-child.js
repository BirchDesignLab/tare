export const meta = {
  name: 'sdd-kit-nest-child',
  description: 'Zero-agent child for the sdd-kit nesting smoke: echoes its args',
  phases: [],
}

/*
 * Launched only as a nested workflow({ scriptPath }) by nest-parent.js. Runs no agent.
 */
log(`nest-child: running with ${JSON.stringify(args)}`)
return { ok: true, echo: args }

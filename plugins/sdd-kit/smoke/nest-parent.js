export const meta = {
  name: 'sdd-kit-nest-parent',
  description: 'Zero-agent smoke: which scriptPath forms a nested workflow() resolves, and whether a stamped sdd-task loads',
  phases: [],
}

/*
 * Zero-agent smoke for the real Workflow runtime (no agent runs, nothing is written):
 *   Workflow({ scriptPath: "<abs>/plugins/sdd-kit/smoke/nest-parent.js", args: {
 *     paths: ["<abs, backslashes>", "<abs, forward slashes>", "plugins/sdd-kit/smoke/nest-child.js",
 *             "./nest-child.js", "nest-child.js"],
 *     stamped: "<abs path of an installed sdd-task.js>"     // optional
 *   } })
 * Each path is tried as workflow({ scriptPath }, { path }); the result says which resolved. The
 * stamped sdd-task is launched with args that fail its first check, so it throws before any agent:
 * an "sdd-task: ..." validation error proves the stamped file loads and parses in the runtime.
 */
const A = args || {}
const results = []
for (const p of A.paths || []) {
  try {
    const r = await workflow({ scriptPath: p }, { path: p })
    results.push({ path: p, ok: !!(r && r.ok), echo: r && r.echo })
  } catch (e) {
    results.push({ path: p, ok: false, error: String((e && e.message) || e).slice(0, 300) })
  }
}
let stamped = null
if (A.stamped) {
  try {
    await workflow({ scriptPath: A.stamped }, { task: 1 })
    stamped = { loaded: true, threw: false }
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 300)
    stamped = { loaded: /sdd-task: /.test(msg), threw: true, error: msg }
  }
}
log(`nest-parent: ${results.map((r) => `${r.ok ? 'ok' : 'FAIL'} ${r.path}`).join('; ')}${stamped ? `; stamped sdd-task ${stamped.loaded ? 'loads' : 'FAILED'}` : ''}`)
return { results, stamped }

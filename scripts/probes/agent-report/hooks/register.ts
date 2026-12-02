import type { Register } from 'claude-code'

// When does `agent.report` fire, and what does the Agent tool call hand back, for an agent that runs in the foreground
// and one that runs in the background?
// Why it exists: fanout sizes a subagent's report from the Agent tool call's result. The desktop app runs every agent
// in the background, where that result is only a launch notice, so the report-size note never shows there.
// Writes one line per event to AGENT_REPORT_PROBE_OUT. Run it through ../agent-report.mjs.

const lines: string[] = []

export const register: Register = on => {
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const asked = e as { run_in_background?: unknown; subagent_type?: unknown }
    lines.push(`Agent call: type ${String(asked.subagent_type)}, run_in_background ${String(asked.run_in_background)}, from agent ${String(e.agentId)}`)
    const r = await next(e)
    const res = r.result as { status?: unknown; agentId?: unknown } | undefined
    lines.push(`Agent call returned: status ${String(res?.status)}, agentId ${String(res?.agentId)}, text ${typeof r.text === 'string' ? r.text.length : 'none'} chars, result keys ${res === undefined ? 'none' : Object.keys(res).join(',')}`)
    const out = await $.env.get('AGENT_REPORT_PROBE_OUT')
    if (out !== undefined) await $.fs.write(out, lines.join('\n'))
    return r
  }).catch(($, e, next) => next(e))

  on('agent.report', {}, async ($, e, next) => {
    lines.push(`agent.report: agent ${e.agentId}, parent ${String(e.parentAgentId)}, type ${e.subagentType}, status ${e.status}, text ${e.text.length} chars`)
    const out = await $.env.get('AGENT_REPORT_PROBE_OUT')
    if (out !== undefined) await $.fs.write(out, lines.join('\n'))
    return next(e)
  }).catch(($, e, next) => next(e))
}

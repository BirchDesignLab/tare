import type { Register } from 'claude-code'

// Writes each tool's description as the model would see it (after the plugins beneath), so lean-gate's trimmed
// texts can be written against the engine's own and checked when the engine changes. Run through ../dump.ps1.

const seen: Record<string, { description: string; provider: string; isDeferred: boolean }> = {}

export const register: Register = on => {
  on('tool.describe', async ($, e, next) => {
    const d = await next(e)
    seen[e.tool] = { description: d.description, provider: e.provider.plugin, isDeferred: (d.isDeferred ?? e.isDeferred === true) }
    const out = await $.env.get('DESCRIBE_DUMP_OUT')
    if (out !== undefined && out !== '') await $.fs.write(out, JSON.stringify(seen, null, 1)).catch(() => undefined)

    return d
  }).catch(($, e, next) => next(e))
}

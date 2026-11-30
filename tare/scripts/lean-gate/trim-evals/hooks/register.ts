import type { Register } from 'claude-code'

import { TRIMS, applyCuts } from './trims'

// The eval arm for lean-gate's description trims: every trim on, nothing else. An eval run starts with an empty
// store, where lean-gate itself would have the trims off and every extension gated. ../run-trim-ab.ps1
// copies tare/hooks/features/lean-gate/trims.ts in beside this file and runs `claude plugin eval` against the no-plugin baseline.

// lean-gate's fingerprint (policy.ts), the same function: the cuts' spans are written with it.
const fingerprint = (text: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0

  return `${text.length}:${hash.toString(36)}`
}

export const register: Register = on => {
  on('tool.describe', { tool: /^(?!mcp__)/ }, async ($, e, next) => {
    const described = await next(e)
    const cuts = TRIMS[e.tool]
    if (cuts === undefined || e.provider.plugin !== 'engine') return described
    const trimmed = applyCuts(described.description, cuts, fingerprint)
    if (trimmed.missed.length > 0) $.ui.log(`lean-gate-trims: ${e.tool}: ${trimmed.missed.length} cuts left out`, { to: 'debug' })

    return { ...described, description: trimmed.text }
  }).catch(($, e, next) => next(e))
}

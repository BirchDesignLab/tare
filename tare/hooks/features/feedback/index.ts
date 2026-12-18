// feedback: the session's signal records (docs/feedback-format.md). The other features write their own through
// shared/feedback.ts; this one owns the switch (its on/off override: off, and no feature writes), /gripe, and the two
// signals no other feature sees: a compaction and a denied tool call. Everything stays in <config>/tare/feedback/.

import type { Feature } from '../../shared/feature'
import { emit } from '../../shared/feedback'

const NONE = 'say what went wrong after /gripe, e.g. /gripe the band hid the prompt'

export const register: Feature = (on, _options, ctx) => {
  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    try {
      await $.command.register({ name: 'gripe', description: 'Note what went wrong, kept on this machine', argumentHint: '<words>' })
    } catch {
      // another plugin has /gripe: the feature still writes its signals
    }
    return started
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'gripe' }, async ($, e) => {
    const words = e.args.trim()
    if (words === '') return { text: NONE }
    await emit($, ctx, { source: 'tare/gripe', signature: 'gripe', text: words })
    $.ui.toast('Noted.', { timeoutMs: 4000 })
    return { text: 'Noted.' }
  }).catch(() => ({ text: 'the command failed; see the debug log.' }))

  // A main-thread compaction that went through (not the engine's precompute, not a hook's veto).
  on('session.compact', {}, async ($, e, next) => {
    const compacted = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && compacted.skip === undefined) {
      await emit($, ctx, { signature: 'compaction', detail: { auto: e.trigger === 'auto' } })
    }
    return compacted
  }).catch(($, e, next) => next(e))

  // The engine's own word for a denied tool call; a seat whose guard skips classic hooks never raises it.
  on('classic.PermissionDenied', {}, async ($, e, next) => {
    const result = await next(e)
    await emit($, ctx, { signature: 'permission:denied', detail: { tool: String(e.tool_name) } })
    return result
  }).catch(($, e, next) => next(e))
}

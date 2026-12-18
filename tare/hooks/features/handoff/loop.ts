// handoff's compaction-loop breaker: the main thread auto-compacting again and again with little work between and
// nobody typing ends the turn and names /handoff transcript. Counts only what session.compact reports, so on a seat
// where that hook never runs (Team, Enterprise) nothing is counted and nothing fires.

import type { EngineInterface, On } from 'claude-code'

import type { Ctx } from '../../shared/feature'
import { guard } from '../../shared/guard'

export type LoopConfig = { compactions: number; calls: number }

// The person typed it: the terminal's prompt box, the desktop app (an SDK host) or a remote client.
const PEOPLE = new Set(['composer', 'bridge', 'sdk'])

let run = 0
let calls = 0
let mainTurn: string | undefined

export const loopText = (n: number, calls: number): string =>
  `handoff: ${n} automatic compactions in a row, each under ${calls} calls after the last, with no prompt from you: the turn is stopped. /handoff transcript writes a handoff from the transcript; start fresh from it.`

/** A native notification; where none is sent (the desktop has no surface for it), a toast. */
async function tell($: EngineInterface, text: string): Promise<void> {
  $.ui.log(text)
  const sent = await $.ui.notify(text, { title: 'handoff' }).catch(() => null)
  if (sent === null || !sent.isSent) $.ui.toast(text, { timeoutMs: 20_000 })
}

async function breakLoop($: EngineInterface, ctx: Ctx, cfg: LoopConfig): Promise<void> {
  const n = run
  run = 0
  calls = 0
  const turnId = mainTurn
  if (turnId !== undefined) $.clock.after(0, () => void guard($, ctx, 'loop stop', () => $.turn.abort({ turnId })))
  await tell($, loopText(n, cfg.calls))
}

/** Registers the breaker's hooks; with `compactions` 0 it registers none. */
export function registerLoop(on: On, cfg: LoopConfig, ctx: Ctx): void {
  if (cfg.compactions <= 0) return
  run = 0
  calls = 0

  on('turn.start', {}, async ($, e, next) => {
    if (e.agentId === undefined) mainTurn = e.turnId
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', {}, async ($, e, next) => {
    if (PEOPLE.has(e.origin.kind) && e.isMeta !== true) {
      run = 0
      calls = 0
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', {}, async ($, e, next) => {
    if (e.agentId === undefined) calls += 1
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.compact', {}, async ($, e, next) => {
    const compacted = await next(e)
    if (e.agentId !== undefined || e.trigger === 'precompute' || compacted.skip !== undefined) return compacted
    if (e.trigger !== 'auto') {
      // Anything but the engine's own `auto`: a typed or sent /compact (`manual`) or a plugin's $.session.compact() (`plugin`). The person is there.
      run = 0
    } else {
      run = run > 0 && calls < cfg.calls ? run + 1 : 1
      if (run >= cfg.compactions) await guard($, ctx, 'loop break', () => breakLoop($, ctx, cfg))
    }
    calls = 0
    return compacted
  }).catch(($, e, next) => next(e))
}

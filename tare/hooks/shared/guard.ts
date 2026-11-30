// A debug log line per feature, and work that must never throw into the hook that started it.
//
// The mods had two guards: one awaited (radar, inbox-batcher) and one fire-and-forget (usage-meter, lean-gate).
// `guard` serves both: it resolves once the work settles and never rejects, so `await guard(...)` waits and
// `void guard(...)` does not.
//
// Both take `$` first and are plain imported functions on purpose: the engine's static scan follows `$` only into a
// function declared at the top of a file of the module (or a const bound to one), never into a closure or an object's
// method, and refuses the module otherwise. So no helper that takes `$` may live on ctx.

import type { EngineInterface } from 'claude-code'

export type Logs = Pick<EngineInterface, 'ui'>
/** Who writes: a feature's ctx (its `feature`) or a bare name (`tare` for the entry module). */
export type Who = { readonly feature: string } | string

const nameOf = (who: Who): string => (typeof who === 'string' ? who : who.feature)

/** A debug-log line: `tare/<feature>: <text>`. */
export function log($: Logs, who: Who, text: string): void {
  $.ui.log(`tare/${nameOf(who)}: ${text}`, { to: 'debug' })
}

/** Runs `work`; a throw or rejection is logged as `<what>: <error>` and swallowed. Never rejects. */
export async function guard($: Logs, who: Who, what: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work()
  } catch (err) {
    try {
      log($, who, `${what}: ${String(err)}`)
    } catch {
      // the log itself failed: nothing more to do
    }
  }
}

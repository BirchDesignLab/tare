// The engine's own time zone, from usage-meter's readTzOffset (shared by usage-meter, handoff and papercut).

import type { EngineInterface } from 'claude-code'

const MINUTE = 60_000
/** A zone read from the machine is kept this long in the store. */
export const TZ_KEEP_MS = 12 * 60 * MINUTE

/**
 * Minutes, as Date#getTimezoneOffset gives them, since the module's environment may not have a zone (it then
 * reads 0). The machine is asked once (node, else PowerShell) and the answer kept in the store as `tz` for 12
 * hours. usage-meter, handoff and papercut all keep `tz` in that shape, so features share the one key.
 * `own` is the module's own reading, a parameter only so a test can be the zone-less environment.
 */
export async function readTzOffset(
  $: Pick<EngineInterface, 'store' | 'process'>,
  now: number,
  own = new Date().getTimezoneOffset(),
): Promise<number> {
  if (own !== 0) return own
  const held = (await $.store.get('tz')) as { offset?: unknown; at?: unknown } | undefined
  if (typeof held?.offset === 'number' && typeof held.at === 'number' && now - held.at < TZ_KEEP_MS) {
    return held.offset
  }
  const asked: [string[], (out: string) => number][] = [
    [['node', '-e', 'process.stdout.write(String(new Date().getTimezoneOffset()))'], out => Number(out)],
    [['powershell', '-NoProfile', '-Command', '[TimeZoneInfo]::Local.GetUtcOffset([DateTime]::Now).TotalMinutes'], out => -Number(out)],
  ]
  for (const [argv, parse] of asked) {
    try {
      const ran = await $.process.run(argv, { timeoutMs: 5000 })
      const offset = parse(ran.stdout.trim())
      if (ran.exitCode === 0 && ran.stdout.trim() !== '' && Number.isFinite(offset)) {
        await $.store.set('tz', { offset, at: now })
        return offset
      }
    } catch {
      // not installed: try the next
    }
  }
  return 0
}

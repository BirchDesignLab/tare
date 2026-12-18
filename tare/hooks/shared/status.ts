// One status entry for the whole plugin. The engine keeps one status line per plugin ($.ui.status: "One per plugin;
// undefined removes it"), so tare composes it: each feature sets a segment of its own (usage-meter, lean-gate, tiering-guard, radar,
// inbox-batcher); the composer joins the segments in STATUS_RANK order
// and sets the plugin's one entry. A segment is the text the feature passes, unchanged. A feature may set more than one
// segment, each a named slot (`usage-meter/limits`), when what it says belongs in two places in the order.

import type { EngineInterface } from 'claude-code'

export const SEPARATOR = ' · '

/**
 * The segments' fixed order, most important first: the desktop footer cuts a long entry at its right end (side by
 * side, a pane shows about 60 characters), and past MAX_CHARS the composer drops from the right, so what a person
 * acts on leads.
 *   usage-meter/limits  the shared 5h and 7d limits: one number for every session on the account
 *   radar/state         dirty files, conflicts, the PR and CI: news that changes while you wait
 *   radar               the branch
 *   usage-meter         per call, session, month, the cache countdown (the context too, when the band is not showing it)
 *   inbox-batcher       messages held for a manager
 *   tiering-guard       the session's agent mix: a summary
 *   lean-gate           how much is kept out: set at the start, rarely changes
 * Features not named here follow in catalog order.
 */
export const STATUS_RANK: readonly string[] = ['usage-meter/limits', 'radar/state', 'radar', 'usage-meter', 'inbox-batcher', 'tiering-guard', 'lean-gate']

const featureOf = (key: string): string => key.split('/')[0] ?? key

/** The composer's order for these features (catalog order): STATUS_RANK first (a slot only when its feature is on), the rest after as given. */
export const statusOrder = (catalogOrder: readonly string[]): string[] => [
  ...STATUS_RANK.filter(key => catalogOrder.includes(featureOf(key))),
  ...catalogOrder.filter(name => !STATUS_RANK.includes(name)),
]
/**
 * The line is cut to this many characters. The engine draws the first 2000 on a terminal, where a status line is one
 * row anyway; the VS Code panel cuts it at 200 characters or two rows (code.claude.com/docs/en/plugins/mods/interface,
 * "Draw in the VS Code extension"). At 200 the composer makes the cut, at a segment, and keeps its ` +n`.
 */
export const MAX_CHARS = 200
const ELLIPSIS = '…'
/** A segment cut shorter than this is dropped instead (and counted in the `+n`). */
const MIN_CUT = 8

/**
 * The line for these segments: the non-empty ones in `order`, joined. Past `max` characters the segment that does
 * not fit is cut with an ellipsis (or dropped when too little of it would show) and the ones after it are dropped,
 * a ` +n` at the end counting what was cut away. Undefined when no segment has text.
 */
export const compose = (
  segments: ReadonlyMap<string, string>,
  order: readonly string[],
  max: number = MAX_CHARS,
  separator: string = SEPARATOR,
): string | undefined => {
  const known = order.filter(name => (segments.get(name) ?? '').trim() !== '')
  const strays = [...segments.keys()].filter(name => !order.includes(name) && (segments.get(name) ?? '').trim() !== '').sort()
  const texts = [...known, ...strays].map(name => (segments.get(name) ?? '').trim())
  if (texts.length === 0) return undefined
  const whole = texts.join(separator)
  if (whole.length <= max) return whole

  const more = (n: number): string => (n === 0 ? '' : ` +${n}`)
  const kept: string[] = []
  let used = 0
  for (let i = 0; i < texts.length; i++) {
    const text = texts[i] ?? ''
    const sep = kept.length === 0 ? 0 : separator.length
    const after = texts.length - i - 1
    if (used + sep + text.length + more(after).length <= max) {
      kept.push(text)
      used += sep + text.length
      continue
    }
    // This one does not fit whole: cut it, or drop it with the rest. Keeping the one before it left room for
    // ` +n` counting this one, so dropping always fits.
    const room = max - used - sep - more(after).length - ELLIPSIS.length
    if (room >= MIN_CUT || kept.length === 0) {
      kept.push(`${text.slice(0, Math.max(0, room)).trimEnd()}${ELLIPSIS}`)
      return `${kept.join(separator)}${more(after)}`
    }
    return `${kept.join(separator)}${more(after + 1)}`
  }
  return kept.join(separator)
}

// The composer's state: module memory, so a reload (an option change, an edit) starts it empty and each feature sets
// its segment again at session.start. One load of tare's module is one composer.
let order: readonly string[] = []
let max = MAX_CHARS
const parts = new Map<string, string>()
let last: string | undefined
let hasSet = false

/** Called by the entry module at each load: the segment order (statusOrder of the catalog), and nothing set yet. */
export const resetStatus = (featureOrder: readonly string[], maxChars: number = MAX_CHARS): void => {
  order = [...featureOrder]
  max = maxChars
  parts.clear()
  last = undefined
  hasSet = false
}

/**
 * In place of `$.ui.status(text)`: sets the calling feature's segment (undefined or blank clears it) and the
 * plugin's one entry to the composed line, when that line changed. Pass the feature's ctx as `who`. `slot` names one
 * of the feature's other segments (`status($, ctx, text, 'limits')`), placed where STATUS_RANK puts `feature/slot`.
 */
export function status($: Pick<EngineInterface, 'ui'>, who: { readonly feature: string }, text: string | undefined, slot?: string): void {
  const key = slot === undefined ? who.feature : `${who.feature}/${slot}`
  if (text === undefined || text.trim() === '') parts.delete(key)
  else parts.set(key, text)
  const line = compose(parts, order, max)
  if (hasSet && line === last) return
  hasSet = true
  last = line
  $.ui.status(line)
}

/** The line as last set (undefined when empty or never set). */
export const statusLine = (): string | undefined => last

/** Every segment as it stands, by feature. */
export const statusSegments = (): ReadonlyMap<string, string> => new Map(parts)

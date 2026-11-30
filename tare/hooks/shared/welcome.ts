// One welcome toast for the plugin. Six mods each kept `welcomed: true` in their own store and toasted on their
// first session; in tare the store is one, so features drop their own welcome and the entry module toasts once,
// naming the features turned on since the last welcome (a level raised later gets its own short toast).

import type { EngineInterface } from 'claude-code'

/** The store key: the names of the features already welcomed. */
export const WELCOMED_KEY = 'welcomed'

/** The names a stored value holds; anything that is not a list of strings (a mod's old `true`) is none. */
export const welcomedOf = (stored: unknown): string[] =>
  Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []

/**
 * The toast for features newly on, or undefined when none is. The engine puts the plugin's name in front of a
 * toast and a terminal shows one line of it: keep it short.
 */
export const welcomeText = (level: string, fresh: readonly string[], isFirst: boolean): string | undefined => {
  if (fresh.length === 0) return undefined
  return isFirst ? `on at ${level}: ${fresh.join(', ')}. /tare says what each does.` : `now on: ${fresh.join(', ')}. /tare says what each does.`
}

/**
 * Toasts the features in `on` not yet welcomed, once, and records them; resolves the text shown, if any. `extra`
 * (the store migration's line) rides in the same toast, since one plugin's toasts replace each other; alone when
 * there is no welcome to show.
 */
export async function welcomeOnce(
  $: Pick<EngineInterface, 'store' | 'ui'>,
  level: string,
  on: readonly string[],
  extra?: string,
): Promise<string | undefined> {
  const stored = await $.store.get(WELCOMED_KEY)
  const seen = welcomedOf(stored)
  const fresh = on.filter(name => !seen.includes(name))
  const welcome = welcomeText(level, fresh, seen.length === 0)
  if (welcome !== undefined) await $.store.set(WELCOMED_KEY, [...seen, ...fresh])
  const text = [welcome, extra].filter((x): x is string => x !== undefined && x !== '').join(' ')
  if (text === '') return undefined
  $.ui.toast(text, { timeoutMs: 15_000 })
  return text
}

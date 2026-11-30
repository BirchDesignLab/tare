// The demo plumbing every feature's command shares: `/<command> demo <id>` shows a surface through its real drawing code
// with sample data, `demo off` clears it, `demo` alone lists the ids. Pure: tested without the engine.

/** Ends a line or a toast a demo shows, so nobody takes sample data for real. */
export const DEMO_TAG = ' (demo)'

export type DemoAsk<Id extends string> = { kind: 'list' } | { kind: 'off' } | { kind: 'id'; id: Id } | { kind: 'unknown'; text: string }

/**
 * `demo` as the first word of a command's arguments, and what follows it; null when the arguments are not a demo.
 * Match this before any other reading of the arguments, so a demo never reaches the real action.
 */
export const demoWords = (args: string): string | null => {
  const m = /^\s*demo(?:\s+([\s\S]*))?$/i.exec(args)
  return m === null ? null : (m[1] ?? '').trim()
}

/** The words after `demo`: nothing is `list`, `off` is `off`, a known id is that id, anything else `unknown`. */
export const parseDemoWords = <Id extends string>(words: string, ids: readonly Id[]): DemoAsk<Id> => {
  const w = words.trim().toLowerCase()
  if (w === '') return { kind: 'list' }
  if (w === 'off') return { kind: 'off' }
  const id = ids.find(d => d === w)
  return id === undefined ? { kind: 'unknown', text: w } : { kind: 'id', id }
}

/** A command's arguments as a demo ask, or null when they are not one. */
export const parseDemo = <Id extends string>(args: string, ids: readonly Id[]): DemoAsk<Id> | null => {
  const words = demoWords(args)
  return words === null ? null : parseDemoWords(words, ids)
}

/** `/radar demo notify | status | off`: what the list answer says. */
export const demoIds = (command: string, ids: readonly string[]): string => `/${command} demo ${[...ids, 'off'].join(' | ')}`

/** The answer to a list or an unknown id; undefined for `off` and a known id, which the feature handles. */
export const demoHelp = <Id extends string>(command: string, ids: readonly Id[], ask: DemoAsk<Id>): string | undefined => {
  if (ask.kind === 'list') return `demo ids: ${demoIds(command, ids)}`
  if (ask.kind === 'unknown') return `"${ask.text}" is not a demo id. ${demoIds(command, ids)}`
  return undefined
}

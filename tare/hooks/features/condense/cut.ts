// The pure part of condense: which results it may shorten, how a stream is cut, and what the model is told.

export const HEAD = 5
export const TAIL = 20
export const DEFAULT_MIN_LINES = 60
/** The lowest minLines honoured: below it a cut would save almost nothing. */
const FLOOR = HEAD + TAIL + 5

export type Config = { on: boolean; minLines: number }

export const configOf = (o: Readonly<Record<string, unknown>>): Config => {
  const n = typeof o.minLines === 'number' && Number.isFinite(o.minLines) ? Math.round(o.minLines) : DEFAULT_MIN_LINES
  return { on: o.mode === 'on', minLines: Math.max(FLOOR, n) }
}

/** A shell tool's record, as far as condense reads it. */
export type Shell = { stdout: string; stderr: string; [k: string]: unknown }

/**
 * The record when it is a whole, finished, plain run: both streams strings, not interrupted, not backgrounded, not
 * an image, no special exit code, not already cut or saved by core. Anything else: undefined, left alone.
 */
export const plainRun = (result: unknown): Shell | undefined => {
  if (typeof result !== 'object' || result === null) return undefined
  const r = result as Record<string, unknown>
  if (typeof r.stdout !== 'string' || typeof r.stderr !== 'string') return undefined
  if (r.interrupted === true || r.isImage === true || r.stdoutHoldsOutputEnd === true) return undefined
  for (const k of ['backgroundTaskId', 'returnCodeInterpretation', 'persistedOutputPath', 'timedOutAfterMs', 'structuredContent']) {
    if (r[k] !== undefined) return undefined
  }
  return r as Shell
}

const split = (text: string): string[] => (text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/))

export const lineCount = (text: string): number => split(text).length

/** A stream cut to its first HEAD and last TAIL lines with one marker line between, or undefined when short. */
export const cutStream = (text: string, path: string): string | undefined => {
  const lines = split(text)
  if (lines.length <= HEAD + TAIL + 1) return undefined
  const gone = lines.length - HEAD - TAIL
  return [...lines.slice(0, HEAD), `... ${gone} lines left out by tare condense; full output: ${path} ...`, ...lines.slice(-TAIL)].join('\n')
}

/** What the file holds: the command, then each stream whole. */
export const fullText = (tool: string, command: string, r: Shell): string =>
  [`${tool}: ${command}`, '', '--- stdout ---', r.stdout, ...(r.stderr === '' ? [] : ['', '--- stderr ---', r.stderr]), ''].join('\n')

/** The one context line: what was left out, where the whole is, how to run uncut. */
export const contextLine = (o: { tool: string; total: number; both: boolean; path: string }): string =>
  `condense: this ${o.tool} run passed and printed ${o.total} lines; the result keeps the first ${HEAD} and last ${TAIL}` +
  `${o.both ? ' of each stream' : ''}. The full output is in ${o.path}: Read it (with offset and limit) if you need the middle. ` +
  `To get a run uncut, end the command with "# condense-off".`

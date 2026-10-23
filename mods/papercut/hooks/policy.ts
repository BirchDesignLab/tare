// Settings and the loop breaker's bookkeeping.

export type LoopMode = 'hint' | 'stop' | 'off'
export type Config = {
  editRescue: boolean
  pythonEncoding: boolean
  bashQuotes: boolean
  bashMaxChars: number
  gitRepo: boolean
  powershell51: boolean
  loop: LoopMode
  loopLimit: number
}

export const configOf = (options: Record<string, unknown>): Config => {
  const loop = options.loopBreaker
  const limit = options.loopLimit
  return {
    editRescue: options.editRescue !== false,
    pythonEncoding: options.pythonEncoding !== false,
    bashQuotes: options.bashQuotes !== false,
    bashMaxChars: typeof options.bashMaxChars === 'number' && options.bashMaxChars >= 0 ? Math.floor(options.bashMaxChars) : 7500,
    gitRepo: options.gitRepo !== false,
    powershell51: options.powershell51 !== false,
    loop: loop === 'stop' || loop === 'off' ? loop : 'hint',
    loopLimit: typeof limit === 'number' && Number.isFinite(limit) && limit >= 2 ? Math.floor(limit) : 3,
  }
}

/** Errors that are somebody's decision, not a loop: the user said no, or the permission classifier did. */
const DECISION = /doesn't want to proceed|user (denied|rejected)|Permission for this action was denied|was denied by|refused by/i

export const isDecision = (text: string): boolean => DECISION.test(text)

/** An error with the parts that change from call to call (numbers, paths, quoted names) blanked. */
export const signature = (tool: string, text: string): string => {
  const flat = text
    .replace(/[A-Za-z]:[\\/][^\s'"`)]*/g, '<path>')
    .replace(/(^|[\s'"(=])\/[\w.\-/]{2,}/g, '$1<path>')
    .replace(/'[^'\n]{0,80}'|"[^"\n]{0,80}"/g, '<q>')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
  return `${tool}: ${flat.slice(0, 140)}`
}

/** True on the limit-th time and every third time after it. */
export const due = (count: number, limit: number): boolean => count >= limit && (count - limit) % 3 === 0

export class Tally {
  private counts = new Map<string, number>()

  hit(loop: string, sig: string): number {
    const key = `${loop}\0${sig}`
    const n = (this.counts.get(key) ?? 0) + 1
    this.counts.set(key, n)
    return n
  }

  /** A new turn of the main thread forgets everything; a subagent's new turn only its own. */
  reset(loop?: string): void {
    if (loop === undefined) this.counts.clear()
    else for (const key of [...this.counts.keys()]) if (key.startsWith(`${loop}\0`)) this.counts.delete(key)
  }
}

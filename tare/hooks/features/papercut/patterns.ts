// Pure parts of the papercut: what a call looks like, the settings, and the state that counts patterns per loop.

export type Kind = 'sleep' | 'slice' | 'edit' | 'status'
export const KINDS: readonly Kind[] = ['sleep', 'slice', 'edit', 'status']

export type Config = {
  /** Hint on the Nth sleep-class call in a turn; 0 turns it off. */
  sleepAt: number
  /** Hint on the Nth `sed -n` slice of one file in a turn; 0 off. */
  sliceAt: number
  /** Hint on the Nth lone Edit in a row; 0 off. */
  editAt: number
  /** Hint on a `git status` this many seconds after the last one, when nothing since wrote; 0 off. */
  statusSeconds: number
  /** Minutes before the same hint may come again. */
  cooldownMinutes: number
  /** Hints per session, all kinds. */
  maxHints: number
  ledger: boolean
}

const whole = (v: unknown, fallback: number, min = 0): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min ? Math.floor(v) : fallback

export const configOf = (options: Record<string, unknown>): Config => ({
  sleepAt: whole(options.sleepAt, 3),
  sliceAt: whole(options.sliceAt, 4),
  editAt: whole(options.editAt, 3),
  statusSeconds: whole(options.statusSeconds, 30),
  cooldownMinutes: whole(options.cooldownMinutes, 10),
  maxHints: whole(options.maxHints, 12),
  ledger: options.ledger !== false,
})

/** A step of the model is "one batch" of calls: those that start while another runs or right after one ends. */
export const BATCH_GAP_MS = 1200

/** A shell command's segments: split on `|`, `&&`, `||`, `;` and newlines outside quotes. */
export const segments = (command: string): string[] => {
  const out: string[] = []
  let cur = ''
  let quote = ''
  for (let i = 0; i < command.length; i++) {
    const c = command[i] ?? ''
    if (quote !== '') {
      cur += c
      if (c === quote) quote = ''
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      cur += c
      continue
    }
    if (c === '|' || c === ';' || c === '\n' || c === '&') {
      if ((c === '|' || c === '&') && command[i + 1] === c) i++
      if (c === '&' && command[i - 1] === '>') {
        cur += c
        continue
      }
      if (cur.trim() !== '') out.push(cur.trim())
      cur = ''
      continue
    }
    cur += c
  }
  if (cur.trim() !== '') out.push(cur.trim())
  return out
}

const words = (segment: string): string[] => (segment.match(/'[^']*'|"[^"]*"|\S+/g) ?? []).map(w => w.replace(/^(['"])(.*)\1$/, '$2'))

const SLEEP = /(^|[\s;&|(){}`])(sleep|Start-Sleep)\s+(-(s|Seconds|Milliseconds|m)\s+)?\$?[\d.]+/i

/** A wait: `sleep N`, `Start-Sleep N`, alone or inside an until/while/for loop. */
export const isSleep = (command: string): boolean => SLEEP.test(command)

const normPath = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()

/** The file a `sed -n 'A,Bp' file` slice reads, or undefined. `cat f | sed -n ...` counts as a slice of f. */
export const slicedFile = (command: string): string | undefined => {
  const segs = segments(command)
  for (let i = 0; i < segs.length; i++) {
    const w = words(segs[i] ?? '')
    if (w[0] !== 'sed') continue
    let quiet = false
    let script: string | undefined
    const files: string[] = []
    for (let j = 1; j < w.length; j++) {
      const a = w[j] ?? ''
      if (/^-[a-zA-Z]+$/.test(a) && a.includes('n')) quiet = true
      if (/^-[a-zA-Z]*e$/.test(a) || a === '--expression') {
        script = w[++j] ?? ''
        continue
      }
      if (a.startsWith('-')) continue
      if (script === undefined) script = a
      else files.push(a)
    }
    if (script === undefined || !/p\s*$|p\s*;/.test(script)) continue
    if (!quiet) continue
    const file = files[0]
    if (file !== undefined) return normPath(file)
    const before = words(segs[i - 1] ?? '')
    if (before[0] === 'cat' && before.length === 2 && before[1] !== undefined) return normPath(before[1])
  }
  return undefined
}

const STATUS = /(^|[;&|(\s])git(\s+(-C\s+\S+|-c\s+\S+|--no-pager|--no-optional-locks))*\s+status\b/

export const isGitStatus = (command: string): boolean => STATUS.test(command)

const READ_ONLY_GIT = /^git(\s+(-C\s+\S+|-c\s+\S+|--no-pager|--no-optional-locks))*\s+(status|log|diff|show|rev-parse|ls-files|blame|describe|shortlog|grep|cat-file|ls-tree|reflog|merge-base|rev-list|name-rev)\b/
const READ_ONLY_HEAD = /^(ls|dir|cat|head|tail|wc|grep|egrep|fgrep|rg|find|pwd|echo|printf|which|where|type|stat|file|du|df|date|sleep|sort|uniq|cut|tr|awk|diff|cmp|basename|dirname|realpath|test|true|Get-ChildItem|Get-Content|Select-String|Get-Item|Test-Path|Resolve-Path|Get-Location|Write-Output|Write-Host|Start-Sleep|Measure-Object|Select-Object|Where-Object|Sort-Object|ForEach-Object|Format-Table|git status)\b/i
const READ_ONLY_GH = /^gh\s+(pr|run|issue|repo|api|auth)\s+(view|list|checks|status|diff|watch)\b/
const WRITES = /(^|[^2&>])>{1,2}(?!&|\s*\/dev\/null|\s*\$null)|\btee\b|\bsed\b[^|;&]*\s-[a-zA-Z]*i|-delete\b|-exec\b|\bOut-File\b|\bSet-Content\b|\bRemove-Item\b/

/** True when every segment of the command only reads. Unknown commands count as writing. */
export const readsOnly = (command: string): boolean => {
  if (WRITES.test(command)) return false
  return segments(command).every(s => {
    if (READ_ONLY_GIT.test(s) || READ_ONLY_GH.test(s)) return true
    if (/^sed\b/.test(s) && !/\s-[a-zA-Z]*i/.test(s)) return true
    return READ_ONLY_HEAD.test(s)
  })
}

const READS = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'ToolSearch', 'TaskList', 'TaskGet', 'Monitor', 'ListMcpResourcesTool', 'ReadMcpResourceTool'])

/** Does the call leave the work tree and its git state as it was? Unknown tools say no. */
export const isReadOnlyCall = (tool: string, command: string | undefined): boolean => {
  if (READS.has(tool)) return true
  if ((tool === 'Bash' || tool === 'PowerShell') && command !== undefined) return readsOnly(command)
  return false
}

/** What one call looked like to the coach. */
export type Look = {
  tool: string
  command?: string
  file?: string
}

export type Hit = { kind: Kind; n: number; detail: string }

/** Per loop (main or one subagent): what the current turn has shown so far. */
export class Loop {
  sleeps = 0
  slices = new Map<string, number>()
  inflight = 0
  lastEndAt = 0
  batchSize = 0
  batchTool = ''
  /** Batches closed in a row that held one Edit and nothing else. */
  lone = 0
  /** The Edit that opened the current batch, still lone as far as is known. */
  edits = 0
}

/** Session-wide git status memory. */
export class StatusMemory {
  lastAt = 0
  /** False once something that may write has run since the last git status. */
  clean = false
}

export class Observer {
  private loops = new Map<string, Loop>()
  readonly status = new StatusMemory()

  constructor(private cfg: Config) {}

  loop(id: string): Loop {
    let l = this.loops.get(id)
    if (l === undefined) {
      l = new Loop()
      this.loops.set(id, l)
    }
    return l
  }

  /** A new turn of a loop forgets what it counted. */
  newTurn(id: string): void {
    this.loops.set(id, new Loop())
  }

  /** The call starts: counts it, returns the patterns it completes (those past their threshold). */
  start(id: string, look: Look, now: number): { hits: Hit[]; seen: Kind[] } {
    const l = this.loop(id)
    const hits: Hit[] = []
    const seen: Kind[] = []
    const cmd = look.command

    const same = l.inflight > 0 || (l.batchSize > 0 && now - l.lastEndAt < BATCH_GAP_MS)
    if (!same) {
      if (l.batchSize > 0) l.lone = l.batchSize === 1 && l.batchTool === 'Edit' ? l.lone + 1 : 0
      l.batchSize = 0
      l.batchTool = look.tool
    }
    l.batchSize++
    l.inflight++

    if (look.tool === 'Edit' && !same) {
      l.edits = l.lone + 1
      if (l.edits >= 2) seen.push('edit')
      if (this.cfg.editAt > 0 && l.edits >= this.cfg.editAt) hits.push({ kind: 'edit', n: l.edits, detail: look.file ?? '' })
    }

    if (look.tool === 'Read' && look.file !== undefined) l.slices.delete(normPath(look.file))

    if ((look.tool === 'Bash' || look.tool === 'PowerShell') && cmd !== undefined) {
      if (isSleep(cmd)) {
        l.sleeps++
        seen.push('sleep')
        if (this.cfg.sleepAt > 0 && l.sleeps >= this.cfg.sleepAt) hits.push({ kind: 'sleep', n: l.sleeps, detail: '' })
      }
      if (look.tool === 'Bash') {
        const file = slicedFile(cmd)
        if (file !== undefined) {
          const n = (l.slices.get(file) ?? 0) + 1
          l.slices.set(file, n)
          seen.push('slice')
          if (this.cfg.sliceAt > 0 && n >= this.cfg.sliceAt) hits.push({ kind: 'slice', n, detail: file })
        }
      }
      if (isGitStatus(cmd)) {
        const gap = now - this.status.lastAt
        const quick = this.status.clean && gap <= this.cfg.statusSeconds * 1000
        if (quick) {
          seen.push('status')
          if (this.cfg.statusSeconds > 0) hits.push({ kind: 'status', n: Math.round(gap / 1000), detail: '' })
        }
        this.status.lastAt = now
        this.status.clean = readsOnly(cmd)
        return { hits, seen }
      }
    }

    if (!isReadOnlyCall(look.tool, cmd)) this.status.clean = false
    return { hits, seen }
  }

  /** The call ended. */
  end(id: string, now: number): void {
    const l = this.loop(id)
    l.inflight = Math.max(0, l.inflight - 1)
    l.lastEndAt = now
  }
}

/** The line appended to the result. `radar` says whether the radar mod is loaded. */
export const hintText = (hit: Hit, radar: boolean): string => {
  switch (hit.kind) {
    case 'sleep':
      return radar
        ? `papercut: wait #${hit.n} this turn. radar watches git, the PR and CI and starts a turn when CI finishes or a review lands: end your turn instead of polling.`
        : `papercut: wait #${hit.n} this turn. Each wait costs a whole call: make one wait that exits when the condition holds (run_in_background or Monitor), or end the turn and say what you wait for.`
    case 'slice':
      return `papercut: slice #${hit.n} of ${hit.detail} with sed -n. Read the span you need in one Read (offset and limit), or grep for it, instead of more slices.`
    case 'edit':
      return `papercut: edit #${hit.n} on its own in a row. Independent edits go in one response, as parallel Edit calls.`
    case 'status':
      return radar
        ? `papercut: git status ${hit.n}s after the last one, and nothing you ran since writes files. radar watches git and reports a change; reuse the last result.`
        : `papercut: git status ${hit.n}s after the last one, and nothing you ran since writes files. Reuse the last result.`
  }
}

/** Rate limiter: a hint of one kind at most once per cooldown, all kinds at most max per session. */
export class Limiter {
  private last = new Map<Kind, number>()
  given = 0

  constructor(private cfg: Config) {}

  allow(kind: Kind, now: number): boolean {
    if (this.given >= this.cfg.maxHints) return false
    const at = this.last.get(kind)
    if (at !== undefined && now - at < this.cfg.cooldownMinutes * 60_000) return false
    return true
  }

  record(kind: Kind, now: number): void {
    this.last.set(kind, now)
    this.given++
  }
}

/**
 * The local month (`YYYY-MM`) of an instant, given the offset in minutes as `Date#getTimezoneOffset` gives it
 * (UTC minus local; 300 for UTC-5). Computed in UTC so the module's own time zone, which may be none, plays no part.
 */
export const monthOf = (ms: number, tzOffset: number): string => {
  const d = new Date(ms - tzOffset * 60_000)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

// checks' settings and the pure parts of a check: which rules a file matches, whether it lies in the session's folder,
// and the argv with {file} filled in. Nothing here runs a program or takes `$`.

import { slash } from '../../shared/slash'

/** One entry of the edit setting: a glob and the command it runs, as an argv array. */
export type Rule = { glob: string; argv: readonly string[] }
export type Parsed = { rules: Rule[]; error?: string }
export type Config = Parsed & { timeoutMs: number }

const DEFAULT_TIMEOUT_S = 20
/** $.process.run's own ceiling: ten minutes. */
const MAX_TIMEOUT_S = 600

/** The edit setting: JSON, glob to argv. Empty is inert; anything malformed is an error and no rule at all. */
export const parseEdit = (text: unknown): Parsed => {
  if (typeof text !== 'string' || text.trim() === '') return { rules: [] }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { rules: [], error: 'is not JSON' }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { rules: [], error: 'must be a JSON object of glob to argv array' }
  }
  const rules: Rule[] = []
  for (const [glob, argv] of Object.entries(value as Record<string, unknown>)) {
    const ok = Array.isArray(argv) && argv.length > 0 && argv.every(a => typeof a === 'string') && (argv[0] as string).trim() !== ''
    if (!ok || glob.trim() === '') {
      return { rules: [], error: `entry "${glob.slice(0, 40)}" must map to a non-empty array of strings, the command first` }
    }
    rules.push({ glob, argv: argv as string[] })
  }
  return { rules }
}

/** The feature's options, by their bare names, defaults filled in. */
export const configOf = (options: Readonly<Record<string, unknown>>): Config => {
  const t = options.editTimeoutSeconds
  const seconds = typeof t === 'number' && Number.isFinite(t) && t > 0 ? Math.min(MAX_TIMEOUT_S, Math.max(1, t)) : DEFAULT_TIMEOUT_S
  return { ...parseEdit(options.edit), timeoutMs: Math.round(seconds * 1000) }
}

const isAbsolute = (p: string): boolean => /^[A-Za-z]:\//.test(p) || p.startsWith('/')

/** Windows paths (a drive letter or a UNC share) compare without case; others with it. */
export const caseless = (root: string): boolean => /^[A-Za-z]:\//.test(slash(root)) || slash(root).startsWith('//')

/** Forward slashes, `.` and `..` folded; a `..` past the root stays at the root. */
const fold = (path: string): string => {
  const parts = slash(path).split('/')
  const head = parts.shift() ?? ''
  const out: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return [head, ...out].join('/')
}

/** The file's path relative to the session's folder, forward slashes; undefined when it is not inside it. */
export const relativeTo = (root: string, file: string): string | undefined => {
  const base = fold(root)
  const raw = slash(file)
  const full = fold(isAbsolute(raw) ? raw : `${base}/${raw}`)
  const nocase = caseless(base)
  const [b, f] = nocase ? [base.toLowerCase(), full.toLowerCase()] : [base, full]
  const prefix = b.endsWith('/') ? b : `${b}/`
  if (!f.startsWith(prefix) || f.length === prefix.length) return undefined
  return full.slice(prefix.length)
}

export const inside = (root: string, file: string): boolean => relativeTo(root, file) !== undefined

const SPECIAL = /[.+^$()|[\]\\]/

/** A glob as a regex over a relative path: `**` spans folders (none too), `*` and `?` stay in one, `{a,b}` picks. */
const regexOf = (glob: string, nocase: boolean): RegExp => {
  const g = slash(glob).replace(/^\.\//, '')
  let src = ''
  let braces = 0
  for (let i = 0; i < g.length; i++) {
    const c = g[i] ?? ''
    if (c === '*' && g[i + 1] === '*') {
      if (g[i + 2] === '/') {
        src += '(?:.*/)?'
        i += 2
      } else {
        src += '.*'
        i += 1
      }
    } else if (c === '*') src += '[^/]*'
    else if (c === '?') src += '[^/]'
    else if (c === '{') {
      braces++
      src += '(?:'
    } else if (c === '}' && braces > 0) {
      braces--
      src += ')'
    } else if (c === ',' && braces > 0) src += '|'
    else src += SPECIAL.test(c) ? `\\${c}` : c
  }
  src += ')'.repeat(braces)
  return new RegExp(`^${src}$`, nocase ? 'i' : '')
}

/** Does a relative path match the glob? A glob with no slash is matched against the file name alone. */
export const globMatch = (glob: string, rel: string, nocase: boolean): boolean => {
  const target = slash(glob).includes('/') ? rel : rel.slice(rel.lastIndexOf('/') + 1)
  try {
    return regexOf(glob, nocase).test(target)
  } catch {
    return false
  }
}

/** The rule's argv with {file} replaced inside each argument. Never joined: no shell ever reads it. */
export const argvFor = (argv: readonly string[], file: string): string[] => argv.map(a => a.split('{file}').join(file))

/** A command as the model reads it in a note: its words joined, cut short. */
export const shown = (argv: readonly string[]): string => {
  const s = argv.join(' ')
  return s.length > 80 ? `${s.slice(0, 79)}…` : s
}

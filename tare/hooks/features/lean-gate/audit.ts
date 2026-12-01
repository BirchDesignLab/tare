// /lean audit's analysis, pure: what the instruction files loaded into every request weigh, the paths and commands
// named in them that are not there, and the lines said twice. The caller reads the files and answers `exists`;
// nothing here touches the disk. When unsure whether something is dead, it is not reported.

import { DEMO_TAG } from '../../shared/demo'
import { slash } from '../../shared/slash'
import { tokens } from './policy'
import type { AuditFile, AuditFinding, AuditView } from './state'

/** One instruction file as read. `scope` user: the person's own CLAUDE.md, loaded in every project. */
export type Source = { path: string; label: string; scope: 'user' | 'project'; text: string }

export type Facts = {
  /** The project root, forward slashes. */
  root: string
  /** Whether a path is there; undefined where it was not asked or could not be answered (never reported). */
  exists: (path: string) => boolean | undefined
  /** The root package.json's script names; null: no package.json there, so scripts are not checked. */
  scripts: ReadonlySet<string> | null
  /** Slash commands the session has, lowercased; null: the list was not had, so commands are not checked. */
  commands: ReadonlySet<string> | null
}

/** A path named in a file and the absolute spellings it may mean: dead only when none is there. */
export type PathRef = { line: number; ref: string; tries: string[] }

// The CLI's own commands, which a command list may leave out.
const BUILTINS = new Set(
  'add-dir agents bug clear compact config context cost doctor exit export help hooks ide init login logout mcp memory model permissions plugin plugins quit release-notes reload-plugins resume review rewind skills status terminal-setup usage vim'.split(' '),
)
// `/tmp` and the like in backticks are folders, not commands.
const SYSTEM_DIRS = new Set('bin dev etc home lib mnt opt proc sys tmp usr var'.split(' '))
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|org|net|io|dev|ai|co|app|sh|me)$/i
// A glob, a variable, a placeholder, home, a quote: what such a path means is not knowable here.
const UNSURE = /[*?{}[\]<>$%|=@"'`~,]/
// A line about a file still to be made, or an example: its paths may rightly not exist yet.
const MADE_LATER = /\b(creat|writ|generat|output|will be|gitignor)/i
const EXAMPLE = /\b(e\.g\.|for example|such as|for instance)/i
const LINK = /!?\[[^\]]*\]\(([^)\s]+)[^)]*\)/g
const SPAN = /`([^`]+)`/g
const SCRIPT = /\b(?:npm|pnpm|yarn|bun)\s+run\s+([\w:.-]+)|\bnpm\s+(test|start)\b/g
const MAX_SHOWN = 12

type Line = { n: number; text: string; isFenced: boolean }

/** Lines numbered from 1, with whether each is inside (or is) a code fence. */
const linesOf = (text: string): Line[] => {
  let isOpen = false

  return text.split(/\r?\n/).map((line, i) => {
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      isOpen = !isOpen

      return { n: i + 1, text: line, isFenced: true }
    }

    return { n: i + 1, text: line, isFenced: isOpen }
  })
}

const dirOf = (path: string): string => slash(path).replace(/\/[^/]*$/, '')

const clean = (word: string): string =>
  word
    .replace(/^[("']+/, '')
    .replace(/[.,;:!?)"']+$/, '')
    .replace(/:\d+(?::\d+)?$/, '')

const isUrl = (ref: string): boolean => /^[a-z][a-z0-9+.-]+:/i.test(ref) || /^www\./i.test(ref)

/** A token in prose or code that names a file or folder, and is sure enough to check. */
const isPathLike = (token: string): boolean => {
  if (token === '' || UNSURE.test(token) || /^[-#]/.test(token) || isUrl(token)) return false
  if (!/[\\/]/.test(token) || /^(\\\\|\/\/)/.test(token)) return false
  // A leading slash is a slash command, or a POSIX path this system may not have; `/c/x` is a drive.
  if (/^[\\/]/.test(token) && !/^\/[a-z]\//i.test(token)) return false
  const parts = token.split(/[\\/]/).filter(Boolean)
  const last = parts.at(-1) ?? ''
  if (parts.length === 0 || DOMAIN.test(parts[0] ?? '')) return false
  if (/^[a-z]:[\\/]/i.test(token) || /^\.\.?[\\/]/.test(token) || /^\/[a-z]\//i.test(token)) return true
  if (/[\\/]$/.test(token)) return parts.length > 1 || last.length >= 3 || last.includes('.')

  return /\.[a-z0-9]*[a-z][a-z0-9]*$/i.test(last)
}

/** A markdown link's target that names a local file: a bare name counts here. */
const isLinkPath = (target: string): boolean => target !== '' && !isUrl(target) && !UNSURE.test(target) && !target.startsWith('/')

const cleanLink = (target: string): string => target.replace(/[#?].*$/, '')

/** Where a path may lead: absolute as given; relative to the file's folder or the root; in the user's file, unknowable. */
const triesOf = (ref: string, source: Source, root: string): string[] | null => {
  const path = slash(/^\/[a-z]\//i.test(ref) ? `${ref[1]}:${ref.slice(2)}` : ref)
  if (/^[a-z]:\//i.test(path)) return [path]
  if (source.scope === 'user') return null

  return [...new Set([`${dirOf(source.path)}/${path}`, `${slash(root)}/${path}`])]
}

/** The paths a file names that are sure enough to check, outside code fences, with where each may lead. */
export const pathRefs = (source: Source, root: string): PathRef[] => {
  const refs: PathRef[] = []
  for (const { n, text, isFenced } of linesOf(source.text)) {
    if (isFenced || MADE_LATER.test(text) || EXAMPLE.test(text)) continue
    const add = (ref: string, isLink: boolean): void => {
      if (!(isLink ? isLinkPath(ref) : isPathLike(ref))) return
      const tries = triesOf(ref, source, root)
      if (tries !== null) refs.push({ line: n, ref, tries })
    }
    const rest = text
      .replace(LINK, (_, target: string) => {
        add(cleanLink(target), true)

        return ' '
      })
      .replace(SPAN, (_, body: string) => {
        for (const word of body.split(/\s+/)) add(clean(word), false)

        return ' '
      })
    for (const word of rest.split(/\s+/)) add(clean(word), false)
  }

  return refs
}

/** MEMORY.md's links to its own files (relative .md targets), in order. */
export const memoryLinks = (text: string): string[] => {
  const found = [...text.matchAll(LINK)].map(m => cleanLink(m[1] ?? '')).filter(t => isLinkPath(t) && /\.md$/i.test(t))

  return [...new Set(found)]
}

/** The folder name the CLI keeps a project's memory under: every character but a letter or digit made `-`. */
export const projectSlug = (root: string): string => root.replace(/[^a-zA-Z0-9]/g, '-')

const isKnownCommand = (name: string, commands: ReadonlySet<string>): boolean =>
  commands.has(name) ||
  BUILTINS.has(name) ||
  SYSTEM_DIRS.has(name) ||
  commands.has(name.split(':').at(-1) ?? name) ||
  [...commands].some(c => c.endsWith(`:${name}`))

/** Dead package.json scripts (fenced lines too) and slash commands the session lacks (inline code, outside fences). */
const commandsIn = ({ n, text, isFenced }: Line, facts: Facts): AuditFinding[] => {
  const found: AuditFinding[] = []
  if (facts.scripts !== null) {
    for (const m of text.matchAll(SCRIPT)) {
      const name = m[1] ?? m[2] ?? ''
      if (name !== '' && !name.startsWith('-') && !facts.scripts.has(name)) found.push({ kind: 'command', line: n, text: `no package.json script ${name}` })
    }
  }
  if (facts.commands !== null && facts.commands.size > 0 && !isFenced) {
    for (const m of text.matchAll(SPAN)) {
      const cmd = /^\/([a-z][\w:.-]*)(\s|$)/i.exec((m[1] ?? '').trim())
      const name = cmd?.[1]?.toLowerCase()
      if (name !== undefined && !isKnownCommand(name, facts.commands)) found.push({ kind: 'command', line: n, text: `unknown command /${name}` })
    }
  }

  return found
}

/** A line's words for comparing: no list or heading mark, no case, no punctuation. */
const wordsOf = (line: string): string =>
  line
    .replace(/^\s*(?:[-*+>]|#+|\d+[.)])\s+/, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** The audit of `sources`, in load order (a duplicate is reported on its later copy), files biggest first. */
export const auditSources = (sources: readonly Source[], facts: Facts): AuditView => {
  const seen = new Map<string, { source: Source; line: number }>()
  const files: AuditFile[] = sources.map(source => {
    const findings: AuditFinding[] = []
    for (const ref of pathRefs(source, facts.root)) {
      if (ref.tries.every(path => facts.exists(path) === false)) findings.push({ kind: 'path', line: ref.line, text: `missing path ${ref.ref}` })
    }
    for (const line of linesOf(source.text)) {
      if (source.scope === 'project' && !EXAMPLE.test(line.text)) findings.push(...commandsIn(line, facts))
      const key = wordsOf(line.text)
      if (line.isFenced || key.split(' ').length < 6) continue
      const first = seen.get(key)
      if (first === undefined) seen.set(key, { source, line: line.n })
      else findings.push({ kind: 'duplicate', line: line.n, text: `repeats ${first.source === source ? '' : `${first.source.label} `}line ${first.line}` })
    }
    findings.sort((a, b) => a.line - b.line)

    return { path: source.path, label: source.label, chars: source.text.length, findings }
  })
  const notes = [
    'Not checked: paths in code fences, under ~ or with a variable, globs, URLs, and relative paths and commands in your own CLAUDE.md (they depend on the project). Linked memory files load only when read.',
    ...(facts.scripts === null ? ['No package.json at the project root: npm scripts not checked.'] : []),
    ...(facts.commands === null || facts.commands.size === 0 ? ['No command list: slash commands not checked.'] : []),
  ]

  return { files: files.sort((a, b) => b.chars - a.chars), chars: files.reduce((n, f) => n + f.chars, 0), notes }
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** The pane's heading line. */
export const auditHead = (view: AuditView): string =>
  view.files.length === 0
    ? `No instruction files found here${view.isDemo === true ? DEMO_TAG : ''}.`
    : `${plural(view.files.length, 'instruction file')}, about ${tokens(view.chars)} tokens${view.isDemo === true ? DEMO_TAG : ''}.`

/** A file's row: its tokens, label and path. */
export const fileRow = (file: AuditFile): string => `~${tokens(file.chars)}  ${file.label}  ${file.path}`

/** A file's findings as shown, at most twelve and a count of the rest. */
export const findingRows = (file: AuditFile): string[] => [
  ...file.findings.slice(0, MAX_SHOWN).map(f => `line ${f.line} · ${f.text}`),
  ...(file.findings.length > MAX_SHOWN ? [`and ${file.findings.length - MAX_SHOWN} more`] : []),
]

/** The whole audit as text, for where no pane opens. */
export const auditText = (view: AuditView): string =>
  [auditHead(view), ...view.files.flatMap(f => [fileRow(f), ...findingRows(f).map(r => `  ${r}`)]), ...view.notes].join('\n')

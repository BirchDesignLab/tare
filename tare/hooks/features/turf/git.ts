// The git commands that can destroy or hide another session's work in the same work tree. Pure; tested on a table.
// A command counts when any piece of it (split at ;, &&, ||, |, newlines, parentheses) is one of them.

export type GitRisk = {
  /** One per family: the once-per-turn key. */
  kind: string
  /** The command as the note names it. */
  cmd: string
  /** What it may take from a peer working in the same tree. */
  what: string
}

const TOUCHES = "throws away uncommitted edits to the paths it names, the peer's too"
const REWRITES = 'rewrites commits and files under the peer while it works'

/** Split outside quotes, keeping quoted directory names and dropping comments. */
export const links = (command: string): string[] => {
  const out: string[] = []
  let start = 0
  let quote = ''
  for (let i = 0; i < command.length; i++) {
    const c = command[i] ?? ''
    if (quote !== '') {
      if (quote === '"' && c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '#' && (i === 0 || /\s/.test(command[i - 1] ?? ''))) {
      out.push(command.slice(start, i))
      while (i < command.length && command[i] !== '\n') i++
      start = i + 1
    } else if (';|\n(){}'.includes(c) || (c === '&' && command[i + 1] === '&')) {
      out.push(command.slice(start, i))
      if (c === '&') i++
      start = i + 1
    }
  }
  out.push(command.slice(start))
  return out.filter(s => s.trim() !== '')
}

const PREFIXES = new Set(['env', 'time', 'command', 'nice', 'nohup', 'sudo', 'exec', '&'])

/** Pair each git invocation with its own -C options, in order. */
export const gitPiece = (piece: string): { dirs: string[]; risk: GitRisk | null } | undefined => {
  const ws = piece.match(/(?:[^\s'"]+|'[^']*'|"(?:[^"\\]|\\.)*")+/g) ?? []
  let i = 0
  while (i < ws.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i] ?? '') || PREFIXES.has(ws[i] ?? ''))) i++
  if (!/^git(\.exe)?$/i.test(ws[i] ?? '')) return undefined
  i++
  // Global options: -C <dir> and -c <k=v> take a value; --no-pager, --git-dir=.. do not.
  const dirs: string[] = []
  while (i < ws.length && (ws[i] ?? '').startsWith('-')) {
    const opt = ws[i++] ?? ''
    if (opt === '-c') i++
    else if (opt.startsWith('-C')) {
      const dir = (opt === '-C' ? ws[i++] ?? '' : opt.slice(2)).replace(/^(['"])(.*)\1$/, '$2')
      if (dir !== '') dirs.push(dir)
    }
  }
  return { dirs, risk: classifyArgs(ws.slice(i)) }
}

const short = (args: readonly string[], letters: RegExp): boolean => args.some(a => /^-[A-Za-z]+$/.test(a) && letters.test(a.slice(1)))

const classifyArgs = (args: readonly string[]): GitRisk | null => {
  const [sub, ...rest] = args
  switch (sub) {
    case 'stash':
      return rest[0] === 'list' || rest[0] === 'show' ? null : { kind: 'stash', cmd: 'git stash', what: "takes every uncommitted change in this tree into the stash, the peer's too" }
    case 'reset':
      return rest.includes('--hard') ? { kind: 'reset', cmd: 'git reset --hard', what: "throws away every uncommitted change in this tree, the peer's too" } : null
    case 'clean':
      if (rest.includes('-n') || rest.includes('--dry-run') || short(rest, /n/)) return null
      return rest.includes('--force') || short(rest, /f/) ? { kind: 'clean', cmd: 'git clean -f', what: "deletes untracked files in this tree, the peer's new files too" } : null
    case 'checkout':
      if (rest.length === 0) return null
      if (rest.includes('--') || rest.includes('.')) return { kind: 'checkout-path', cmd: 'git checkout -- <path>', what: TOUCHES }
      return { kind: 'checkout', cmd: 'git checkout', what: 'switches the branch under the peer (or throws away edits to the paths it names)' }
    case 'restore':
      return rest.length === 0 ? null : { kind: 'restore', cmd: 'git restore', what: TOUCHES }
    case 'pull':
      return rest.some(a => a === '-r' || a === '--rebase' || (a.startsWith('--rebase=') && a !== '--rebase=false')) ? { kind: 'pull-rebase', cmd: 'git pull --rebase', what: REWRITES } : null
    case 'rebase':
      return ['--abort', '--quit', '--show-current-patch', '--edit-todo'].includes(rest[0] ?? '') ? null : { kind: 'rebase', cmd: 'git rebase', what: REWRITES }
    case 'add':
      return rest.some(a => ['-A', '--all', '.', '-u', '--update'].includes(a)) || short(rest, /[Au]/)
        ? { kind: 'add', cmd: 'git add -A', what: "stages the peer's unfinished changes with yours" }
        : null
    case 'commit':
      return rest.includes('--all') || short(rest, /a/) ? { kind: 'commit', cmd: 'git commit -a', what: "commits the peer's unfinished changes with yours" } : null
    case 'switch':
      return rest.length === 0 ? null : { kind: 'switch', cmd: 'git switch', what: 'switches the branch under the peer' }
    default:
      return null
  }
}

/** The first piece of the command that can take a peer's work, or null. */
export const classifyGit = (command: string): GitRisk | null => {
  for (const piece of links(command)) {
    const git = gitPiece(piece)
    if (git?.risk) return git.risk
  }
  return null
}

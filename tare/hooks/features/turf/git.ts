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

// Literal strings out of the way (a message that says "git stash" is no command), then comments.
const strip = (command: string): string =>
  command
    .replace(/'[^']*'/g, 'q')
    .replace(/"(?:[^"\\]|\\.)*"/g, 'q')
    .replace(/(^|\s)#.*$/gm, '$1')

const PREFIXES = new Set(['env', 'time', 'command', 'nice', 'nohup', 'sudo', 'exec', '&'])

/** The git subcommand and its arguments in one piece of a command line, or undefined when the piece is no git. */
const gitArgs = (piece: string): string[] | undefined => {
  const ws = piece.trim().split(/\s+/).filter(w => w !== '')
  let i = 0
  while (i < ws.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i] ?? '') || PREFIXES.has(ws[i] ?? ''))) i++
  if (!/^git(\.exe)?$/i.test(ws[i] ?? '')) return undefined
  i++
  // Global options: -C <dir> and -c <k=v> take a value; --no-pager, --git-dir=.. do not.
  while (i < ws.length && (ws[i] ?? '').startsWith('-')) i += ws[i] === '-C' || ws[i] === '-c' ? 2 : 1
  return ws.slice(i)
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
  for (const piece of strip(command).split(/&&|\|\||[;|\n(){}]/)) {
    const args = gitArgs(piece)
    const risk = args === undefined ? null : classifyArgs(args)
    if (risk !== null) return risk
  }
  return null
}

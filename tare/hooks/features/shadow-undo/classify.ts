// Which tool calls can write the work tree. A snapshot costs a few git calls, a missed one costs a broken tree: when
// in doubt a command counts as a write. Read-only means every piece of the command line is a known reader and
// nothing is redirected into a file. Starts from waste-census.mjs's read/search and status-poll classes.

const READERS = new Set(
  [
    // POSIX and Git Bash
    'cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'ls', 'dir', 'tree', 'wc', 'pwd', 'echo',
    'printf', 'which', 'where', 'type', 'file', 'stat', 'du', 'df', 'printenv', 'date', 'whoami', 'hostname',
    'uname', 'true', 'false', 'test', '[', '[[', 'sleep', 'diff', 'cmp', 'jq', 'basename', 'dirname', 'realpath',
    'readlink', 'sort', 'uniq', 'cut', 'tr', 'column', 'nl', 'od', 'xxd', 'md5sum', 'sha1sum', 'sha256sum', 'id', 'ps',
    'tasklist', 'cd', 'pushd', 'popd', 'export', 'set', 'unset', 'local', 'read', 'base64', 'fold', 'rev',
    'seq', 'history', 'man', 'help', 'exit',
    // PowerShell (compared lower-case)
    'get-content', 'gc', 'select-string', 'sls', 'get-childitem', 'gci', 'get-item', 'gi', 'get-location', 'gl',
    'test-path', 'resolve-path', 'measure-object', 'measure', 'get-command', 'gcm', 'write-output', 'write-host',
    'get-date', 'get-process', 'gps', 'format-table', 'ft', 'format-list', 'fl', 'select-object', 'select',
    'where-object', 'where', '?', 'sort-object', 'group-object', 'get-filehash', 'get-itemproperty', 'start-sleep',
    'out-string', 'out-null', 'convertfrom-json', 'convertto-json', 'get-member', 'get-help', 'get-variable',
    'get-alias', 'get-service', 'get-psdrive', 'split-path', 'join-path', 'get-acl', 'set-location', 'sl', 'push-location',
    'pop-location', 'write-verbose', 'write-debug', 'compare-object', 'get-unique', 'get-random', 'get-history',
  ].map(s => s.toLowerCase()),
)

// PowerShell: keywords (their bodies are judged as pieces of their own) and cmdlets whose verb only reads.
const PS_KEYWORDS = new Set(['if', 'elseif', 'else', 'foreach', 'for', 'while', 'do', 'return', 'try', 'catch', 'finally', 'switch', 'break', 'continue'])
const PS_READ_VERBS = /^(get|test|select|format|measure|convertto|convertfrom|compare|group|sort|find|resolve|split|join|search|show)-[a-z]+$/i

// Git subcommands that never write the work tree (refs, config and objects live in .git).
const GIT_SAFE = new Set([
  'status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'ls-remote', 'blame', 'grep', 'describe',
  'shortlog', 'reflog', 'cat-file', 'rev-list', 'merge-base', 'for-each-ref', 'show-ref', 'name-rev', 'fetch', 'push',
  'remote', 'help', 'version', 'count-objects', 'var', 'check-ignore', 'check-attr', 'whatchanged', 'cherry', 'config',
  'branch', 'tag', 'notes', 'show-branch', 'range-diff', 'diff-tree', 'diff-index', 'diff-files', 'annotate',
])
// `git stash list|show`, `git worktree list` read; the rest of those families write.
const GIT_SAFE_PAIRS = new Set(['stash list', 'stash show', 'worktree list', 'submodule status', 'lfs ls-files', 'lfs status'])
// gh writes the work tree only through these.
// `pr merge` can delete the branch and switch to the default one (-d); `repo sync` pulls into the work tree.
const GH_WRITERS = new Set(['pr checkout', 'repo clone', 'run download', 'release download', 'gist clone', 'repo fork', 'pr merge', 'repo sync'])

// Literal strings out of the way: single quotes always; double quotes when nothing runs inside them.
const stripQuotes = (cmd: string): string =>
  cmd
    .replace(/'[^']*'/g, "'q'")
    .replace(/"(?:[^"\\]|\\.)*"/g, quoted => (quoted.includes('$(') || quoted.includes('`') ? quoted : '"q"'))

// `$(...)` and backticks: each inner command is judged on its own, and the outer one reads a word in its place
// (`git diff $(git merge-base a b) b` is one git diff). Innermost first.
const liftSubstitutions = (cmd: string): { outer: string; inner: string[] } => {
  const inner: string[] = []
  let outer = cmd
  for (let i = 0; i < 20; i++) {
    const next = outer
      .replace(/\$\(([^()]*)\)/g, (_, body: string) => {
        inner.push(body)
        return 'Q'
      })
      .replace(/`([^`]*)`/g, (_, body: string) => {
        inner.push(body)
        return 'Q'
      })
    if (next === outer) break
    outer = next
  }
  return { outer, inner }
}

const NULL_TARGETS = new Set(['/dev/null', '$null', 'nul', 'NUL'])

// `>` or `>>` into anything but a null device or another descriptor (2>&1).
export const hasFileRedirect = (cmd: string): boolean => {
  const re = /(\d|&|\*)?>>?\s*([^\s;|&)]*)/g
  for (const m of cmd.matchAll(re)) {
    const target = m[2] ?? ''
    const before = cmd[(m.index ?? 0) - 1]
    if (before === '=' || before === '-') continue // => in a one-liner, -> in text
    if (target.startsWith('&')) continue
    if (NULL_TARGETS.has(target)) continue
    return true
  }
  return false
}

// A lone quote left where `"$(...)"` was cut is no word.
const words = (segment: string): string[] =>
  segment
    .trim()
    .split(/\s+/)
    .filter(w => w !== '' && !/^["']+$/.test(w))

const PREFIXES = new Set(['env', 'time', 'command', 'nice', 'noglob', 'nohup', 'sudo', 'exec', 'builtin'])

// Drops `FOO=bar` prefixes and the words that run the rest (`time npm test` is npm's).
const stripPrefixes = (ws: string[]): string[] => {
  let i = 0
  while (i < ws.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i] ?? '') || PREFIXES.has(ws[i] ?? ''))) i++
  return ws.slice(i)
}

// `2>&1`, `>/dev/null`, `2>$null`: not writes, and out of the way before the line is cut at `&`.
const dropHarmlessRedirects = (cmd: string): string =>
  cmd.replace(/(\d|&|\*)?>>?\s*(&\d+|\/dev\/null|\$null|nul|NUL)(?=$|[\s;|&)])/g, ' ')

const gitIsSafe = (ws: string[]): boolean => {
  // Skip global options: -C <dir>, -c k=v, --no-pager, --git-dir=..
  let i = 1
  while (i < ws.length && (ws[i] ?? '').startsWith('-')) i += ws[i] === '-C' || ws[i] === '-c' ? 2 : 1
  const sub = ws[i]
  if (sub === undefined) return true
  if (GIT_SAFE.has(sub)) {
    // `git branch -D` and `git tag -d` only touch refs; `git config` only .git/config: all safe for the work tree.
    return true
  }
  return GIT_SAFE_PAIRS.has(`${sub} ${ws[i + 1] ?? ''}`)
}

const segmentIsReadOnly = (segment: string): boolean => {
  let ws = stripPrefixes(words(segment))
  if (ws.length === 0) return true
  let head = (ws[0] ?? '').replace(/^\.\//, '')
  // PowerShell: `$x = <expr>` reads as its right side; `$_.Length -gt 1`, `$?` or `$p` alone is an expression.
  if (head.startsWith('$')) {
    if (/^\$(_|PSItem)\b/.test(head) || (ws.length === 1 && /^\$[\w:?]+$/.test(head))) return true
    const eq = ws.indexOf('=')
    if (/^\$[A-Za-z_:][\w:]*=?$/.test(head) && (eq === 1 || head.endsWith('='))) {
      ws = ws.slice(head.endsWith('=') ? 1 : 2)
      if (ws.length === 0) return true
      head = ws[0] ?? ''
      // A literal, a variable or a lifted substitution on the right: a value, not a command.
      if (/^(["']q["']|Q|\$[\w:]+|-?\d[\d.]*|@)$/.test(head)) return true
    } else return false
  }
  const lower = head.toLowerCase()
  if (PS_KEYWORDS.has(lower) || PS_READ_VERBS.test(head)) return true
  // A lone literal is PowerShell output (`{ "found" }`).
  if (ws.length === 1 && /^(["']q["']|Q)$/.test(head)) return true
  if (lower === 'git' || lower === 'git.exe') return gitIsSafe(ws)
  if (lower === 'gh' || lower === 'gh.exe') return !GH_WRITERS.has(`${ws[1] ?? ''} ${ws[2] ?? ''}`)
  if (lower === 'sed') return !ws.some(w => /^-[a-zA-Z]*i/.test(w) || w.startsWith('--in-place'))
  if (lower === 'find') return !ws.some(w => /^-(delete|exec|execdir|ok|okdir|fprint|fprintf|fls)$/.test(w))
  // `sort -o out` writes its output file; `uniq in out` writes the second file it names.
  // (-o after a cluster of sort's flags: -uo; PowerShell's `sort -Property` is not one.)
  if (lower === 'sort') return !ws.some(w => /^-[bcCdfghiMnrRsuVz]*o/.test(w) || w.startsWith('--output'))
  if (lower === 'uniq') return ws.slice(1).filter(w => !w.startsWith('-')).length < 2
  if (lower === 'tee') return ws.slice(1).every(w => w.startsWith('-') || NULL_TARGETS.has(w))
  if (/^(npm|pnpm|yarn)$/.test(lower)) return /^(ls|list|view|info|outdated|why|explain|config|root|bin|-v|--version)$/.test(ws[1] ?? '')
  if (/^(node|python|python3|py|dotnet|tsc|npx)$/.test(lower)) return ws.length === 2 && /^(-v|--version|-V)$/.test(ws[1] ?? '')
  return READERS.has(lower)
}

// A Bash or PowerShell command line: read-only when no piece of it writes.
export const isReadOnlyCommand = (command: string): boolean => {
  const { outer, inner } = liftSubstitutions(stripQuotes(command))
  return [outer, ...inner].every(part => {
    const text = dropHarmlessRedirects(part)
    if (hasFileRedirect(text)) return false
    // Pieces: separators, pipes, subshells, script blocks; a substitution left unlifted is cut too.
    return text.split(/&&|\|\||[;|&\n()`{}]|\$\(/).every(segmentIsReadOnly)
  })
}

const READ_ONLY_AGENTS_DEFAULT = ['Explore', 'Plan', 'claude-code-guide']

export const parseAgentList = (text: string | undefined): string[] =>
  text === undefined || text.trim() === ''
    ? READ_ONLY_AGENTS_DEFAULT
    : text
        .split(',')
        .map(s => s.trim())
        .filter(s => s !== '')

export type CallFacts = { tool: string; command?: string; subagentType?: string }

// Whether a snapshot should come before this call.
export const needsSnapshot = (call: CallFacts, readOnlyAgents: readonly string[]): boolean => {
  if (call.tool === 'Bash' || call.tool === 'PowerShell') return !isReadOnlyCommand(call.command ?? '')
  if (call.tool === 'Agent' || call.tool === 'Task') return !readOnlyAgents.includes(call.subagentType ?? 'general-purpose')
  return false
}

// One line for the pane and the commit message: the command, or the agent's type and description.
export const describeCall = (call: CallFacts & { description?: string }): string => {
  const raw =
    call.tool === 'Agent' || call.tool === 'Task'
      ? `${call.subagentType ?? 'general-purpose'}: ${call.description ?? ''}`
      : (call.command ?? '')
  const line = raw.replace(/\s+/g, ' ').trim()
  return line.length > 200 ? `${line.slice(0, 199)}…` : line
}

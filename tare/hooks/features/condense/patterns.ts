// Which shell commands are test, lint or build runs, the only ones condense ever shortens, and which passing runs still
// carry lines the model needs. Pure and conservative: a command it cannot read plainly is not a runner.

export const OPT_OUT = '# condense-off'
export const hasOptOut = (cmd: string): boolean => /#\s*condense-off\b/.test(cmd)

/** Script names a package manager runs as a test, lint or build: `test`, `build:web`, `lint`, `typecheck`. */
const SCRIPT = /^(test|build|lint|typecheck|type-check|check-types|tsc)(:[\w.:-]+)?$/

/** Flags that turn a runner into a listing, a watcher or a help page: never condensed. */
const NOT_A_RUN = /^-{1,2}(list|show|print|watch|help$|version$|init$|collect-only$|co$)/i

const SUBS = (...names: string[]) => (w: readonly string[]) => names.includes(w[1] ?? '')

/** One row per runner, on argv with env assignments and wrappers (npx, uv run, python -m) already taken off. */
export const RUNNERS: readonly { name: string; is: (w: readonly string[]) => boolean }[] = [
  { name: 'npm', is: w => w[0] === 'npm' && (w[1] === 'test' || w[1] === 't' || ((w[1] === 'run' || w[1] === 'run-script') && SCRIPT.test(w[2] ?? ''))) },
  { name: 'pnpm', is: w => w[0] === 'pnpm' && pmRuns(w.slice(1)) },
  { name: 'yarn', is: w => w[0] === 'yarn' && pmRuns(w.slice(1)) },
  { name: 'bun', is: w => w[0] === 'bun' && (w[1] === 'test' || w[1] === 'build' || (w[1] === 'run' && SCRIPT.test(w[2] ?? ''))) },
  { name: 'node --test', is: w => w[0] === 'node' && w.includes('--test') },
  { name: 'vitest', is: w => w[0] === 'vitest' && (w[1] === undefined || w[1] === 'run' || w[1].startsWith('-') || /[/.]/.test(w[1])) },
  { name: 'jest', is: w => w[0] === 'jest' },
  { name: 'pytest', is: w => w[0] === 'pytest' },
  { name: 'cargo', is: w => w[0] === 'cargo' && (SUBS('test', 'build', 'check', 'clippy')(w) || (w[1] === 'nextest' && w[2] === 'run')) },
  { name: 'go', is: w => w[0] === 'go' && SUBS('test', 'build', 'vet')(w) },
  { name: 'dotnet', is: w => w[0] === 'dotnet' && SUBS('test', 'build')(w) },
  { name: 'tsc', is: w => w[0] === 'tsc' },
  { name: 'eslint', is: w => w[0] === 'eslint' },
  { name: 'claude plugin test', is: w => w[0] === 'claude' && w[1] === 'plugin' && w[2] === 'test' },
]

/** pnpm and yarn after their own name: a test or build script, `run <script>`, or `exec <runner>` / `<runner>`. */
const pmRuns = (rest: readonly string[]): boolean => {
  let w = [...rest]
  for (;;) {
    const a = w[0] ?? ''
    if (a === '-r' || a === '--recursive' || a === '-s' || a === '--silent' || a === '-w' || a === '--workspace-root' || a.startsWith('--filter=')) w = w.slice(1)
    else if (a === '--filter' || a === '-F') w = w.slice(2)
    else break
  }
  const sub = w[0] ?? ''
  if (sub === 'test' || sub === 't' || SCRIPT.test(sub)) return true
  if (sub === 'run' || sub === 'run-script') return SCRIPT.test(w[1] ?? '')
  return runnerOf(sub === 'exec' ? w.slice(1) : w)
}

/** The command's name as the table knows it: `npm.cmd`, `dotnet.exe`, `./node_modules/.bin/jest` to `npm`, `dotnet`, `jest`. */
const nameOf = (word: string): string => {
  const w = word.toLowerCase()
  const bin = /(^|[\\/])node_modules[\\/]\.bin[\\/]([^\\/]+)$/.exec(w)
  return (bin?.[2] ?? w).replace(/\.(exe|cmd|bat|ps1)$/, '')
}

/** Does this argv run a runner from the table, after its wrappers? */
const runnerOf = (words: readonly string[]): boolean => {
  const head = nameOf(words[0] ?? '')
  let rest = words.slice(1)
  if (head === 'npx' || head === 'bunx') {
    while (rest[0] === '--yes' || rest[0] === '-y') rest = rest.slice(1)
  } else if ((head === 'uv' || head === 'poetry' || head === 'pipenv') && rest[0] === 'run') rest = rest.slice(1)
  else if (/^(python3?|py)$/.test(head) && rest[0] === '-m') rest = rest.slice(1)
  else rest = [...words]
  const w = rest.length === 0 ? [] : [nameOf(rest[0] ?? ''), ...rest.slice(1)]
  if (w.length === 0 || w.some(a => NOT_A_RUN.test(a))) return false
  return RUNNERS.some(r => r.is(w))
}

/** A segment that only sets up the run: a directory change or an environment variable. */
const isSetup = (seg: string, tool: 'Bash' | 'PowerShell'): boolean =>
  tool === 'Bash'
    ? /^(cd|pushd)\s+\S+$/.test(seg) || /^export\s+[A-Za-z_]\w*=\S*$/.test(seg)
    : /^(cd|pushd|Set-Location|sl)\s+\S+$/i.test(seg) || /^\$env:[A-Za-z_]\w*\s*=\s*\S+$/i.test(seg)

/**
 * Is the whole command a test, lint or build run whose exit status is the runner's own? Each `&&` link is a setup
 * step or a runner; a `;` or a new line may only follow setup (after a runner it would hide its exit status); the
 * last link is a runner. Pipes, `||`, backgrounding, substitutions, heredocs and redirects to a file all say no.
 */
export const isRunner = (command: string, tool: 'Bash' | 'PowerShell'): boolean => {
  const masked = command
    .replace(/(["'])(?:(?!\1)[^\n])*\1/g, 'Q')
    .replace(/\s+#.*$/gm, '')
    .replace(/\s*2>&1\s*$/gm, '')
    .trim()
  if (masked === '' || /[|`<>&]|\$\(/.test(masked.replace(/&&/g, ' '))) return false
  const parts = masked.split(/(&&|;|\n)/)
  let ranLast = false
  for (let i = 0; i < parts.length; i += 2) {
    const seg = (parts[i] ?? '').trim()
    const sep = parts[i + 1]
    if (seg === '') return false
    if (isSetup(seg, tool)) {
      ranLast = false
      continue
    }
    let words = seg.split(/\s+/)
    while (words.length > 1 && (/^[A-Za-z_]\w*=\S*$/.test(words[0] ?? '') || words[0] === 'env' || words[0] === 'time')) words = words.slice(1)
    if (!runnerOf(words)) return false
    if (sep !== undefined && sep !== '&&') return false
    ranLast = true
  }
  return ranLast
}

/** Lines that say a run exited 0 yet has something to report: failures, warnings, problem counts. */
const TROUBLE: readonly RegExp[] = [
  /\bFAIL(ED|URES?)?\b/,
  /^\s*(error|warning)(\[[\w-]+\])?:/im,
  /^\s*[✖✗×]\s/m,
  /\b[1-9]\d* (failed|failing|failures?|errors?|warnings?|problems?)\b/i,
  /\b[1-9]\d* (Error|Warning)\(s\)/,
]

export const troubled = (text: string): boolean => TROUBLE.some(r => r.test(text))

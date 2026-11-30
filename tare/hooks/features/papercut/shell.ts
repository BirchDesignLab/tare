// Pure checks on a shell command before it runs: bash quoting, git outside a repository, PowerShell 7 syntax.

export type Scan =
  | { kind: 'ok'; code: string }
  | { kind: 'open'; quote: "'" | '"'; line: number; code: string }
  | { kind: 'unknown'; code: string }

type Frame = { kind: 'cmd' | 'dq' | 'sub'; at: number; depth: number }

const lineOf = (s: string, at: number): number => s.slice(0, at).split('\n').length

/** First index at or after `from` of an unescaped `ch`, or -1. */
const closing = (s: string, from: number, ch: string, escapes: boolean): number => {
  for (let i = from; i < s.length; i++) {
    if (escapes && s[i] === '\\') i++
    else if (s[i] === ch) return i
  }
  return -1
}

const HEREDOC = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([A-Za-z_][\w.-]*))/

/** Where the heredoc bodies that start at `from` end: just past each terminator line, or -1. */
const skipBodies = (s: string, from: number, pending: { word: string; strip: boolean }[]): number => {
  let i = from
  for (const { word, strip } of pending) {
    for (;;) {
      if (i >= s.length) return -1
      const nl = s.indexOf('\n', i)
      const end = nl === -1 ? s.length : nl
      const text = s.slice(i, end).replace(/\r$/, '')
      i = nl === -1 ? s.length : nl + 1
      if ((strip ? text.replace(/^\t+/, '') : text) === word) break
    }
  }
  return i
}

/**
 * Walks a bash command the way bash reads quotes. 'open' only when the command ends inside a quote of its own and
 * nothing exotic was met; anything the walk cannot judge is 'unknown' and passes. `code` is the command with
 * quoted text, heredoc bodies and comments blanked, for the other checks.
 */
export const scanBash = (cmd: string): Scan => {
  const stack: Frame[] = [{ kind: 'cmd', at: 0, depth: 0 }]
  const pending: { word: string; strip: boolean }[] = []
  let code = ''
  let i = 0
  while (i < cmd.length) {
    const c = cmd[i] ?? ''
    const top = stack[stack.length - 1] as Frame
    if (top.kind === 'dq') {
      if (c === '\\') i += 2
      else if (c === '"') {
        stack.pop()
        code += '_'
        i++
      } else if (c === '$' && cmd[i + 1] === '(') {
        stack.push({ kind: 'sub', at: i, depth: 0 })
        i += 2
      } else if (c === '`') {
        const end = closing(cmd, i + 1, '`', true)
        if (end === -1) return { kind: 'unknown', code }
        i = end + 1
      } else i++
      continue
    }
    if (c === '\\') {
      code += '_'
      i += 2
    } else if (c === "'") {
      const end = closing(cmd, i + 1, "'", false)
      if (end === -1) return { kind: 'open', quote: "'", line: lineOf(cmd, i), code }
      code += '_'
      i = end + 1
    } else if (c === '"') {
      stack.push({ kind: 'dq', at: i, depth: 0 })
      i++
    } else if (c === '$' && cmd[i + 1] === "'") {
      const end = closing(cmd, i + 2, "'", true)
      if (end === -1) return { kind: 'open', quote: "'", line: lineOf(cmd, i), code }
      code += '_'
      i = end + 1
    } else if (c === '$' && cmd[i + 1] === '(') {
      stack.push({ kind: 'sub', at: i, depth: 0 })
      code += '$('
      i += 2
    } else if (c === '$' && cmd[i + 1] === '{') {
      const end = cmd.indexOf('}', i)
      if (end === -1) return { kind: 'unknown', code }
      code += '_'
      i = end + 1
    } else if (c === '`') {
      const end = closing(cmd, i + 1, '`', true)
      if (end === -1) return { kind: 'unknown', code }
      code += '_'
      i = end + 1
    } else if (c === '#' && (i === 0 || /[\s;&|(]/.test(cmd[i - 1] ?? ''))) {
      const nl = cmd.indexOf('\n', i)
      i = nl === -1 ? cmd.length : nl
    } else if (c === '<' && cmd[i + 1] === '<') {
      if (cmd[i + 2] === '<') {
        code += '<<<'
        i += 3
        continue
      }
      const m = HEREDOC.exec(cmd.slice(i))
      if (m === null) {
        code += '<<'
        i += 2
        continue
      }
      pending.push({ word: m[2] ?? m[3] ?? m[4] ?? '', strip: m[1] === '-' })
      code += '<<_'
      i += m[0].length
    } else if (c === '\n') {
      code += c
      i++
      if (pending.length > 0) {
        const end = skipBodies(cmd, i, pending)
        if (end === -1) return { kind: 'unknown', code }
        pending.length = 0
        i = end
      }
    } else if (c === '(' && top.kind === 'sub') {
      top.depth++
      code += c
      i++
    } else if (c === ')' && top.kind === 'sub') {
      if (top.depth === 0) stack.pop()
      else top.depth--
      code += c
      i++
    } else {
      code += c
      i++
    }
  }
  if (stack.length === 1) return { kind: 'ok', code }
  const top = stack[1] as Frame
  if (stack.length === 2 && top.kind === 'dq') return { kind: 'open', quote: '"', line: lineOf(cmd, top.at), code }
  return { kind: 'unknown', code }
}

export const BYPASS = '# papercut-ok'
export const hasBypass = (cmd: string): boolean => /#\s*papercut-ok\s*$/.test(cmd)

/** The refusal for a bash command that ends inside a quote. */
export const quoteMessage = (s: Extract<Scan, { kind: 'open' }>): string =>
  `${s.quote === "'" ? 'A single' : 'A double'} quote opened on line ${s.line} is never closed, so bash would fail with "unexpected EOF while looking for matching". ` +
  `Put the text in a file instead (a heredoc into a file with a quoted delimiter, or the Write tool) and pass the file's path. ` +
  `False alarm? End the command with "${BYPASS}" or turn off papercut's bashQuotes setting.`

/**
 * On Windows (Git Bash) the Bash tool cuts a command somewhere past 7,000 to 8,000 characters (the shell then ends
 * inside a quote: "unexpected EOF"); in the measured history 165 of 175 commands past 7,500 failed that way, heredoc
 * or not. Applied on Windows only: the cut was never seen elsewhere.
 */
export const DEFAULT_MAX_CHARS = 7500

export const lengthMessage = (chars: number, limit: number): string =>
  `This command is ${chars.toLocaleString('en-US')} characters; the Bash tool cuts commands past about 7,500 and the shell then fails with "unexpected EOF". ` +
  `Write the text to a file with the Write tool (or in pieces), then run or read that file. ` +
  `False alarm? End the command with "${BYPASS}" or raise papercut's bashMaxChars (now ${limit}; 0 turns the rule off).`

const GIT_OUTSIDE_OK = new Set(['init', 'clone', 'version', 'help', 'config', 'ls-remote', 'credential', 'daemon', 'bundle'])
const GIT_PATH_OPTS = /^(-C|--git-dir|--work-tree|--namespace)(=|$)/

/**
 * The first git subcommand in a masked command that needs a repository, or undefined. The whole command is exempt
 * when it changes directory, names a repository (-C, --git-dir, GIT_DIR) or uses --no-index.
 */
export const gitNeedingRepo = (code: string): string | undefined => {
  if (/(^|[\s;&|(])(cd|pushd|popd|Set-Location|sl)(\s|$)/.test(code)) return undefined
  if (/\bGIT_(DIR|WORK_TREE)=/.test(code) || /--no-index/.test(code)) return undefined
  for (const segment of code.split(/&&|\|\||[;|\n]/)) {
    const words = segment.trim().split(/\s+/).filter(w => w !== '')
    let k = 0
    while (k < words.length && /^[A-Za-z_]\w*=/.test(words[k] ?? '')) k++
    while (k < words.length && ['env', 'command', 'time', 'sudo'].includes(words[k] ?? '')) k++
    if (!/^git(\.exe)?$/.test(words[k] ?? '')) continue
    k++
    for (; k < words.length; k++) {
      const w = words[k] ?? ''
      if (GIT_PATH_OPTS.test(w)) return undefined
      if (w === '-c') k++
      else if (!w.startsWith('-')) break
    }
    const sub = words[k]
    if (sub === undefined || GIT_OUTSIDE_OK.has(sub)) continue
    return sub
  }
  return undefined
}

export const gitMessage = (sub: string, cwd: string): string =>
  `"git ${sub}" would fail: ${cwd} is not inside a git repository. ` +
  `cd to the repository first, or pass it with git -C <path>. ` +
  `False alarm? Turn off papercut's gitRepo setting.`

/** PowerShell text with strings, here-strings and comments blanked, so operators can be looked for. */
export const maskPowerShell = (cmd: string): string => {
  let out = ''
  let i = 0
  while (i < cmd.length) {
    const c = cmd[i] ?? ''
    const next = cmd[i + 1] ?? ''
    if (c === '@' && (next === '"' || next === "'") && /^[ \t]*\r?\n/.test(cmd.slice(i + 2))) {
      const m = new RegExp(`\\r?\\n${next}@`).exec(cmd.slice(i + 2))
      i = m === null ? cmd.length : i + 2 + m.index + m[0].length
      out += '_'
    } else if (c === '<' && next === '#') {
      const end = cmd.indexOf('#>', i + 2)
      i = end === -1 ? cmd.length : end + 2
    } else if (c === '#') {
      const nl = cmd.indexOf('\n', i)
      i = nl === -1 ? cmd.length : nl
    } else if (c === "'") {
      let j = i + 1
      while (j < cmd.length && !(cmd[j] === "'" && cmd[j + 1] !== "'")) j += cmd[j] === "'" ? 2 : 1
      i = j + 1
      out += '_'
    } else if (c === '"') {
      let j = i + 1
      while (j < cmd.length && cmd[j] !== '"') j += cmd[j] === '`' ? 2 : 1
      i = j + 1
      out += '_'
    } else if (c === '`') {
      i += 2
      out += '_'
    } else {
      out += c
      i++
    }
  }
  return out
}

export type PsSlip = { op: '&&' | '||' | '??'; fix: string }

/** PowerShell 7 operators in a command, with the 5.1 form to use instead. */
export const powershell7Syntax = (cmd: string): PsSlip | undefined => {
  const code = maskPowerShell(cmd)
  if (/&&/.test(code)) return { op: '&&', fix: 'cmd1; if ($?) { cmd2 }  (or separate calls; after a native program test $LASTEXITCODE -eq 0)' }
  if (/\|\|/.test(code)) return { op: '||', fix: 'cmd1; if (-not $?) { cmd2 }' }
  if (/(\$[\w:.]+|\)|\])\s*\?\?=?\s/.test(code)) return { op: '??', fix: 'if ($null -ne $x) { $x } else { $y }' }
  return undefined
}

export const powershellMessage = (s: PsSlip): string =>
  `"${s.op}" is PowerShell 7 syntax; this PowerShell is 5.1 and would stop with a parse error. Use: ${s.fix}. ` +
  `False alarm (this PowerShell is 7)? Set papercut's powershellEdition to 7, or turn off its powershell51 setting.`

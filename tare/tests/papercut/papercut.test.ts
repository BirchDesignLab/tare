import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { indentSignificant, rescueEdit } from '../../hooks/features/papercut/edit'
import { configOf, due, isDecision, powershellEdition, ps51Applies, signature, Tally } from '../../hooks/features/papercut/policy'
import { gitNeedingRepo, hasBypass, maskPowerShell, powershell7Syntax, scanBash } from '../../hooks/features/papercut/shell'
import { solo } from '../solo'

const PS51_DESC = 'Executes a given PowerShell command.\n\nPowerShell edition: Windows PowerShell 5.1 (powershell.exe)\n   - Pipeline chain operators `&&` and `||` are NOT available.'
const PS7_DESC = 'Executes a given PowerShell command.\n\nPowerShell edition: PowerShell 7+ (pwsh)\n   - Pipeline chain operators `&&` and `||` are available.'

describe('Edit rescue', () => {
  const fixOf = (file: string, old: string, next: string) => {
    const r = rescueEdit(file, old, next)
    if (!r.found) throw new Error(`no rescue: ${r.why}`)
    return r.fix
  }

  test('line endings: an LF old_string finds its place in a CRLF file, and new_string is written CRLF', () => {
    const file = 'a\r\nconst x = 1\r\nconst y = 2\r\nb\r\n'
    const fix = fixOf(file, 'const x = 1\nconst y = 2', 'const x = 3\nconst y = 4')
    expect(fix.relaxed).toBe('line endings')
    expect(fix.oldString).toBe('const x = 1\r\nconst y = 2')
    expect(fix.newString).toBe('const x = 3\r\nconst y = 4')
    expect(fix.note).toContain('CRLF')
  })

  test('line endings: a CRLF old_string in an LF file becomes LF', () => {
    const fix = fixOf('one\ntwo\nthree\n', 'one\r\ntwo', 'uno\r\ndos')
    expect(fix.oldString).toBe('one\ntwo')
    expect(fix.newString).toBe('uno\ndos')
  })

  test('whitespace: trailing blanks in the file are ignored', () => {
    const fix = fixOf('if (a) {   \n  go()\t\n}\n', 'if (a) {\n  go()\n}', 'if (b) {\n  stop()\n}')
    expect(fix.relaxed).toBe('whitespace')
    expect(fix.oldString).toBe('if (a) {   \n  go()\t\n}')
    expect(fix.newString).toBe('if (b) {\n  stop()\n}')
  })

  test('whitespace: a uniform indentation difference re-indents new_string', () => {
    const file = 'class A {\n    run() {\n        go()\n    }\n}\n'
    const fix = fixOf(file, '  run() {\n      go()\n  }', '  run() {\n      stop()\n  }')
    expect(fix.oldString).toBe('    run() {\n        go()\n    }')
    expect(fix.newString).toBe('    run() {\n        stop()\n    }')
    expect(fix.note).toContain('indented by 2')
  })

  test('whitespace: tabs against spaces still match, and new_string is kept as written', () => {
    const fix = fixOf('x\n\tgo()\ny\n', '    go()', '    stop()')
    expect(fix.oldString).toBe('\tgo()')
    expect(fix.newString).toBe('    stop()')
    expect(fix.note).toContain('kept as written')
  })

  test('two places match: nothing is applied', () => {
    const r = rescueEdit('a  \nb\n\na  \nb\n', 'a\nb', 'c')
    expect(r).toEqual({ found: false, why: 'many' })
  })

  test('no place matches, or old_string is blank: nothing is applied', () => {
    expect(rescueEdit('alpha\nbeta\n', 'gamma', 'x')).toEqual({ found: false, why: 'none' })
    expect(rescueEdit('alpha\n', '  \n', 'x')).toEqual({ found: false, why: 'empty' })
  })

  test('indentation-significant files: a non-uniform indent difference is not applied', () => {
    const file = 'def f():\n    if a:\n        go()\n'
    // old_string's lines differ from the file by 2 and then 4 spaces: no single shift places new_string safely.
    const old = '  if a:\n    go()'
    const next = '  if b:\n    stop()'
    expect(rescueEdit(file, old, next, 'src/app.py')).toEqual({ found: false, why: 'indent' })
    expect(rescueEdit(file, old, next, 'ci/build.yaml')).toEqual({ found: false, why: 'indent' })
    expect(rescueEdit('all:\n\tcc x\n', '    cc x', '    cc y', 'C:\\p\\Makefile')).toEqual({ found: false, why: 'indent' })
    // The same edit in a brace language still applies, new_string kept as written.
    expect(rescueEdit(file, old, next, 'src/app.ts')).toMatchObject({ found: true })
  })

  test('indentation-significant files: a uniform shift or a trailing-blank difference still applies', () => {
    const file = 'class A:\n    def run(self):\n        go()\n'
    const fix = fixOf(file, '  def run(self):\n      go()', '  def run(self):\n      stop()')
    expect(rescueEdit(file, '  def run(self):\n      go()', '  def run(self):\n      stop()', 'a.py')).toMatchObject({ found: true })
    expect(fix.newString).toBe('    def run(self):\n        stop()')
    expect(rescueEdit('key: 1   \nother: 2\n', 'key: 1\nother: 2', 'key: 3\nother: 2', 'x.yml')).toMatchObject({ found: true })
    expect([indentSignificant('a.py'), indentSignificant('GNUmakefile'), indentSignificant('a.ts'), indentSignificant(undefined)]).toEqual([true, true, false, false])
  })

  test('a fragment inside a line keeps the text around it', () => {
    const file = 'let total = add(a,   b)\n'
    const fix = fixOf(file, 'add(a, b)', 'sum(a, b)')
    expect(fix.oldString).toBe('add(a,   b)')
  })
})

describe('bash quotes', () => {
  const open = (cmd: string) => scanBash(cmd).kind === 'open'

  test('an unclosed single or double quote is found, with its line', () => {
    expect(scanBash("echo it's fine")).toMatchObject({ kind: 'open', quote: "'", line: 1 })
    expect(scanBash('echo ok\necho "never closed')).toMatchObject({ kind: 'open', quote: '"', line: 2 })
    expect(open("python -c 'print(1)")).toBe(true)
  })

  test('balanced commands pass, however many quotes they hold', () => {
    expect(open(`echo 'a b' "c d" 'it'"'"'s'`)).toBe(false)
    expect(open(`git commit -m "fix: it's done"`)).toBe(false)
    expect(open(`echo "a \\" b" && echo 'x'`)).toBe(false)
    expect(open(`echo $'it\\'s'`)).toBe(false)
    expect(open(`echo "$(echo "a'b")" done`)).toBe(false)
    expect(open('echo "`echo hi`"')).toBe(false)
  })

  test('heredoc bodies and comments may hold stray quotes', () => {
    expect(open("cat > f.txt <<'EOF'\nit's a \"test\nEOF\nls")).toBe(false)
    expect(open("cat <<-EOF\n\tdon't\n\tEOF\necho ok")).toBe(false)
    expect(open("cat <<A; cat <<'B'\nit's\nA\nit's too\nB")).toBe(false)
    expect(open("ls # don't look\necho ok")).toBe(false)
    expect(open("echo a#b's")).toBe(true)
  })

  test('what the scan cannot judge passes', () => {
    expect(scanBash("cat <<'EOF'\nnever ends").kind).toBe('unknown')
    expect(scanBash('echo `unclosed').kind).toBe('unknown')
    expect(scanBash('echo $(echo "a"').kind).toBe('unknown')
    expect(open('echo $((1 << 2))')).toBe(false)
  })

  test('the bypass is a trailing comment', () => {
    expect(hasBypass("echo it's # papercut-ok")).toBe(true)
    expect(hasBypass('echo ok')).toBe(false)
  })
})

describe('git outside a repository', () => {
  const sub = (cmd: string) => gitNeedingRepo(scanBash(cmd).code)

  test('finds the first git subcommand that needs a repository', () => {
    expect(sub('git status')).toBe('status')
    expect(sub('git --no-pager log -5')).toBe('log')
    expect(sub('FOO=1 git -c core.x=1 diff')).toBe('diff')
    expect(sub('npm test && git commit -m "x y"')).toBe('commit')
    expect(sub('echo hi | git apply')).toBe('apply')
  })

  test('commands that work anywhere, or name a place, are left alone', () => {
    expect(sub('git init')).toBeUndefined()
    expect(sub('git clone https://x/y.git')).toBeUndefined()
    expect(sub('git --version')).toBeUndefined()
    expect(sub('git config --global user.name x')).toBeUndefined()
    expect(sub('git -C ../other status')).toBeUndefined()
    expect(sub('cd repo && git status')).toBeUndefined()
    expect(sub('git diff --no-index a b')).toBeUndefined()
    expect(sub('GIT_DIR=x git log')).toBeUndefined()
    expect(sub('echo "git status"')).toBeUndefined()
    expect(sub("cat <<'EOF'\ngit status\nEOF")).toBeUndefined()
  })
})

describe('PowerShell 5.1', () => {
  test('&&, || and ?? are found with their 5.1 form', () => {
    expect(powershell7Syntax('git add . && git commit -m x')).toMatchObject({ op: '&&' })
    expect(powershell7Syntax('Test-Path x || Write-Host no')?.fix).toContain('-not $?')
    expect(powershell7Syntax('$name = $env:NAME ?? "none"')).toMatchObject({ op: '??' })
  })

  test('operators inside strings, here-strings and comments are not slips', () => {
    expect(powershell7Syntax('Write-Host "a && b"')).toBeUndefined()
    expect(powershell7Syntax("Select-String -Pattern 'a||b' f.txt")).toBeUndefined()
    expect(powershell7Syntax('# run a && b\nGet-Date')).toBeUndefined()
    expect(powershell7Syntax('$t = @"\nx && y\n"@\nWrite-Host $t')).toBeUndefined()
    expect(powershell7Syntax('git add .; if ($?) { git commit -m x }')).toBeUndefined()
    expect(maskPowerShell("Write-Host 'it''s' && x")).toContain('&&')
  })

  test("the edition is read from the PowerShell tool's description", () => {
    expect(powershellEdition(PS51_DESC)).toBe('5.1')
    expect(powershellEdition(PS7_DESC)).toBe('7')
    expect(powershellEdition('Executes a PowerShell command. Use pwsh syntax.')).toBe('7')
    expect(powershellEdition('Executes a PowerShell command.')).toBeUndefined()
    expect(powershellEdition(undefined)).toBeUndefined()
  })

  test('the rule applies on 5.1, never on 7, and on Windows when the edition is unknown; a set edition wins', () => {
    expect(ps51Applies('auto', '5.1', false)).toBe(true)
    expect(ps51Applies('auto', '7', true)).toBe(false)
    expect(ps51Applies('auto', undefined, true)).toBe(true)
    expect(ps51Applies('auto', undefined, false)).toBe(false)
    expect(ps51Applies('5.1', '7', false)).toBe(true)
    expect(ps51Applies('7', '5.1', true)).toBe(false)
    expect(['5.1', '7', 'auto', 'x', undefined].map(v => configOf({ powershellEdition: v }).powershellEdition)).toEqual(['5.1', '7', 'auto', 'auto', 'auto'])
  })
})

describe('loop breaker bookkeeping', () => {
  test('signatures blank numbers, paths and quoted names', () => {
    const a = signature('Read', "File does not exist: 'C:\\x\\a.ts' after 12 tries")
    const b = signature('Read', "File does not exist: 'D:\\y\\b.ts' after 99 tries")
    expect(a).toBe(b)
    expect(signature('Bash', 'exit 1: nope')).not.toBe(signature('Read', 'exit 1: nope'))
  })

  test('it is due on the limit and every third repeat after', () => {
    expect([1, 2, 3, 4, 5, 6, 7].filter(n => due(n, 3))).toEqual([3, 6])
  })

  test('counts are per loop and forgotten with the turn', () => {
    const t = new Tally()
    expect([t.hit('main', 's'), t.hit('main', 's'), t.hit('a1', 's')]).toEqual([1, 2, 1])
    t.reset('a1')
    expect(t.hit('a1', 's')).toBe(1)
    t.reset()
    expect(t.hit('main', 's')).toBe(1)
  })

  test('a decision is not a loop; settings fall back to the defaults', () => {
    expect(isDecision("The user doesn't want to proceed with this tool use.")).toBe(true)
    expect(isDecision('Permission for this action was denied by the Claude Code auto mode classifier.')).toBe(true)
    expect(isDecision('ENOENT')).toBe(false)
    expect(configOf({})).toEqual({
      editRescue: true,
      pythonEncoding: true,
      bashQuotes: true,
      bashMaxChars: 7500,
      gitRepo: true,
      powershell51: true,
      powershellEdition: 'auto',
      loop: 'hint',
      loopLimit: 3,
    })
    expect(configOf({ loopBreaker: 'stop', loopLimit: 5, gitRepo: false })).toMatchObject({ loop: 'stop', loopLimit: 5, gitRepo: false })
    expect(configOf({ loopBreaker: 'nonsense', loopLimit: 1 })).toMatchObject({ loop: 'hint', loopLimit: 3 })
  })
})

// The engine beneath: files, processes, the environment, and the tools themselves.
type World = {
  files: Record<string, string>
  cwd: string
  platform: 'windows' | 'macos' | 'linux'
  /** The PowerShell tool's description as the tool list gives it; undefined: no PowerShell tool. */
  psDescription: string | undefined
  gitInside: boolean
  env: Record<string, string>
  tools: Record<string, unknown>[]
  toasts: string[]
  aborts: string[]
  editReply: (input: Record<string, unknown>) => Record<string, unknown>
}

const world = (on: On, over: Partial<World> = {}): World => {
  const w: World = {
    files: {},
    cwd: 'C:\\git\\demo',
    platform: 'windows',
    psDescription: PS51_DESC,
    gitInside: true,
    env: {},
    tools: [],
    toasts: [],
    aborts: [],
    editReply: () => ({ result: { filePath: 'f' } }),
    ...over,
  }
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // tare's entry registers /tare at session start before its one welcome toast.
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.cwd', () => ({ value: w.cwd }))
  on('tool.list', () => ({
    value: [
      { name: 'Bash', description: 'Executes a bash command.', mcp: false },
      ...(w.psDescription === undefined ? [] : [{ name: 'PowerShell', description: w.psDescription, mcp: false }]),
    ],
  }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('env.get', (_, e) => ({ value: e.name === 'OS' ? (w.platform === 'windows' ? 'Windows_NT' : undefined) : w.env[e.name] }))
  on('env.set', (_, e) => {
    if (e.value === undefined) delete w.env[e.name]
    else w.env[e.name] = e.value
    return { value: {} }
  })
  on('fs.read', (_, e) => ({ value: w.files[e.path] ?? '' }))
  on('process.run', () => ({
    value: {
      exitCode: w.gitInside ? 0 : 128,
      stdout: '',
      stderr: w.gitInside ? '' : 'fatal: not a git repository (or any of the parent directories): .git',
    },
  }) as never)
  on('turn.abort', (_, e) => {
    w.aborts.push(e.turnId)
    return { value: undefined }
  })
  on('tool.call', (_, e) => {
    w.tools.push(e)
    if (e.tool === 'Edit') return w.editReply(e as unknown as Record<string, unknown>) as never
    if (e.tool === 'Read') return { result: 'File does not exist.', text: 'File does not exist.', isError: true } as never
    return { result: {} }
  })
  return w
}

const START = { cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true } as const
const NOT_FOUND = { result: 'String to replace not found in file.', text: 'String to replace not found in file.', isError: true }

// The welcome toast is tare's one shared welcome now (shared/welcome.ts), still shown once.
test('a session sets PYTHONIOENCODING once, unless it is already set; the welcome toast is once', solo('papercut'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.session.start(START)
  expect(w.env.PYTHONIOENCODING).toBe('utf-8')
  expect(w.toasts).toHaveLength(1)
})

test('an encoding the user set is kept', solo('papercut'), async ($, on) => {
  const w = world(on, { env: { PYTHONIOENCODING: 'latin-1' } })
  await $.session.start(START)
  expect(w.env.PYTHONIOENCODING).toBe('latin-1')
})

test('pythonEncoding off leaves the environment alone', solo('papercut', { pythonEncoding: false }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect(w.env.PYTHONIOENCODING).toBeUndefined()
})

test('an Edit that misses is retried with the relaxed match and says what was relaxed', solo('papercut'), async ($, on) => {
  const file = 'C:\\git\\demo\\a.txt'
  const w = world(on, { files: { [file]: 'one\r\ntwo\r\n' } })
  let calls = 0
  w.editReply = input => {
    calls++
    return input.old_string === 'one\ntwo' ? NOT_FOUND : { result: { filePath: file } }
  }
  await $.session.start(START)
  const ran = await $.tool.call({ tool: 'Edit', file_path: file, old_string: 'one\ntwo', new_string: 'uno\ndos' })
  expect(ran.isError).toBeUndefined()
  expect(calls).toBe(2)
  expect(w.tools.at(-1)).toMatchObject({ old_string: 'one\r\ntwo', new_string: 'uno\r\ndos' })
  expect(ran.context?.join(' ')).toContain('papercut: old_string differed from the file only in line endings')
})

test('an Edit with two relaxed matches, or replace_all, or editRescue off, keeps the engine error', solo('papercut'), async ($, on) => {
  const file = 'C:\\git\\demo\\a.txt'
  const w = world(on, { files: { [file]: 'a \nb\n\na \nb\n' } })
  w.editReply = () => NOT_FOUND
  await $.session.start(START)
  const twice = await $.tool.call({ tool: 'Edit', file_path: file, old_string: 'a\nb', new_string: 'c' })
  expect(twice.isError).toBe(true)
  const all = await $.tool.call({ tool: 'Edit', file_path: file, old_string: 'a\nb', new_string: 'c', replace_all: true })
  expect(all.isError).toBe(true)
  expect(w.tools.filter(t => t.tool === 'Edit')).toHaveLength(2)
})

test('editRescue off: no retry', solo('papercut', { editRescue: false }), async ($, on) => {
  const file = 'C:\\git\\demo\\a.txt'
  const w = world(on, { files: { [file]: 'one\r\ntwo\r\n' } })
  w.editReply = () => NOT_FOUND
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'Edit', file_path: file, old_string: 'one\ntwo', new_string: 'x' })).isError).toBe(true)
  expect(w.tools).toHaveLength(1)
})

// The hints see the rescue's second Edit: it starts while the first runs, so the response is a batch of two and
// the lone-edit streak starts over. Three plain Edits after it are the control: the hint lands on the third.
test('a rescued Edit and its retry are one response of two Edits to the hints: no lone-edit streak builds on them', solo('papercut'), async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-23T10:00:00Z') })
  const file = 'C:\\git\\demo\\a.txt'
  const w = world(on, { files: { [file]: 'one\r\ntwo\r\n' } })
  let isMissing = true
  w.editReply = input => (isMissing && input.old_string === 'one\ntwo' ? NOT_FOUND : { result: { filePath: file } })
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  const rows: string[] = []
  for (let i = 0; i < 6; i++) {
    isMissing = i < 3
    const first = w.tools.length
    await $.tool.call({ tool: 'Edit', file_path: file, old_string: 'one\ntwo', new_string: 'uno\ndos' })
    const id = w.tools[first]?.tool_use_id as string
    const row = await $.session.append({
      message: { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'edited' }] },
      door: 'tool-result',
      origin: { kind: 'tool', tool: 'Edit' },
      uuid: `row-${id}`,
    } as never)
    rows.push(JSON.stringify(row.message?.content))
    await clock.advance(5_000)
  }
  // Three rescued (two engine Edits each), then three that applied as sent.
  expect(w.tools.filter(t => t.tool === 'Edit')).toHaveLength(9)
  expect(rows.map(r => r.includes('papercut: edit #'))).toEqual([false, false, false, false, false, true])
  expect(rows[5]).toContain('papercut: edit #3 on its own in a row')
})

test('bash: unbalanced quotes are refused with the heredoc hint and the bypass', solo('papercut'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const refused = (await $.tool.call({ tool: 'Bash', command: "python -c 'print(1)" })).deny ?? ''
  expect(refused).toContain('papercut:')
  expect(refused).toContain('heredoc')
  expect(refused).toContain('# papercut-ok')
  expect(refused).toContain('bashQuotes')
  expect((await $.tool.call({ tool: 'Bash', command: "python -c 'print(1)'" })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: "echo it's # papercut-ok" })).deny).toBeUndefined()
  expect(w.tools).toHaveLength(2)
})

test('bash: a command past the length limit is refused with the Write hint', solo('papercut'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const long = ['cat > f.txt <<DOC', ...Array.from({ length: 700 }, () => 'line of text'), 'DOC'].join('\n')
  const refused = (await $.tool.call({ tool: 'Bash', command: long })).deny ?? ''
  expect(refused).toContain('characters; the Bash tool cuts commands past about 7,500')
  expect(refused).toContain('Write tool')
  expect(refused).toContain('bashMaxChars')
  expect((await $.tool.call({ tool: 'Bash', command: `${long} # papercut-ok` })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'x'.repeat(7000) })).deny).toBeUndefined()
  expect(w.tools).toHaveLength(2)
})

test('bashMaxChars 0: no length rule', solo('papercut', { bashMaxChars: 0 }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'Bash', command: 'x'.repeat(20000) })).deny).toBeUndefined()
  expect(w.tools).toHaveLength(1)
})

test('bashQuotes off: the command runs', solo('papercut', { bashQuotes: false }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'Bash', command: "echo it's" })).deny).toBeUndefined()
  expect(w.tools).toHaveLength(1)
})

test('git outside a repository is refused naming the directory; inside, -C and git init pass', solo('papercut'), async ($, on) => {
  const w = world(on, { gitInside: false, cwd: 'C:\\Users\\someone\\Downloads' })
  await $.session.start(START)
  const refused = (await $.tool.call({ tool: 'Bash', command: 'git status' })).deny ?? ''
  expect(refused).toContain('C:\\Users\\someone\\Downloads is not inside a git repository')
  expect(refused).toContain('git -C')
  expect(refused).toContain('gitRepo')
  expect((await $.tool.call({ tool: 'Bash', command: 'git -C C:\\git\\demo status' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git init' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'PowerShell', command: 'git log -1' })).deny).toContain('not inside a git repository')
  expect(w.tools).toHaveLength(2)

  w.gitInside = true
  w.cwd = 'C:\\git\\other'
  expect((await $.tool.call({ tool: 'Bash', command: 'git status' })).deny).toBeUndefined()
})

test('PowerShell: && and ?? are refused with the 5.1 form; on 7 the rule is off', solo('papercut'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const refused = (await $.tool.call({ tool: 'PowerShell', command: 'npm run build && npm test' })).deny ?? ''
  expect(refused).toContain('PowerShell 7 syntax')
  expect(refused).toContain('if ($?)')
  expect(refused).toContain('powershell51')
  expect((await $.tool.call({ tool: 'PowerShell', command: 'npm run build; if ($?) { npm test }' })).deny).toBeUndefined()
  expect(w.tools).toHaveLength(1)
})

test('powershell51 off: && runs', solo('papercut', { powershell51: false }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'PowerShell', command: 'a && b' })).deny).toBeUndefined()
  expect(w.tools).toHaveLength(1)
})

test('off Windows: no length rule, no PYTHONIOENCODING, and && passes where the PowerShell edition is unknown', solo('papercut'), async ($, on) => {
  const w = world(on, { platform: 'macos', psDescription: 'Executes a given PowerShell command.', cwd: '/Users/someone/demo' })
  await $.session.start(START)
  expect(w.env.PYTHONIOENCODING).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: `echo ${'x'.repeat(20000)}` })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'PowerShell', command: 'a && b' })).deny).toBeUndefined()
  // The rules that fail on every platform still apply.
  expect((await $.tool.call({ tool: 'Bash', command: "echo it's" })).deny).toContain('bashQuotes')
  expect(w.tools).toHaveLength(2)
})

test('off Windows, a PowerShell tool that says it is 5.1 still gets the rule', solo('papercut'), async ($, on) => {
  const w = world(on, { platform: 'linux', cwd: '/home/someone/demo' })
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'PowerShell', command: 'a && b' })).deny).toContain('PowerShell 7 syntax')
  expect(w.tools).toHaveLength(0)
})

test('Windows with PowerShell 7: && and ?? pass; the length rule still applies to Bash', solo('papercut'), async ($, on) => {
  const w = world(on, { psDescription: PS7_DESC })
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'PowerShell', command: 'a && b' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'PowerShell', command: '$x = $y ?? "z"' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'x'.repeat(9000) })).deny).toContain('bashMaxChars')
  expect(w.tools).toHaveLength(2)
})

test('Windows with an unknown edition: the 5.1 rule applies', solo('papercut'), async ($, on) => {
  const w = world(on, { psDescription: 'Executes a given PowerShell command.' })
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'PowerShell', command: 'a && b' })).deny).toContain('powershell51')
  expect(w.tools).toHaveLength(0)
})

test('powershellEdition 5.1: the rule applies whatever the description says', solo('papercut', { powershellEdition: '5.1' }), async ($, on) => {
  world(on, { platform: 'macos', psDescription: PS7_DESC })
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'PowerShell', command: 'a && b' })).deny).toContain('PowerShell 7 syntax')
})

const READ_ERR = { tool: 'Read', file_path: 'C:\\nope.ts' } as const
test('the same error three times in a turn gets a hint on the third', solo('papercut'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  const first = await $.tool.call(READ_ERR)
  const second = await $.tool.call(READ_ERR)
  const third = await $.tool.call(READ_ERR)
  expect(first.context).toBeUndefined()
  expect(second.context).toBeUndefined()
  expect(third.context?.join(' ')).toContain('this same error has come back 3 times')
  expect(w.aborts).toEqual([])

  await $.turn.start({ text: 'again', turnId: 't2' })
  expect((await $.tool.call(READ_ERR)).context).toBeUndefined()
})

test('loopBreaker stop: the third repeat ends the turn with a toast', solo('papercut', { loopBreaker: 'stop' }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  for (let i = 0; i < 3; i++) await $.tool.call(READ_ERR)
  expect(w.aborts).toEqual(['t1'])
  expect(w.toasts.at(-1)).toContain('stopped the turn')
  expect(w.toasts.at(-1)).toContain('loopBreaker')
})

test('loopBreaker off, and a different error each time, never trip', solo('papercut', { loopBreaker: 'off' }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  for (let i = 0; i < 4; i++) expect((await $.tool.call(READ_ERR)).context).toBeUndefined()
  expect(w.aborts).toEqual([])
})

test('a refusal of its own counts: the model retrying a refused command is stopped on the third', solo('papercut'), async ($, on) => {
  world(on)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  const cmd = { tool: 'Bash', command: "echo it's" } as const
  await $.tool.call(cmd)
  await $.tool.call(cmd)
  expect((await $.tool.call(cmd)).deny).toContain('this same error has come back 3 times')
})

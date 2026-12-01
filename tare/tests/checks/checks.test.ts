import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { argvFor, configOf, globMatch, inside, parseEdit, relativeTo } from '../../hooks/features/checks/config'
import { tailOf } from '../../hooks/features/checks/run'
import { also, solo } from '../solo'

describe('the edit setting', () => {
  test('a glob maps to an argv array; empty is inert', () => {
    expect(parseEdit('')).toEqual({ rules: [] })
    expect(parseEdit('  ')).toEqual({ rules: [] })
    expect(parseEdit('{"**/*.ts": ["npx", "tsc", "--noEmit", "{file}"]}')).toEqual({
      rules: [{ glob: '**/*.ts', argv: ['npx', 'tsc', '--noEmit', '{file}'] }],
    })
  })

  test('bad JSON, a non-object, or an entry that is not a non-empty string array is an error, and runs nothing', () => {
    expect(parseEdit('{nope').error).toContain('not JSON')
    expect(parseEdit('["tsc"]').error).toContain('object')
    expect(parseEdit('{"*.ts": "tsc {file}"}').error).toContain('*.ts')
    expect(parseEdit('{"*.ts": []}').error).toContain('*.ts')
    expect(parseEdit('{"*.ts": ["tsc", 3]}').error).toContain('*.ts')
    expect(parseEdit('{"*.ts": ["tsc", 3]}').rules).toEqual([])
  })

  test('the timeout falls back to 20 s and stays within 1 s and ten minutes', () => {
    expect(configOf({}).timeoutMs).toBe(20_000)
    expect(configOf({ editTimeoutSeconds: 5 }).timeoutMs).toBe(5_000)
    expect(configOf({ editTimeoutSeconds: 0 }).timeoutMs).toBe(20_000)
    expect(configOf({ editTimeoutSeconds: 9999 }).timeoutMs).toBe(600_000)
    expect(configOf({ editTimeoutSeconds: 0.2 }).timeoutMs).toBe(1_000)
  })
})

describe('globs', () => {
  test('** spans folders, including none; * and ? stay inside one', () => {
    expect(globMatch('**/*.ts', 'a.ts', false)).toBe(true)
    expect(globMatch('**/*.ts', 'src/deep/a.ts', false)).toBe(true)
    expect(globMatch('**/*.ts', 'src/a.tsx', false)).toBe(false)
    expect(globMatch('src/*.ts', 'src/a.ts', false)).toBe(true)
    expect(globMatch('src/*.ts', 'src/x/a.ts', false)).toBe(false)
    expect(globMatch('src/**', 'src/x/a.ts', false)).toBe(true)
    expect(globMatch('src/?.ts', 'src/a.ts', false)).toBe(true)
  })

  test('a glob with no slash matches the file name in any folder; braces are alternatives', () => {
    expect(globMatch('*.py', 'tools/x.py', false)).toBe(true)
    expect(globMatch('**/*.{ts,tsx}', 'ui/App.tsx', false)).toBe(true)
    expect(globMatch('**/*.{ts,tsx}', 'ui/App.js', false)).toBe(false)
    expect(globMatch('a+b.(x)', 'a+b.(x)', false)).toBe(true)
  })

  test('case is ignored only where the file system ignores it', () => {
    expect(globMatch('**/*.ts', 'SRC/A.TS', true)).toBe(true)
    expect(globMatch('**/*.ts', 'SRC/A.TS', false)).toBe(false)
  })
})

describe('the session folder', () => {
  test('a file inside is relative to it; outside, a sibling with the same prefix, or a climb out, is not', () => {
    expect(inside('C:\\git\\demo', 'C:\\git\\demo\\src\\a.ts')).toBe(true)
    expect(inside('C:/git/demo', 'c:\\GIT\\Demo\\a.ts')).toBe(true)
    expect(inside('C:\\git\\demo', 'C:\\git\\demo2\\a.ts')).toBe(false)
    expect(inside('C:\\git\\demo', 'C:\\git\\demo\\..\\other\\a.ts')).toBe(false)
    expect(inside('C:\\git\\demo', 'D:\\a.ts')).toBe(false)
    expect(inside('/home/me/demo', '/home/me/Demo/a.ts')).toBe(false)
    expect(inside('/home/me/demo', '/home/me/demo/./src/../a.ts')).toBe(true)
    expect(inside('C:\\git\\demo', 'C:\\git\\demo')).toBe(false)
    expect(relativeTo('C:\\git\\demo', 'C:\\git\\demo\\src\\a.ts')).toBe('src/a.ts')
    expect(relativeTo('C:\\git\\demo', 'src\\a.ts')).toBe('src/a.ts')
  })

  test('{file} is replaced inside each argument and never joined into one string', () => {
    expect(argvFor(['tsc', '--noEmit', '{file}'], 'C:\\a b\\x.ts')).toEqual(['tsc', '--noEmit', 'C:\\a b\\x.ts'])
    expect(argvFor(['lint', '--file={file}', 'x'], 'f; rm -rf /')).toEqual(['lint', '--file=f; rm -rf /', 'x'])
    expect(argvFor(['make', 'check'], 'x.c')).toEqual(['make', 'check'])
  })
})

describe('output', () => {
  test('the last 20 lines of stdout then stderr, blank edges trimmed, long lines cut', () => {
    const out = Array.from({ length: 25 }, (_, i) => `line ${i + 1}`).join('\n')
    const tail = tailOf(`${out}\n`, '', 20)
    expect(tail.split('\n')).toHaveLength(20)
    expect(tail.startsWith('line 6')).toBe(true)
    expect(tail.endsWith('line 25')).toBe(true)
    expect(tailOf('out\r\n', 'err\n', 20)).toBe('out\nerr')
    expect(tailOf('', '', 20)).toBe('')
    expect(tailOf('x'.repeat(2000), '', 20).length).toBeLessThan(600)
  })
})

// ---- the feature mounted with the engine beneath it ----

const ROOT = 'C:\\git\\demo'
const START = { cwd: ROOT, surface: 'desktop', isInteractive: true } as const
const TS = { '**/*.ts': ['npx', 'tsc', '--noEmit', '{file}'] }

type Ran = { argv: readonly string[]; cwd: string | undefined; timeoutMs: number | undefined }
type World = {
  runs: Ran[]
  toasts: string[]
  /** What the next check returns, or throws. */
  answer: (argv: readonly string[]) => { exitCode: number; stdout?: string; stderr?: string } | Error
  /** What the tool answers: one reply, or one per input. */
  editReply: Record<string, unknown> | ((input: Record<string, unknown>) => Record<string, unknown>)
  /** The engine clock; a check that rejects after this moves past its limit timed out. */
  now: number
  cwdThrows: boolean
}

const world = (on: On, over: Partial<World> = {}): World => {
  const w: World = { runs: [], toasts: [], answer: () => ({ exitCode: 0 }), editReply: { result: { filePath: 'f' } }, now: 1_792_700_000_000, cwdThrows: false, ...over }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: w.now }))
  on('session.cwd', () => {
    if (w.cwdThrows) throw new Error('boom')
    return { value: ROOT }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  mock.store(on)
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    w.runs.push({ argv: e.argv, cwd: e.init?.cwd, timeoutMs: e.init?.timeoutMs })
    const a = w.answer(e.argv)
    if (a instanceof Error) {
      // A rejection: the engine's own message is not ours to know, so a timeout is a run that outlasted its limit.
      if (/timed out/.test(a.message)) w.now += e.init?.timeoutMs ?? 30_000
      throw a
    }
    return { value: { exitCode: a.exitCode, stdout: a.stdout ?? '', stderr: a.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } } as never
  })
  on('tool.call', (_, e) => (typeof w.editReply === 'function' ? w.editReply(e as unknown as Record<string, unknown>) : w.editReply) as never)
  return w
}

const edit = (file: string, extra: Record<string, unknown> = {}) => ({ tool: 'Edit', file_path: file, old_string: 'a', new_string: 'b', ...extra }) as const
const FILE = `${ROOT}\\src\\a.ts`
const ERRORS = Array.from({ length: 25 }, (_, i) => `src/a.ts(${i + 1},1): error TS2322: nope ${i + 1}`).join('\n')

test('inert until edit is set: an Edit runs nothing', solo('checks'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const ran = await $.tool.call(edit(FILE))
  expect(w.runs).toEqual([])
  expect(ran.context).toBeUndefined()
})

test('a failing check adds its last 20 lines to the Edit result; argv only, in the session folder, with the timeout', solo('checks', { edit: JSON.stringify(TS) }), async ($, on) => {
  const w = world(on, { answer: () => ({ exitCode: 2, stdout: ERRORS }) })
  await $.session.start(START)
  const ran = await $.tool.call(edit(FILE))
  expect(w.runs).toEqual([{ argv: ['npx', 'tsc', '--noEmit', FILE], cwd: ROOT, timeoutMs: 20_000 }])
  expect(ran.result).toEqual({ filePath: 'f' })
  const text = ran.context?.join('\n') ?? ''
  expect(text).toContain('checks:')
  expect(text).toContain('exited 2')
  expect(text).toContain('nope 25')
  expect(text).toContain('nope 6')
  expect(text).not.toContain('nope 5\n')
})

test('a passing check adds nothing', solo('checks', { edit: JSON.stringify(TS) }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const ran = await $.tool.call(edit(FILE))
  expect(w.runs).toHaveLength(1)
  expect(ran.context).toBeUndefined()
})

test('a Write runs the check too; a file no glob matches runs nothing', solo('checks', { edit: JSON.stringify(TS) }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.tool.call({ tool: 'Write', file_path: FILE, content: 'x' })
  await $.tool.call(edit(`${ROOT}\\README.md`))
  expect(w.runs.map(r => r.argv.at(-1))).toEqual([FILE])
})

test('every matching entry runs, in the order set', solo('checks', { edit: JSON.stringify({ '*.ts': ['tsc', '{file}'], 'src/**': ['lint', '{file}'] }) }), async ($, on) => {
  const w = world(on, { answer: argv => ({ exitCode: argv[0] === 'lint' ? 1 : 0, stdout: 'lint says no' }) })
  await $.session.start(START)
  const ran = await $.tool.call(edit(FILE))
  expect(w.runs.map(r => r.argv[0])).toEqual(['tsc', 'lint'])
  expect(ran.context?.join('\n')).toContain('lint says no')
})

test('a failed or refused Edit, and a subagent edit, run nothing', solo('checks', { edit: JSON.stringify(TS) }), async ($, on) => {
  const w = world(on, { editReply: { result: 'String to replace not found', text: 'String to replace not found', isError: true } })
  await $.session.start(START)
  await $.tool.call(edit(FILE))
  w.editReply = { deny: 'no' }
  await $.tool.call(edit(FILE))
  w.editReply = { result: { filePath: 'f' } }
  await $.tool.call(edit(FILE, { agentId: 'agent-1' }))
  expect(w.runs).toEqual([])
})

test('a file outside the session folder runs nothing, even when a glob matches it', solo('checks', { edit: JSON.stringify({ '**': ['cat', '{file}'] }) }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.tool.call(edit('C:\\Windows\\x.ts'))
  await $.tool.call(edit(`${ROOT}\\..\\other\\x.ts`))
  await $.tool.call(edit('C:\\git\\demo2\\x.ts'))
  expect(w.runs).toEqual([])
})

test('a timeout adds one short line, once per command per session; the edit stands', solo('checks', { edit: JSON.stringify(TS), editTimeoutSeconds: 5 }), async ($, on) => {
  const w = world(on, { answer: () => new Error('process timed out after 5000 ms') })
  await $.session.start(START)
  const first = await $.tool.call(edit(FILE))
  expect(w.runs[0]?.timeoutMs).toBe(5_000)
  expect(first.result).toEqual({ filePath: 'f' })
  expect(first.context).toHaveLength(1)
  expect(first.context?.[0]).toContain('timed out after 5 s')
  expect(first.context?.[0]).toContain('checksEditTimeoutSeconds')
  const second = await $.tool.call(edit(FILE))
  expect(w.runs).toHaveLength(2)
  expect(second.context).toBeUndefined()
  // A new session tells it again.
  await $.session.start(START)
  expect((await $.tool.call(edit(FILE))).context).toHaveLength(1)
})

test('a command that cannot start adds one short line, once', solo('checks', { edit: JSON.stringify({ '**/*.ts': ['nosuchtool', '{file}'] }) }), async ($, on) => {
  const w = world(on, { answer: () => new Error('spawn nosuchtool ENOENT') })
  await $.session.start(START)
  const first = await $.tool.call(edit(FILE))
  expect(first.context?.[0]).toContain('could not start')
  expect(first.context?.[0]).toContain('nosuchtool')
  expect((await $.tool.call(edit(FILE))).context).toBeUndefined()
  expect(w.runs).toHaveLength(2)
})

test('a broken edit setting is toasted once at session start and runs nothing', solo('checks', { edit: '{"*.ts": "tsc {file}"}' }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.tool.call(edit(FILE))
  expect(w.runs).toEqual([])
  expect(w.toasts.filter(t => t.includes('checksEdit'))).toHaveLength(1)
})

test('whatever goes wrong inside, the edit result reaches the model unchanged', solo('checks', { edit: JSON.stringify(TS) }), async ($, on) => {
  const w = world(on, { cwdThrows: true })
  // No session.start: the folder comes from session.cwd, which throws.
  expect((await $.tool.call(edit(FILE))).result).toEqual({ filePath: 'f' })
  w.cwdThrows = false
  w.answer = () => {
    throw new Error('worse')
  }
  const ran = await $.tool.call(edit(FILE))
  expect(ran.result).toEqual({ filePath: 'f' })
  expect(w.runs).toHaveLength(1)
})

test('an Edit papercut rescues is checked once, on the retry that landed', also(solo('checks', { edit: JSON.stringify(TS) }), 'papercut'), async ($, on) => {
  const w = world(on, { answer: () => ({ exitCode: 1, stdout: 'still wrong' }) })
  on('fs.read', () => ({ value: 'one\r\ntwo\r\n' }))
  on('env.get', () => ({ value: undefined }))
  on('tool.list', () => ({ value: [] }))
  const NOT_FOUND = { result: 'String to replace not found in file.', text: 'String to replace not found in file.', isError: true }
  w.editReply = (input: Record<string, unknown>) => (input.old_string === 'one\ntwo' ? NOT_FOUND : { result: { filePath: FILE } })
  await $.session.start(START)
  const ran = await $.tool.call({ tool: 'Edit', file_path: FILE, old_string: 'one\ntwo', new_string: 'uno\ndos' })
  expect(ran.isError).toBeUndefined()
  expect(w.runs).toHaveLength(1)
  const text = ran.context?.join('\n') ?? ''
  expect(text).toContain('still wrong')
  expect(text).toContain('papercut:')
})

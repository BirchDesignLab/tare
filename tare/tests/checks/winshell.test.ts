import { describe, expect, test } from 'claude-code/testing'

import { cmdArg, launchArgv, needsCmd } from '../../hooks/features/checks/winshell'
import { solo } from '../solo'

describe('which heads need cmd on Windows', () => {
  test('a known .cmd tool by bare name, or any head that names a .cmd or .bat, in any case', () => {
    for (const h of ['npx', 'npm', 'pnpm', 'yarn', 'tsc', 'eslint', 'prettier', 'NPX', 'npx.cmd', 'eslint.CMD', 'build.bat', '.\\node_modules\\.bin\\eslint.cmd', 'C:\\x\\run.bat', './tools/a.cmd']) {
      expect(needsCmd(h)).toBe(true)
    }
  })

  test('an .exe, a path to one, and names the list does not hold are started as they are', () => {
    for (const h of ['node', 'git', 'python', 'tsc.exe', 'C:\\Program Files\\nodejs\\node.exe', 'C:\\bin\\npx', './node_modules/.bin/eslint', 'dotnet']) {
      expect(needsCmd(h)).toBe(false)
    }
  })
})

describe('one argument for cmd', () => {
  test('plain words and spaced paths pass through (the process API quotes a spaced one)', () => {
    expect(cmdArg('--version')).toBe('--version')
    expect(cmdArg('C:\\git\\x\\src\\a.ts')).toBe('C:\\git\\x\\src\\a.ts')
    expect(cmdArg('C:\\my dir\\a.ts')).toBe('C:\\my dir\\a.ts')
    expect(cmdArg('C:\\my dir\\a&b(1)^.ts')).toBe('C:\\my dir\\a&b(1)^.ts')
    expect(cmdArg('')).toBe('')
  })

  test('without a space, & ^ ( ) | < > % ! are caret-escaped three times, so cmd and the script own %* both read them as text', () => {
    expect(cmdArg('a&b.ts')).toBe('a^^^&b.ts')
    expect(cmdArg('a^b(1).ts')).toBe('a^^^^b^^^(1^^^).ts')
    expect(cmdArg('a|b<c>d.ts')).toBe('a^^^|b^^^<c^^^>d.ts')
    expect(cmdArg('100%.ts')).toBe('100^^^%.ts')
    expect(cmdArg('%PATH%')).toBe('^^^%PATH^^^%')
    expect(cmdArg('hi!.ts')).toBe('hi^^^!.ts')
  })

  test('a double quote, a line break or a NUL is refused; so is a spaced argument with % or !', () => {
    expect(cmdArg('a"b')).toBeUndefined()
    expect(cmdArg('a b"')).toBeUndefined()
    expect(cmdArg('a\nb')).toBeUndefined()
    expect(cmdArg('a\rb')).toBeUndefined()
    expect(cmdArg('a\0b')).toBeUndefined()
    expect(cmdArg('my dir\\100%.ts')).toBeUndefined()
    expect(cmdArg('my dir\\hi!.ts')).toBeUndefined()
  })
})

describe('the argv the runner starts', () => {
  test('not Windows: untouched, whatever the head', () => {
    const argv = ['npx', 'tsc', '--noEmit', 'a b.ts']
    expect(launchArgv(argv, false)).toEqual({ argv })
  })

  test('Windows, a head that is not a script: untouched', () => {
    const argv = ['node', 'a b.js', 'x"y']
    expect(launchArgv(argv, true)).toEqual({ argv })
  })

  test('Windows, a script head: cmd /d /c, the head, then each argument made safe', () => {
    expect(launchArgv(['npx', 'tsc', '--noEmit', 'C:\\my dir\\a&b.ts'], true)).toEqual({ argv: ['cmd', '/d', '/c', 'npx', 'tsc', '--noEmit', 'C:\\my dir\\a&b.ts'] })
    expect(launchArgv(['npm.cmd', 'test', 'a&b.ts'], true)).toEqual({ argv: ['cmd', '/d', '/c', 'npm.cmd', 'test', 'a^^^&b.ts'] })
  })

  test('Windows, a refused argument or a head with a space: a reason, no argv', () => {
    const r = launchArgv(['npx', 'eslint', 'a"b.ts'], true)
    expect('refused' in r && r.refused).toContain('double quote')
    const h = launchArgv(['C:\\my tools\\run.bat', 'a'], true)
    expect('refused' in h && h.refused).toContain('program path')
  })
})

const START = { cwd: 'C:\\git\\x' } as never
const rules = JSON.stringify({ '**/*.ts': ['npx', 'eslint', '{file}'] })

const mount = (on: import('claude-code').On, os: string | undefined, runs: string[][]) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: 1_792_700_000_000 }))
  on('session.cwd', () => ({ value: 'C:\\git\\x' }))
  on('env.get', (_, e) => ({ value: e.name === 'OS' ? os : undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } as never
  })
  on('tool.call', () => ({ result: { filePath: 'f' } }) as never)
}

test('on Windows the edit check starts npx through cmd', solo('checks', { edit: rules }), async ($, on) => {
  const runs: string[][] = []
  mount(on, 'Windows_NT', runs)
  await $.session.start(START)
  await $.tool.call({ tool: 'Edit', file_path: 'C:\\git\\x\\my dir\\a&b.ts', old_string: 'a', new_string: 'b' } as never)
  expect(runs).toEqual([['cmd', '/d', '/c', 'npx', 'eslint', 'C:\\git\\x\\my dir\\a&b.ts']])
})

test('elsewhere the same rule runs as written', solo('checks', { edit: rules }), async ($, on) => {
  const runs: string[][] = []
  mount(on, undefined, runs)
  await $.session.start(START)
  await $.tool.call({ tool: 'Edit', file_path: 'C:\\git\\x\\a.ts', old_string: 'a', new_string: 'b' } as never)
  expect(runs).toEqual([['npx', 'eslint', 'C:\\git\\x\\a.ts']])
})

test('on Windows a file name with a quote is not run; the note says why', solo('checks', { edit: rules }), async ($, on) => {
  const runs: string[][] = []
  mount(on, 'Windows_NT', runs)
  await $.session.start(START)
  const ran = await $.tool.call({ tool: 'Edit', file_path: 'C:\\git\\x\\a"b.ts', old_string: 'a', new_string: 'b' } as never)
  expect(runs).toEqual([])
  expect(ran.context?.join('\n')).toContain('could not start')
  expect(ran.context?.join('\n')).toContain('double quote')
})

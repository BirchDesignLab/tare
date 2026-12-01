import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { solo } from '../solo'

// What core hands back for a passing Bash call on 2.1.311, as a live session recorded it (ref, text, isReadOnly
// beside the tool's record).
const lines = (n: number, tag = 'line'): string => Array.from({ length: n }, (_, i) => `${tag} ${i + 1}`).join('\n')
const DIR = 'C:/Users/dev/.claude/tare/condense/sess-1'

type Core = (e: { tool: string; command?: string }) => unknown
const passing = (stdout: string, stderr = '', more: Record<string, unknown> = {}): Core => () => ({
  ref: 1,
  result: { stdout, stderr, interrupted: false, isImage: false, noOutputExpected: false, ...more },
  text: `${stdout}\n${stderr}`,
  isReadOnly: true,
})

type World = { files: Map<string, string>; calls: number }

const world = (on: On, core: Core, o: { failWrite?: boolean; seed?: string[] } = {}): World => {
  const w: World = { files: new Map(), calls: 0 }
  for (const name of o.seed ?? []) w.files.set(`${DIR}/${name}`, 'old')
  mock.store(on, { welcomed: ['condense'] })
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.id', () => ({ value: 'sess-1' }))
  const key = (path: string) => path.replace(/\\/g, '/')
  on('fs.write', (_, e) => {
    if (o.failWrite === true) return { deny: 'EACCES' }
    w.files.set(key(e.path), e.text)
    return { value: undefined }
  })
  on('fs.list', (_, e) => {
    const dir = `${key(e.path)}/`
    const names = [...w.files.keys()].filter(p => p.startsWith(dir) && !p.slice(dir.length).includes('/'))
    return { value: names.map(p => ({ name: p.slice(dir.length), kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })) }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', (_, e) => {
    w.calls++
    return core(e as never) as never
  })
  return w
}

const ON = solo('condense', { mode: 'on' })

test('schema: the answer is next\'s record with only stdout shortened, every other field kept as it was', ON, async ($, on) => {
  world(on, passing(lines(100), 'Shell cwd was reset to C:\\repo'))
  const ran = await $.tool.call({ tool: 'Bash', command: 'npm test' })
  const r = ran.result as Record<string, unknown>
  const before = { stdout: lines(100), stderr: 'Shell cwd was reset to C:\\repo', interrupted: false, isImage: false, noOutputExpected: false }
  // Same keys, same types: the shape core validates against the Bash output schema.
  expect(Object.keys(r).sort()).toEqual(Object.keys(before).sort())
  for (const [k, v] of Object.entries(before)) expect(typeof r[k]).toBe(typeof v)
  expect(r.stderr).toBe(before.stderr)
  expect(r.interrupted).toBe(false)
  expect(r.isImage).toBe(false)
  expect(r.noOutputExpected).toBe(false)
  const out = (r.stdout as string).split('\n')
  expect(out.slice(0, 5)).toEqual(['line 1', 'line 2', 'line 3', 'line 4', 'line 5'])
  expect(out.slice(-20)).toEqual(lines(100).split('\n').slice(-20))
  expect(out).toHaveLength(26)
  expect(out[5]).toContain(`${DIR}/1.txt`)
  // core's own markers name the record it made; a hook's own answer carries none (isReadOnly is kept for radar).
  expect(ran.ref).toBeUndefined()
  expect(ran.text).toBeUndefined()
  expect(ran.isReadOnly).toBe(true)
  expect(ran.context?.length).toBe(1)
})

test('the full output is written under the config folder, numbered per session', ON, async ($, on) => {
  const w = world(on, passing(lines(80), lines(3, 'err')), { seed: ['1.txt', '2.txt', 'notes.md'] })
  const ran = await $.tool.call({ tool: 'Bash', command: 'npm run build' })
  const full = w.files.get(`${DIR}/3.txt`) ?? ''
  expect(full).toContain('npm run build')
  expect(full).toContain(lines(80))
  expect(full).toContain(lines(3, 'err'))
  const line = ran.context?.[0] ?? ''
  expect(line).toContain(`${DIR}/3.txt`)
  expect(line).toContain('83 lines')
  expect(line).toContain('# condense-off')
  await $.tool.call({ tool: 'Bash', command: 'npm run build' })
  expect(w.files.has(`${DIR}/4.txt`)).toBe(true)
})

test('a long stderr (jest, cargo) is cut the same way; a short stream is left whole', ON, async ($, on) => {
  world(on, passing('ok', lines(90, 'jest')))
  const r = (await $.tool.call({ tool: 'Bash', command: 'npx jest' })).result as { stdout: string; stderr: string }
  expect(r.stdout).toBe('ok')
  expect(r.stderr.split('\n')).toHaveLength(26)
  expect(r.stderr.split('\n')[0]).toBe('jest 1')
  expect(r.stderr.split('\n')[25]).toBe('jest 90')
})

test('PowerShell runs are condensed too', ON, async ($, on) => {
  world(on, passing(lines(70)))
  const ran = await $.tool.call({ tool: 'PowerShell', command: 'cd C:\\repo; dotnet test' })
  expect((ran.result as { stdout: string }).stdout.split('\n')).toHaveLength(26)
})

test('a failing run is never touched', ON, async ($, on) => {
  const failed = { ref: 1, isError: true, result: `Error: Exit code 1\n${lines(100)}`, text: `Exit code 1\n${lines(100)}` }
  const w = world(on, () => failed)
  const ran = await $.tool.call({ tool: 'Bash', command: 'npm test' })
  expect(ran).toEqual(failed)
  expect(w.files.size).toBe(0)
})

test('exit 0 with failure or warning lines, or a special exit, is left whole', ON, async ($, on) => {
  const cases: [string, Core][] = [
    ['jest FAIL', passing(`${lines(80)}\nFAIL src/a.test.ts`)],
    ['pytest', passing(`${lines(80)}\n===== 1 failed, 79 passed =====`)],
    ['cargo warning', passing('', `warning: unused variable: \`x\`\n${lines(80)}`)],
    ['eslint', passing(`${lines(80)}\n\u2716 3 problems (0 errors, 3 warnings)`)],
    ['interpreted exit', passing(lines(80), '', { returnCodeInterpretation: 'No matches found' })],
    ['interrupted', passing(lines(80), '', { interrupted: true })],
    ['background', passing(lines(80), '', { backgroundTaskId: 'b1' })],
    ['persisted by core', passing(lines(80), '', { persistedOutputPath: 'C:/x.txt', persistedOutputSize: 99999 })],
  ]
  let core: Core = cases[0]?.[1] as Core
  const w = world(on, e => core(e))
  for (const [name, c] of cases) {
    core = c
    const ran = await $.tool.call({ tool: 'Bash', command: 'npm test' })
    expect({ name, context: ran.context }).toEqual({ name, context: undefined })
    expect(ran.ref).toBe(1)
  }
  expect(w.files.size).toBe(0)
})

test('# condense-off, unrecognised commands and short runs pass untouched', ON, async ($, on) => {
  const w = world(on, passing(lines(200)))
  for (const command of ['npm test # condense-off', 'git log', 'ls -R', 'cat big.log', 'npm test | tail -5', 'npm test || true']) {
    const ran = await $.tool.call({ tool: 'Bash', command })
    expect({ command, ref: ran.ref }).toEqual({ command, ref: 1 })
  }
  expect(w.files.size).toBe(0)
})

test('minLines: a run at or under it is left whole', solo('condense', { mode: 'on', minLines: 150 }), async ($, on) => {
  const w = world(on, passing(lines(150)))
  expect((await $.tool.call({ tool: 'Bash', command: 'pytest' })).ref).toBe(1)
  expect(w.files.size).toBe(0)
})

test('off by default: nothing is condensed and nothing is written', solo('condense'), async ($, on) => {
  const w = world(on, passing(lines(500)))
  expect((await $.tool.call({ tool: 'Bash', command: 'npm test' })).ref).toBe(1)
  expect(w.files.size).toBe(0)
})

test('fails open: when the full output cannot be written, the model gets the untouched result', ON, async ($, on) => {
  const w = world(on, passing(lines(100)), { failWrite: true })
  const ran = await $.tool.call({ tool: 'Bash', command: 'npm test' })
  expect(ran.ref).toBe(1)
  expect((ran.result as { stdout: string }).stdout).toBe(lines(100))
  expect(w.calls).toBe(1)
})

test('context from hooks beneath is kept ahead of condense\'s line', ON, async ($, on) => {
  world(on, () => ({ ...(passing(lines(100))({ tool: 'Bash' }) as object), context: ['beneath'] }))
  const ran = await $.tool.call({ tool: 'Bash', command: 'cargo test' })
  expect(ran.context?.[0]).toBe('beneath')
  expect(ran.context?.[1]).toContain('condense')
})

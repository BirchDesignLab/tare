// papercut's feedback signals: an edit rescue, a shell guard refusal and a loop-breaker trip, each one record.

import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { also, solo } from '../solo'
import { START, world as feedbackWorld } from './world'
import type { World } from './world'

const BOTH = also(solo('papercut'), 'feedback')
const BOTH_STOP = { ...also(solo('papercut', { loopBreaker: 'stop' }), 'feedback') }
const FILE = 'C:/git/tare/a.txt'
const NOT_FOUND = { result: 'String to replace not found in file.', text: 'String to replace not found in file.', isError: true }
const READ_ERR = { tool: 'Read', file_path: 'C:/nope.txt' } as const

/** The feedback world plus what papercut asks of the engine: git, tools, the file, an Edit that misses once. */
const world = (on: On, session: string, gitInside = true): World => {
  const w = feedbackWorld(on, session)
  w.gitInside = gitInside
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.abort', () => ({ value: undefined }))
  on('tool.list', () => ({ value: [{ name: 'Bash', description: 'Executes a bash command.', mcp: false }] }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Edit') return (e.old_string === 'one\ntwo' ? NOT_FOUND : { result: { filePath: FILE } }) as never
    if (e.tool === 'Read') return { result: 'File does not exist.', text: 'File does not exist.', isError: true } as never
    return { result: {} } as never
  })
  w.files.set(FILE, 'one\r\ntwo\r\n')
  return w
}

const papercut = (w: World): Record<string, unknown>[] =>
  [...w.files.entries()]
    .filter(([path]) => path.includes('feedback') && path.includes('tare-papercut'))
    .flatMap(([, text]) => text.split('\n').filter(l => l !== ''))
    .map(l => JSON.parse(l) as Record<string, unknown>)

test('an edit rescue writes papercut:edit-rescue with what was relaxed', BOTH, async ($, on) => {
  const w = world(on, 'sess-p1')
  await $.session.start(START)
  await $.tool.call({ tool: 'Edit', file_path: FILE, old_string: 'one\ntwo', new_string: 'uno\ndos' })
  const got = papercut(w)
  expect(got).toHaveLength(1)
  expect(got[0]).toMatchObject({ signature: 'papercut:edit-rescue', source: 'tare/papercut', tool: 'tare', vendor: 'claude', detail: { relaxed: 'line-endings' } })
})

test('a refused shell call writes the rule it broke, and never the command', BOTH, async ($, on) => {
  const w = world(on, 'sess-p2')
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: "python -c 'print(1)" })
  const got = papercut(w)
  expect(got.map(r => r.signature)).toEqual(['papercut:bash-quotes'])
  expect(JSON.stringify(got)).not.toContain('print')
})

test('git outside a repository writes papercut:git-repo', BOTH, async ($, on) => {
  const w = world(on, 'sess-p3', false)
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(papercut(w).map(r => r.signature)).toEqual(['papercut:git-repo'])
})

test('the loop breaker writes papercut:loop-breaker on the trip, with the repeat count and whether it stopped the turn', BOTH_STOP, async ($, on) => {
  const w = world(on, 'sess-p4')
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  for (let i = 0; i < 3; i++) await $.tool.call(READ_ERR)
  const got = papercut(w)
  expect(got).toHaveLength(1)
  expect(got[0]).toMatchObject({ signature: 'papercut:loop-breaker', detail: { repeats: 3, stopped: true } })
})

test('a call that is fine writes nothing; with feedback off nothing is written either', solo('papercut'), async ($, on) => {
  const w = world(on, 'sess-p5')
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: "python -c 'print(1)" })
  await $.tool.call({ tool: 'Edit', file_path: FILE, old_string: 'one\ntwo', new_string: 'uno\ndos' })
  expect([...w.files.keys()].filter(p => p.includes('feedback'))).toEqual([])
})

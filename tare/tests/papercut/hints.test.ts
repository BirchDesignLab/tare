import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { TestOptions } from 'claude-code/testing'

import { configOf, hintText, isGitStatus, isSleep, Limiter, monthOf, Observer, readsOnly, segments, slicedFile } from '../../hooks/features/papercut/patterns'
import { also, solo } from '../solo'

describe('ledger month', () => {
  test("is the engine's local month, whatever time zone the module has", () => {
    const utc = Date.parse('2026-11-01T02:00:00Z')
    expect(monthOf(utc, 0)).toBe('2026-11')
    // UTC-5 (offset 300): still October 31 locally.
    expect(monthOf(utc, 300)).toBe('2026-10')
    // UTC+9 (offset -540) on the last evening of October UTC: already November.
    expect(monthOf(Date.parse('2026-10-31T20:00:00Z'), -540)).toBe('2026-11')
  })
})

const cfg = configOf({})

describe('what a call looks like', () => {
  test('waits: sleep and Start-Sleep, alone or in a loop; not the word in a path', () => {
    expect(isSleep('sleep 60')).toBe(true)
    expect(isSleep('until grep -q done log; do sleep 5; done')).toBe(true)
    expect(isSleep('for i in 1 2 3; do gh run view 1 && sleep 20; done')).toBe(true)
    expect(isSleep('Start-Sleep -Seconds 10')).toBe(true)
    expect(isSleep('Start-Sleep 4; Get-Process')).toBe(true)
    expect(isSleep('cat docs/sleep-notes.md')).toBe(false)
    expect(isSleep('git log --oneline')).toBe(false)
  })

  test('slices: sed -n with a script and a file; cat file | sed -n counts for the file', () => {
    expect(slicedFile("sed -n '10,40p' src/a.ts")).toBe('src/a.ts')
    expect(slicedFile('sed -n 10,40p src\\A.ts')).toBe('src/a.ts')
    expect(slicedFile("sed -n -e '5p' ./x.md")).toBe('x.md')
    expect(slicedFile("sed -ne '5,9p' x.md")).toBe('x.md')
    expect(slicedFile("cat src/a.ts | sed -n '3,9p'")).toBe('src/a.ts')
    expect(slicedFile("sed -n '1,5p;20,30p' a.ts && echo ok")).toBe('a.ts')
    // not slices
    expect(slicedFile("grep -n foo a.ts | sed -n '1,5p'")).toBeUndefined()
    expect(slicedFile("sed -i 's/a/b/' a.ts")).toBeUndefined()
    expect(slicedFile("sed 's/a/b/p' a.ts")).toBeUndefined()
    expect(slicedFile('sed -n /dev/null')).toBeUndefined()
  })

  test('git status, with options in front; not git statusline or a quoted mention', () => {
    expect(isGitStatus('git status')).toBe(true)
    expect(isGitStatus('git -C repo status -sb')).toBe(true)
    expect(isGitStatus('cd x && git --no-pager status')).toBe(true)
    expect(isGitStatus('git log --oneline')).toBe(false)
    expect(isGitStatus('git statusx')).toBe(false)
  })

  test('segments split outside quotes and keep 2>&1 whole', () => {
    expect(segments("echo 'a; b' && ls 2>&1 | head -3")).toEqual(["echo 'a; b'", 'ls 2>&1', 'head -3'])
  })

  test('read-only commands leave git status clean; anything unknown or redirected does not', () => {
    expect(readsOnly('git status -sb')).toBe(true)
    expect(readsOnly('git log --oneline -5 | head')).toBe(true)
    expect(readsOnly("sed -n '1,5p' a.ts")).toBe(true)
    expect(readsOnly('grep -rn foo src 2>&1')).toBe(true)
    expect(readsOnly('gh pr view 4 --json state')).toBe(true)
    expect(readsOnly('git add -A')).toBe(false)
    expect(readsOnly('git fetch')).toBe(false)
    expect(readsOnly('npm run build')).toBe(false)
    expect(readsOnly('echo hi > out.txt')).toBe(false)
    expect(readsOnly('sed -i s/a/b/ a.ts')).toBe(false)
    expect(readsOnly('find . -name x -delete')).toBe(false)
  })
})

const bash = (command: string) => ({ tool: 'Bash', command })

describe('observer', () => {
  test('the third wait in a turn is a hit, the second is not; a new turn starts over', () => {
    const o = new Observer(cfg)
    const hits = (t: number) => o.start('main', bash('sleep 5'), t).hits
    expect(hits(0)).toEqual([])
    expect(hits(10_000)).toEqual([])
    expect(hits(20_000)).toEqual([{ kind: 'sleep', n: 3, detail: '' }])
    expect(hits(30_000)).toEqual([{ kind: 'sleep', n: 4, detail: '' }])
    o.newTurn('main')
    expect(hits(40_000)).toEqual([])
  })

  test('the fourth slice of one file is a hit; other files and a Read of the file do not count', () => {
    const o = new Observer(cfg)
    const slice = (f: string, t: number) => o.start('main', bash(`sed -n '1,9p' ${f}`), t).hits
    expect(slice('a.ts', 0)).toEqual([])
    expect(slice('b.ts', 1_000)).toEqual([])
    expect(slice('a.ts', 2_000)).toEqual([])
    expect(slice('a.ts', 3_000)).toEqual([])
    expect(slice('a.ts', 4_000)).toEqual([{ kind: 'slice', n: 4, detail: 'a.ts' }])
    o.start('main', { tool: 'Read', file: 'A.ts' }, 5_000)
    expect(slice('a.ts', 6_000)).toEqual([])
  })

  test('lone edits: the third one in a row, each in a response of its own', () => {
    const o = new Observer(cfg)
    const edit = (t: number) => {
      const r = o.start('main', { tool: 'Edit', file: 'a.ts' }, t)
      o.end('main', t + 50)
      return r.hits
    }
    expect(edit(0)).toEqual([])
    expect(edit(5_000)).toEqual([])
    expect(edit(10_000)).toEqual([{ kind: 'edit', n: 3, detail: 'a.ts' }])
    expect(edit(15_000)).toEqual([{ kind: 'edit', n: 4, detail: 'a.ts' }])
  })

  test('edits in one response (parallel, or run one after another within ms) are no streak', () => {
    const o = new Observer(cfg)
    for (let round = 0; round < 4; round++) {
      const t = round * 10_000
      // two edits starting together
      expect(o.start('main', { tool: 'Edit', file: 'a.ts' }, t).hits).toEqual([])
      expect(o.start('main', { tool: 'Edit', file: 'b.ts' }, t + 2).hits).toEqual([])
      o.end('main', t + 60)
      o.end('main', t + 70)
      // a second batch started right after the first ended still counts as the same response
      expect(o.start('main', { tool: 'Edit', file: 'c.ts' }, t + 90).hits).toEqual([])
      o.end('main', t + 150)
    }
  })

  test('a Read between edits breaks the streak', () => {
    const o = new Observer(cfg)
    let t = 0
    const step = (look: { tool: string; file?: string }) => {
      t += 5_000
      const r = o.start('main', look, t)
      o.end('main', t + 50)
      return r.hits
    }
    for (let i = 0; i < 5; i++) {
      expect(step({ tool: 'Edit', file: 'a.ts' })).toEqual([])
      expect(step({ tool: 'Read', file: 'b.ts' })).toEqual([])
    }
  })

  test('a subagent counts on its own', () => {
    const o = new Observer(cfg)
    o.start('main', bash('sleep 1'), 0)
    o.start('main', bash('sleep 1'), 1_000)
    expect(o.start('agent-1', bash('sleep 1'), 2_000).hits).toEqual([])
    expect(o.start('main', bash('sleep 1'), 3_000).hits).toHaveLength(1)
  })

  test('a git status soon after the last, with only reads between, is a hit', () => {
    const o = new Observer(cfg)
    expect(o.start('main', bash('git status'), 0).hits).toEqual([])
    expect(o.start('main', bash("sed -n '1,5p' a.ts"), 5_000).hits).toEqual([])
    expect(o.start('main', bash('git status -sb'), 12_000).hits).toEqual([{ kind: 'status', n: 12, detail: '' }])
  })

  test('a write in between, or a long gap, clears the status hint', () => {
    const o = new Observer(cfg)
    o.start('main', bash('git status'), 0)
    o.start('main', { tool: 'Edit', file: 'a.ts' }, 2_000)
    expect(o.start('main', bash('git status'), 4_000).hits).toEqual([])
    o.start('main', bash('npm test'), 6_000)
    expect(o.start('main', bash('git status'), 8_000).hits).toEqual([])
    expect(o.start('main', bash('git status'), 60_000).hits).toEqual([])
  })

  test('a setting of 0 turns its hint off', () => {
    const o = new Observer(configOf({ sleepAt: 0, sliceAt: 0, editAt: 0, statusSeconds: 0 }))
    for (let i = 0; i < 6; i++) {
      expect(o.start('main', bash('sleep 5'), i * 1000).hits).toEqual([])
      expect(o.start('main', bash("sed -n '1,2p' a.ts"), i * 1000).hits).toEqual([])
    }
    o.start('main', bash('git status'), 0)
    expect(o.start('main', bash('git status'), 1000).hits).toEqual([])
  })
})

describe('limiter and text', () => {
  test('a kind waits out its cooldown; the session cap stops all kinds', () => {
    const l = new Limiter(configOf({ cooldownMinutes: 10, maxHints: 3 }))
    expect(l.allow('sleep', 0)).toBe(true)
    l.record('sleep', 0)
    expect(l.allow('sleep', 9 * 60_000)).toBe(false)
    expect(l.allow('slice', 9 * 60_000)).toBe(true)
    expect(l.allow('sleep', 10 * 60_000)).toBe(true)
    l.record('slice', 1)
    l.record('sleep', 10 * 60_000)
    expect(l.allow('edit', 20 * 60_000)).toBe(false)
  })

  test('the sleep hint points at radar only when radar is loaded; every hint is one short line', () => {
    const hit = { kind: 'sleep', n: 3, detail: '' } as const
    expect(hintText(hit, true)).toContain('radar')
    expect(hintText(hit, false)).not.toContain('radar')
    for (const kind of ['sleep', 'slice', 'edit', 'status'] as const) {
      for (const radar of [true, false]) {
        const t = hintText({ kind, n: 4, detail: 'a.ts' }, radar)
        expect(t).toStartWith('papercut: ')
        expect(t.includes('\n')).toBe(false)
        expect(t.length).toBeLessThan(230)
      }
    }
  })
})

type World = { ids: string[]; written: { path: string; text: string }[]; toasts: string[] }

const START = { cwd: 'C:/repo', surface: null, isInteractive: false } as const

const world = (on: On, clock = mock.clock(on, { now: Date.parse('2026-10-23T10:00:00Z') })): World => {
  void clock
  const w: World = { ids: [], written: [], toasts: [] }
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-1' }))
  // tare's entry registers /tare at session start before its one welcome toast.
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('fs.write', (_, e) => {
    w.written.push({ path: e.path, text: e.text })
    return { value: undefined }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.call', (_, e) => {
    w.ids.push(e.tool_use_id)
    return { result: { stdout: 'engine', stderr: '', interrupted: false } }
  })
  return w
}

const append = (id: string, content: unknown) =>
  ({
    message: { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
    door: 'tool-result',
    origin: { kind: 'tool', tool: 'Bash' },
    uuid: `row-${id}`,
  }) as never

const textOf = (stored: { message: { content: { content?: unknown }[] } }): string => {
  const c = stored.message.content[0]?.content
  return typeof c === 'string' ? c : JSON.stringify(c)
}

test('the third wait gets one line on its own result row; the others stay bare', solo('papercut'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'Bash', command: 'sleep 30' })
  expect(w.ids).toHaveLength(3)
  const rows = []
  for (const id of w.ids) rows.push(await $.session.append(append(id, `waited ${id}`)))
  expect(textOf(rows[0] as never)).toBe(`waited ${w.ids[0]}`)
  expect(textOf(rows[1] as never)).toBe(`waited ${w.ids[1]}`)
  expect(textOf(rows[2] as never)).toContain(`waited ${w.ids[2]}\n\npapercut: wait #3 this turn.`)
  expect(textOf(rows[2] as never)).not.toContain('radar')
})

// coach looked for the radar mod's command; papercut asks ctx.isOn('radar'): radar on beside papercut.
const withRadar = (): TestOptions => also(solo('papercut'), 'radar')

test('with radar loaded the wait hint says so; array content gets the line on its last text block', withRadar(), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'Bash', command: 'sleep 30' })
  const last = w.ids[2] as string
  const row = await $.session.append(append(last, [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }]))
  const blocks = (row.message?.content[0] as unknown as { content: { text: string }[] }).content
  expect(blocks[0]?.text).toBe('one')
  expect(blocks[1]?.text).toBe(
    'two\n\npapercut: wait #3 this turn. radar watches git, the PR and CI and starts a turn when CI finishes or a review lands: end your turn instead of polling.',
  )
})

test('the same hint waits out its cooldown, and the ledger counts what showed, what was hinted and what came again', solo('papercut'), async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-23T10:00:00Z') })
  const w = world(on, clock)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  for (let i = 0; i < 5; i++) {
    await $.tool.call({ tool: 'Bash', command: 'sleep 30' })
    await clock.advance(1_000)
  }
  // Hinted on the third; the fourth and fifth are inside the cooldown.
  const rows = []
  for (const id of w.ids) rows.push(textOf((await $.session.append(append(id, 'ok'))) as never))
  expect(rows.map(r => r.includes('papercut:'))).toEqual([false, false, true, false, false])

  await clock.advance(30_000)
  const file = w.written.at(-1)
  expect(file?.path.split('\\').join('/')).toBe('C:/Users/me/.claude/coach/2026-10/sess-1.json')
  const sheet = JSON.parse(file?.text ?? '{}')
  expect(sheet.seen.sleep).toBe(5)
  expect(sheet.suppressed.sleep).toBe(2)
  expect(sheet.hints).toHaveLength(1)
  expect(sheet.hints[0]).toMatchObject({ kind: 'sleep', n: 3, agent: 'main', again: 2 })
})

// The welcome is tare's one shared welcome now (shared/welcome.ts), still shown once.
test('a result with no matching id passes untouched, and the welcome comes once', solo('papercut'), async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-23T10:00:00Z') })
  const w = world(on, clock)
  await $.session.start(START)
  const row = await $.session.append(append('nobody', 'plain'))
  expect(textOf(row as never)).toBe('plain')
  await clock.advance(60_000)
  expect(w.toasts).toHaveLength(1)
})

test('hints off: the third wait gets no line, and no ledger is written', solo('papercut', { hints: false }), async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-23T10:00:00Z') })
  const w = world(on, clock)
  await $.session.start(START)
  await $.turn.start({ text: 'go', turnId: 't1' })
  for (let i = 0; i < 3; i++) await $.tool.call({ tool: 'Bash', command: 'sleep 30' })
  const last = w.ids[2] as string
  expect(textOf((await $.session.append(append(last, 'ok'))) as never)).toBe('ok')
  await clock.advance(60_000)
  expect(w.written).toEqual([])
})

import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { CHECKS } from '../hooks/catalog'
import { headingText, markOf, reportText } from '../hooks/report'

const T0 = Date.parse('2026-10-23T12:00:00Z')
const START = { cwd: 'C:/repo', surface: 'desktop', isInteractive: true } as const
const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
const PANE = {
  plugin: 'suite',
  component: 'Pane',
  requestId: 'suite-check',
  props: { title: 'Suite check', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

type World = { ran: string[]; toasts: string[]; written: [string, string][]; opened: number }

const world = (on: On, commands: string[] = ['meter', 'lean', 'radar']): World => {
  const w: World = { ran: [], toasts: [], written: [], opened: 0 }
  mock.store(on, {})
  mock.clock(on, { now: T0 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('command.list', () => ({ value: commands.map(name => ({ name, description: '', source: 'plugin' as const })) }))
  on('command.run', (_, e) => {
    w.ran.push(`/${e.command} ${e.args}`.trim())
    return { text: 'ok' }
  })
  on('ui.open', () => {
    w.opened++
    return { value: { isPlaced: true } }
  })
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:/Users/me' : undefined }))
  on('fs.write', (_, e) => {
    w.written.push([e.path, e.text])
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => ({ text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }))
  return w
}

describe('report', () => {
  test('marks and heading count per surface', () => {
    const results = { 'usage-meter/band-cache': { desktop: { verdict: 'wrong' as const, surface: 'desktop', at: T0 } } }
    expect(markOf(results, 'usage-meter/band-cache', 'desktop')).toBe('✗')
    expect(markOf(results, 'usage-meter/band-cache', 'terminal')).toBe('·')
    expect(headingText(results, 'desktop')).toBe(`Suite check · desktop · 1 of ${CHECKS.length} checked · 1 wrong`)
    expect(headingText(results, 'terminal')).toBe(`Suite check · terminal · 0 of ${CHECKS.length} checked`)
  })

  test('the Markdown says ok, WRONG, not checked or not loaded per check', () => {
    const results = {
      'usage-meter/band-cache': { desktop: { verdict: 'wrong' as const, surface: 'desktop', at: T0 } },
      'usage-meter/status': { desktop: { verdict: 'ok' as const, surface: 'desktop', at: T0 } },
    }
    const md = reportText(results, ['usage-meter'], T0)
    expect(md).toStartWith('# Suite check 2026-10-23')
    expect(md).toContain(`## desktop: 1 ok, 1 wrong, ${CHECKS.length - 2} not checked`)
    expect(md).toContain('| usage-meter: Cache band, Keep warm and Let it go | WRONG |')
    expect(md).toContain('| usage-meter: Status entry | ok |')
    expect(md).toContain('| usage-meter: Turn receipt line | not checked |')
    expect(md).toContain('| radar: Native notification (says whether it showed) | not loaded |')
    expect(reportText({}, [], T0)).toContain('Nothing checked yet.')
  })

  test('every check id is unique', () => {
    expect(new Set(CHECKS.map(c => c.id)).size).toBe(CHECKS.length)
  })
})

test('/suite opens the pane; Show runs the mod demo; OK and Wrong record by surface', async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect((await $.command.run({ command: 'suite', args: 'demo', ...CMD })).text).toContain('check pane open')
  expect(w.opened).toBe(1)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Suite check · desktop/ }))?.text).toBe(`Suite check · desktop · 0 of ${CHECKS.length} checked`)

  await ui.press({ key: 'show:usage-meter/band-cache' })
  await ui.press({ key: 'show:usage-meter/waste' })
  expect(w.ran).toEqual(['/meter demo band-cache', '/meter waste'])

  await ui.press({ key: 'ok:usage-meter/band-cache' })
  await ui.press({ key: 'wrong:usage-meter/receipt' })
  expect((await ui.find({ type: 'Text', text: /^Suite check/ }))?.text).toBe(`Suite check · desktop · 2 of ${CHECKS.length} checked · 1 wrong`)
  expect((await ui.find({ type: 'Text', text: /Cache band/ }))?.text).toBe('✓ Cache band, Keep warm and Let it go')
  await ui.unmount()

  // The terminal keeps its own marks.
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await term.find({ type: 'Text', text: /Cache band/ }))?.text).toBe('· Cache band, Keep warm and Let it go')
  await term.unmount()
})

test('a plugin whose command is not listed says how to turn it on and has no Show', async ($, on) => {
  world(on, ['meter'])
  await $.session.start(START)
  await $.command.run({ command: 'suite', args: '', ...CMD })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^radar/ }))?.text).toBe('radar · not loaded: /lean on radar all, then /reload-plugins')
  expect(await ui.find({ type: 'Button', key: 'show:radar/notify' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'show:usage-meter/band-cache' })).toBeDefined()
  await ui.unmount()
})

test('results are written and ride with the next prompt once', async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.command.run({ command: 'suite', args: '', ...CMD })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'wrong:lean-gate/band' })
  await ui.unmount()

  const r = await $.command.run({ command: 'suite', args: 'results', ...CMD })
  expect(r.text).toBe('results written to C:/Users/me/.claude/suite/checks-2026-10-23.md; Claude reads them with your next prompt.')
  expect(w.written[0]?.[1]).toContain('| lean-gate: Session-open band, Manage and Hide | WRONG |')

  const first = await $.prompt.submit({ text: 'go', wait: false, origin: { kind: 'composer' } })
  expect(first.context?.at(-1)).toContain("suite: the user's surface check results")
  const second = await $.prompt.submit({ text: 'again', wait: false, origin: { kind: 'composer' } })
  expect(second.context).toBeUndefined()
})

test('results survive a new session through the store; clear empties them', async ($, on) => {
  world(on)
  await $.session.start(START)
  await $.command.run({ command: 'suite', args: '', ...CMD })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'ok:radar/status' })
  await ui.unmount()

  await $.session.start(START)
  const again = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await again.find({ type: 'Text', text: /PR and CI/ }))?.text).toBe('✓ Status entry with a PR and CI')
  await again.unmount()

  expect((await $.command.run({ command: 'suite', args: 'clear', ...CMD })).text).toBe('results cleared.')
  const cleared = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await cleared.find({ type: 'Text', text: /PR and CI/ }))?.text).toBe('· Status entry with a PR and CI')
  await cleared.unmount()
})

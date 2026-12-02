// /tare check: the surface check, keyed by feature, always available. Its catalog lists each feature's
// demo surfaces from the feature's own DEMO_IDS.

import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { CATALOG } from '../hooks/catalog'
import { CHECK_FEATURES, CHECKS, headingText, markOf, reportText } from '../hooks/check'
import { DEMO_IDS as HANDOFF_DEMOS } from '../hooks/features/handoff/index'
import { DEMO_IDS as METER_DEMOS } from '../hooks/features/usage-meter/demos'
import { CMD, levelOptions, START } from './solo'

const T0 = Date.parse('2026-10-23T12:00:00Z')
const PANE = {
  plugin: 'tare',
  component: 'Pane',
  requestId: 'tare-check',
  props: { title: 'tare check', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {} },
} as const

type World = { toasts: string[]; written: [string, string][]; opened: string[] }

const world = (on: On): World => {
  const w: World = { toasts: [], written: [], opened: [] }
  mock.store(on, {})
  mock.clock(on, { now: T0 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  // What the engine answers when a pane button runs one of tare's own commands with $.command.run: none of tare's
  // command.run hooks sees the call (terminal and desktop, CLI 2.1.334). Here every $.command.run made inside the
  // plugin comes to this answer, so a Show that still used it would toast this line.
  on('command.run', (_, e) => ({ text: `tare registered /${e.command} but no command.run hook answered it` }))
  on('ui.open', (_, e) => {
    w.opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:/Users/me' : undefined }))
  on('fs.list', () => ({ value: [] }))
  on('fs.write', (_, e) => {
    w.written.push([e.path, e.text])
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => ({ text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }))
  return w
}

/** Every feature off but sdd (light: one command), so the pane has one feature on and the rest off. */
const SDD_ONLY = levelOptions('core', { 'usage-meter': 'off', 'lean-gate': 'off', 'tiering-guard': 'off', sdd: 'on' })
const NONE = levelOptions('core', { 'usage-meter': 'off', 'lean-gate': 'off', 'tiering-guard': 'off' })

describe('catalog and report', () => {
  test("keyed by feature, in catalog order; each feature's demo ids come from its own demo module", () => {
    const order = CATALOG.map(f => f.name)
    expect([...CHECK_FEATURES]).toEqual(order.filter(name => CHECK_FEATURES.includes(name)))
    for (const id of METER_DEMOS) expect(CHECKS.find(c => c.id === `usage-meter/${id}`)?.how).toEqual({ kind: 'demo', args: `demo ${id}` })
    for (const id of HANDOFF_DEMOS) expect(CHECKS.some(c => c.id === `handoff/${id}`)).toBe(true)
    // papercut (its waste hints) has no demo: a look row says how to see one.
    expect(CHECKS.filter(c => c.feature === 'papercut').map(c => c.how.kind)).toEqual(['look'])
    expect(new Set(CHECKS.map(c => c.id)).size).toBe(CHECKS.length)
    for (const c of CHECKS) expect(order).toContain(c.feature)
  })

  test('marks, heading and Markdown per surface: ok, WRONG, not checked, or off', () => {
    const results = {
      'usage-meter/band-cache': { desktop: { verdict: 'wrong' as const, surface: 'desktop', at: T0 } },
      'usage-meter/status': { desktop: { verdict: 'ok' as const, surface: 'desktop', at: T0 } },
    }
    expect(markOf(results, 'usage-meter/band-cache', 'desktop')).toBe('✗')
    expect(markOf(results, 'usage-meter/band-cache', 'terminal')).toBe('·')
    expect(headingText(results, 'desktop')).toBe(`tare check · desktop · 2 of ${CHECKS.length} checked · 1 wrong`)
    const md = reportText(results, ['usage-meter'], T0)
    expect(md).toStartWith('# tare check 2026-10-23')
    expect(md).toContain(`## desktop: 1 ok, 1 wrong, ${CHECKS.length - 2} not checked`)
    expect(md).toContain('| usage-meter: Cooling row, Keep warm · $ and Let it cool | WRONG |')
    expect(md).toContain('| usage-meter: Status segment | ok |')
    expect(md).toContain('| usage-meter: Turn receipt line | not checked |')
    expect(md).toContain('| radar: Native notification (says whether it showed) | off |')
    expect(reportText({}, [], T0)).toContain('Nothing checked yet.')
  })
})

test('/tare check opens the pane at any level; an off feature says so and has no Show; OK and Wrong record by surface', SDD_ONLY, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect((await $.command.run({ command: 'tare', args: 'check', ...CMD })).text).toContain('check pane open')
  expect(w.opened).toEqual(['tare-check'])

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^tare check · desktop/ }))?.text).toBe(`tare check · desktop · 0 of ${CHECKS.length} checked`)
  expect((await ui.find({ type: 'Text', text: /^radar/ }))?.text).toBe('radar · off at this level: /tare level, or set it on in /config')
  expect(await ui.find({ type: 'Button', key: 'show:radar/notify' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'show:sdd/help' })).toBeDefined()
  // Show reaches the feature's own answer, not the engine beneath tare (where nothing answers tare's commands).
  await ui.press({ key: 'show:sdd/help' })
  expect(w.toasts.filter(t => t.includes('did not run') || t.includes('no command.run hook'))).toEqual([])
  expect(w.toasts.at(-1)).toStartWith('/sdd: sdd: subagent-driven development workflows')

  await ui.press({ key: 'ok:usage-meter/band-cache' })
  await ui.press({ key: 'wrong:usage-meter/receipt' })
  expect((await ui.find({ type: 'Text', text: /^tare check/ }))?.text).toBe(`tare check · desktop · 2 of ${CHECKS.length} checked · 1 wrong`)
  expect((await ui.find({ type: 'Text', text: /Cooling row/ }))?.text).toBe('✓ Cooling row, Keep warm · $ and Let it cool')
  await ui.unmount()

  // The terminal keeps its own marks.
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await term.find({ type: 'Text', text: /Cooling row/ }))?.text).toBe('· Cooling row, Keep warm · $ and Let it cool')
  await term.unmount()
})

test('/tare check results writes the report under the config folder and hands it to the next prompt once', NONE, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.command.run({ command: 'tare', args: 'check', ...CMD })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'wrong:lean-gate/audit' })
  await ui.unmount()

  const r = await $.command.run({ command: 'tare', args: 'check results', ...CMD })
  expect(r.text).toBe('results written to C:/Users/me/.claude/tare/checks-2026-10-23.md; Claude reads them with your next prompt.')
  expect(w.written.find(([p]) => p.endsWith('checks-2026-10-23.md'))?.[1]).toContain('| lean-gate: Instruction audit pane (sample files) | WRONG |')

  const first = await $.prompt.submit({ text: 'go', wait: false, origin: { kind: 'composer' } })
  expect(first.context?.at(-1)).toContain("tare check: the user's surface check results")
  const second = await $.prompt.submit({ text: 'again', wait: false, origin: { kind: 'composer' } })
  expect(second.context).toBeUndefined()
})

test('results survive a new session through the store; /tare check clear empties them', NONE, async ($, on) => {
  world(on)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'ok:radar/status' })
  await ui.unmount()

  await $.session.start(START)
  const again = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await again.find({ type: 'Text', text: /PR and CI/ }))?.text).toBe('✓ Status entry with a PR and CI')
  await again.unmount()

  expect((await $.command.run({ command: 'tare', args: 'check clear', ...CMD })).text).toBe('check results cleared.')
  const cleared = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await cleared.find({ type: 'Text', text: /PR and CI/ }))?.text).toBe('· Status entry with a PR and CI')
  await cleared.unmount()
})

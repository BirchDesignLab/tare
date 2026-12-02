import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { also, solo } from '../solo'

// `/meter demo <id>`: each surface through its real code with sample figures, and nothing real changes.
const OCT_22 = Date.UTC(2026, 9, 22, 18, 0)
const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
const START = { cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true } as const
const BAND = {
  plugin: 'tare',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  surface: 'desktop',
  props: { hasSurvey: false, isWorking: false, isCollapsed: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
} as const

type World = {
  files: Map<string, string>
  toasts: string[]
  logs: string[]
  notes: string[]
  asked: { question: string; options: string[] }[]
  ran: string[]
  forks: number
}

const world = (on: On, opts: { handoff?: boolean; notify?: 'sent' | 'no-surface'; answer?: string } = {}): World => {
  const w: World = { files: new Map(), toasts: [], logs: [], notes: [], asked: [], ran: [], forks: 0 }
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: 'C:\\git\\demo' }))
  on('session.repo', () => ({ value: null }))
  on('session.version', () => ({ value: { version: '2.1.308' } }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('settings.read', () => ({ value: { promptCacheTtl: '1h' } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.exists', (_, e) => ({ value: w.files.has(e.path) }))
  on('fs.read', (_, e) => {
    const text = w.files.get(e.path)

    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    w.files.set(e.path, e.text)

    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('command.list', () => ({ value: opts.handoff === true ? [{ name: 'handoff', description: 'Hand off', source: 'plugin' as const }] : [] }))
  on('command.run', { command: 'handoff' }, (_, e) => {
    w.ran.push(`handoff ${e.args}`.trim())

    return { text: '' }
  })
  on('model.fork', () => {
    w.forks += 1

    return { value: { isAnswered: false, reason: 'nothing-to-fork' as const } }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    if (e.to !== 'debug') w.logs.push(e.text)

    return { value: undefined }
  })
  on('ui.notify', (_, e) => {
    w.notes.push(e.text)

    return { value: opts.notify === 'no-surface' ? { isSent: false as const, reason: 'no-surface' as const } : { isSent: true as const, channel: 'kitty' as const } }
  })
  on('ui.panes', () => ({ value: [] }))
  // Stands for the engine beneath: the band with no row of its own draws this.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>beneath</Text>
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const question = e.questions[0]
    w.asked.push({ question: question?.question ?? '', options: (question?.options ?? []).map(o => o.label) })

    return { result: { questions: e.questions, answers: { [question?.question ?? '']: opts.answer ?? '' } } }
  })

  return w
}

const meter = async ($: Engine, args: string): Promise<string> => (await $.command.run({ command: 'meter', args, ...CMD })).text ?? ''

// Nothing real: no ledger or hold file, no ping, no command run.
const untouched = (w: World) => {
  expect([...w.files.keys()]).toEqual([])
  expect(w.forks).toBe(0)
  expect(w.ran).toEqual([])
}

test('/meter demo alone and an unknown id answer the list of ids', solo('usage-meter'), async ($, on) => {
  world(on)
  mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  const list = 'demo ids: band-handover, band-cache, band-limit, band-forecast, band-budget, ask-price, ask-cold, toast-rebuild, receipt, notify; off clears.'
  expect(await meter($, 'demo')).toBe(list)
  expect(await meter($, 'demo nope')).toBe(list)
})

test('band-handover: the real row with Hand off; pressing it only toasts and clears the row', also(solo('usage-meter'), 'handoff'), async ($, on) => {
  const w = world(on, { handoff: true })
  mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  expect(await meter($, 'demo band-handover')).toBe('band-handover: shown in the band above the prompt (demo); Hide or /meter demo off clears it.')
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ type: 'Text', text: /past the line/ }))?.text).toBe('32k past the line')
  expect(await ui.find({ type: 'Text', text: /^\(demo\)$/ })).toBeDefined()
  expect(await ui.find({ key: 'hide-demo-handover' })).toBeDefined()
  expect((await ui.find({ key: 'hand-off-demo-handover' }))?.props?.label).toMatch(/^Hand off · \$\d/)
  await ui.press({ key: 'hand-off-demo-handover' })
  expect(w.toasts.at(-1)).toBe('demo: would run /handoff')
  expect(await ui.find({ type: 'Text', text: /past the line/ })).toBeUndefined()
  await ui.unmount()
  untouched(w)
})

test('band-cache: Keep warm · $ and Let it cool on the cooling row; Let it cool writes no hold', solo('usage-meter'), async ($, on) => {
  const w = world(on)
  mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  await meter($, 'demo band-cache')
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: /^Cache$/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^\(cold / }))?.text).toMatch(/^\(cold \$\d/)
  expect((await ui.find({ key: 'keep-warm-demo-cache' }))?.props?.label).toMatch(/^Keep warm · \$\d/)
  expect((await ui.find({ key: 'let-go-demo-cache' }))?.props?.label).toBe('Let it cool')
  await ui.press({ key: 'let-go-demo-cache' })
  expect(w.toasts.at(-1)).toBe('demo: would let the cache lapse, no pings this gap')
  expect(await ui.find({ type: 'Text', text: /^Cache$/ })).toBeUndefined()
  await ui.unmount()
  untouched(w)
})

test('band-limit and band-budget: one demo row at a time; Hide and demo off clear it', solo('usage-meter'), async ($, on) => {
  const w = world(on)
  mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  await meter($, 'demo band-limit')
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ type: 'Text', text: /limit at/ }))?.text).toMatch(/^5h limit at 86%, resets \d\d:\d\d\. \(demo\)$/)
  await meter($, 'demo band-forecast')
  expect((await ui.find({ type: 'Text', text: /limit at/ }))?.text).toMatch(/^5h limit at 64%, full about \d\d:\d\d at this pace, resets \d\d:\d\d\. \(demo\)$/)
  await meter($, 'demo band-budget')
  expect(await ui.find({ type: 'Text', text: /limit at/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /on pace/ }))?.text).toBe(
    'Oct is on pace for $3,400 against a $2,500 budget ($1,900 so far). (demo)',
  )
  await ui.press({ key: 'hide-demo-pace' })
  expect(w.toasts.at(-1)).toBe('demo: would hide the row until it crosses again')
  expect(await ui.find({ type: 'Text', text: /on pace/ })).toBeUndefined()
  await meter($, 'demo band-limit')
  expect(await ui.find({ type: 'Text', text: /limit at/ })).toBeDefined()
  expect(await meter($, 'demo off')).toBe('demo off: demo state cleared.')
  expect(await ui.find({ type: 'Text', text: /limit at/ })).toBeUndefined()
  await ui.unmount()
  untouched(w)
})

test('ask-price: the sentinel asks with the price; the answer is a toast, nothing runs', solo('usage-meter'), async ($, on) => {
  const w = world(on, { answer: 'After the next /clear' })
  const clock = mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  expect(await meter($, 'demo ask-price')).toBe('ask-price: asking (demo); the answer comes back as a toast, nothing runs.')
  await clock.advance(1)
  expect(w.asked).toEqual([
    { question: '(demo) /model rewrites 300k cached tokens, about $2.34. Run it now?', options: ['Run it now', 'After the next /clear', 'Not now'] },
  ])
  expect(w.toasts.at(-1)).toBe('demo: would run /model after the next /clear')
  untouched(w)
})

test('ask-cold: Hand off instead while handoff is listed; nothing is sent or run', also(solo('usage-meter'), 'handoff'), async ($, on) => {
  const w = world(on, { handoff: true, answer: 'Hand off instead' })
  const clock = mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  expect(await meter($, 'demo ask-cold')).toBe('ask-cold: asking (demo); the answer comes back as a toast, nothing is sent.')
  await clock.advance(1)
  expect(w.asked[0]?.question).toBe(
    '(demo) The cache is cold on 300k: this prompt writes it again, about $2.40 (a warm call reads it for $0.06). Send it?',
  )
  expect(w.asked[0]?.options).toEqual(['Send', 'Compact first', 'Hand off instead', 'Cancel'])
  expect(w.toasts.at(-1)).toBe('demo: would run /handoff transcript and put the prompt back in the box')
  untouched(w)
})

test('toast-rebuild and receipt: the real toast and transcript line, labelled', solo('usage-meter'), async ($, on) => {
  const w = world(on)
  mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  expect(await meter($, 'demo toast-rebuild')).toBe('toast-rebuild: toast shown (demo).')
  expect(w.toasts.at(-1)).toMatch(/^cache rebuilt \(model switch\): 280k written again, about \$\d+\.\d\d\. \(demo\)$/)
  expect(await meter($, 'demo receipt')).toBe('receipt: line written to the transcript (demo).')
  expect(w.logs).toEqual(['usage-meter: 7 calls · $0.84 · 2 polls · 1 error (demo)'])
  untouched(w)
})

test('notify: through the stop notice, sent via the channel', solo('usage-meter'), async ($, on) => {
  const w = world(on)
  mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  expect(await meter($, 'demo notify')).toBe('notify: sent via kitty')
  expect(w.notes).toEqual(['(demo) Turn stopped: $5.20 since your last prompt (budget $5.00). Send a prompt to go on.'])
  untouched(w)
})

test('notify: not sent on the desktop, so a toast instead', solo('usage-meter'), async ($, on) => {
  const w = world(on, { notify: 'no-surface' })
  mock.clock(on, { now: OCT_22 })
  await $.session.start(START)
  expect(await meter($, 'demo notify')).toBe('notify: not sent (no-surface), toast shown instead')
  expect(w.toasts.at(-1)).toBe('(demo) Turn stopped: $5.20 since your last prompt (budget $5.00). Send a prompt to go on.')
  untouched(w)
})

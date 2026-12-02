import { expect, mock, test } from 'claude-code/testing'

const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
const pane = (requestId: string) =>
  ({ plugin: 'own-command-probe', component: 'Pane', requestId, surface: 'desktop', props: { title: 'p', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } }) as const

const world = (on: Parameters<Parameters<typeof test>[2]>[1]) => {
  const toasts: string[] & { clock?: ReturnType<typeof mock.clock> } = []
  toasts.clock = mock.clock(on, { now: 0 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('command.run', (_, e) => ({ text: `ENGINE: nothing answered /${e.command}` }))
  on('env.get', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  return toasts
}

for (const [name, kick] of [['a hook registered before the command hook', 'kickearly'], ['a hook registered after it', 'kicklate']] as const) {
  test(`$.command.run from ${name}`, {}, async ($, on) => {
    world(on)
    await $.session.start({ cwd: 'C:/repo', surface: 'terminal', isInteractive: true })
    console.log(`${kick}:`, (await $.command.run({ command: kick, args: '', ...CMD })).text)
  })
}

for (const id of ['own-early', 'own-late', 'own-timer'] as const) {
  test(`$.command.run from a button of pane ${id}`, {}, async ($, on) => {
    const toasts = world(on)
    await $.session.start({ cwd: 'C:/repo', surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount(pane(id))
    await ui.press({ key: 'go' })
    await toasts.clock?.advance(1000)
    await ui.unmount()
    console.log(`${id}:`, JSON.stringify(toasts))
    expect(toasts.length).toBe(1)
  })
}

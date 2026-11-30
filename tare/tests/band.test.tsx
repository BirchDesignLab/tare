// tare's ranked band (shared/band.ts): one row for the plugin, the highest-priority offer that has something to show;
// dismissed, the next one shows. Priorities: usage-meter 30, inbox-batcher 20, lean-gate 10.

import { expect, test } from 'claude-code/testing'

import { BAND, START, world } from './lean-gate/world'
import { also, solo } from './solo'

const inbox = (args: string) => ({ command: 'inbox', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

test("inbox-batcher's held messages outrank lean-gate's session-open row; delivered, lean-gate's row shows again", also(solo('lean-gate'), 'inbox-batcher'), async ($, on) => {
  world(on)
  // Stands for the engine beneath the band, drawn when no offer is up.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>beneath</Text>
  })
  await $.session.start(START)

  const open = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await open.find({ type: 'Text', text: /lean-gate:/ })).toBeDefined()
  await open.unmount()

  await $.command.run(inbox('demo band'))
  const both = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await both.find({ type: 'Text', text: /held/ }))?.text).toContain('2 messages held')
  // One row for the plugin: lean-gate's offer waits beneath, not stacked.
  expect(await both.find({ type: 'Text', text: /lean-gate:/ })).toBeUndefined()
  await both.press({ key: 'inbox-now' })
  await both.unmount()

  const after = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await after.find({ key: 'inbox-now' })).toBeUndefined()
  expect(await after.find({ type: 'Text', text: /lean-gate:/ })).toBeDefined()
  // Hidden too, nothing is left to show.
  await after.press({ key: 'lean-hide' })
  await after.unmount()
  const empty = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await empty.find({ type: 'Text', text: /lean-gate:|held/ })).toBeUndefined()
  expect(await empty.find({ type: 'Text', text: /beneath/ })).toBeDefined()
  await empty.unmount()
})

test('an off feature is not asked: inbox-batcher off, its demo command is not there and lean-gate keeps the row', solo('lean-gate'), async ($, on) => {
  world(on)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /lean-gate:/ })).toBeDefined()
  expect(await ui.find({ key: 'inbox-now' })).toBeUndefined()
  await ui.unmount()
})

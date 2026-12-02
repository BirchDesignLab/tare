// tare's ranked band (shared/band.ts): one row for the plugin, the highest-priority offer that has something to show;
// dismissed, the next one shows. usage-meter's alarms 30, inbox-batcher's row 20 (the last alarm), the look's ask 1,
// usage-meter's resting gauge 0. lean-gate draws no row. The ranking with the gauge is tested in usage-meter/skeleton.

import { expect, test } from 'claude-code/testing'

import { BAND, START, world } from './lean-gate/world'
import { solo } from './solo'

const inbox = (args: string) => ({ command: 'inbox', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

test("inbox-batcher's held messages draw a row of their own, and once delivered the band is left to what is beneath", solo('inbox-batcher'), async ($, on) => {
  world(on)
  // Stands for the engine beneath the band, drawn when no offer is up.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>beneath</Text>
  })
  await $.session.start(START)
  await $.command.run(inbox('demo band'))
  const both = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await both.find({ type: 'Text', text: /held/ }))?.text).toContain('2 messages held')
  await both.press({ key: 'inbox-now' })
  await both.unmount()

  const after = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await after.find({ key: 'inbox-now' })).toBeUndefined()
  expect(await after.find({ type: 'Text', text: /beneath/ })).toBeDefined()
  await after.unmount()
})

test('an off feature is not asked: inbox-batcher off, no held row', solo('lean-gate'), async ($, on) => {
  world(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>beneath</Text>
  })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ key: 'inbox-now' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /beneath/ })).toBeDefined()
  await ui.unmount()
})

// A feature's own tests live in tests/<feature>/ and mount tare with solo('<feature>'): the pattern every feature's
// tests follow.

import { expect, test } from 'claude-code/testing'

import { CMD, MOUNT_MS, solo, START, world } from '../solo'

test('the probe counts its runs and reads its own label', solo('_probe', { label: 'x' }), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.command.run({ command: 'probe', args: '', ...CMD })
  const r = await $.command.run({ command: 'probe', args: '', ...CMD })
  expect(r.text).toBe('probe ran 2 time(s); label x; radar off.')
  expect(w.status.at(-1)).toBe('probe x 2')
})

test('ctx.isOn says whether another feature is on in this load: its override wins over the level', { timeoutMs: MOUNT_MS, options: { level: 'core', probe: 'on', radar: 'on' } }, async ($, on) => {
  world(on)
  await $.session.start(START)
  const r = await $.command.run({ command: 'probe', args: '', ...CMD })
  expect(r.text).toContain('radar on')
})

test('ctx.isOn says a feature the level does not hold is off', { timeoutMs: MOUNT_MS, options: { level: 'core', probe: 'on' } }, async ($, on) => {
  world(on)
  await $.session.start(START)
  const r = await $.command.run({ command: 'probe', args: '', ...CMD })
  expect(r.text).toContain('radar off')
})

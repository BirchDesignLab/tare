// The probe: a placeholder feature that exercises the pattern every real feature follows (a command, a status
// segment, a $.state value, an option of its own). Level `manual`: no level turns it on, only its override (`probe`
// set to on), which the tests do through solo('_probe'). Its /config rows are hidden.

import { atom, update } from 'claude-code'

import type { Feature } from '../../shared/feature'
import { guard } from '../../shared/guard'
import { status } from '../../shared/status'
import type { State } from './state'

const countAtom = atom({ plugin: 'tare', key: 'probeCount' } as const, 0 as State['probeCount'])

export const register: Feature = (on, options, ctx) => {
  const label = typeof options.label === 'string' ? options.label : 'ok'

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, ctx, 'start', async () => {
      await $.command.register({ name: 'probe', description: 'tare probe: a placeholder feature for the tests' })
      status($, ctx, `probe ${label}`)
    })
    return started
  })

  on('command.run', { command: 'probe' }, async ($, e) => {
    if (e.args.trim() === 'clear') {
      status($, ctx, undefined)
      return { text: 'probe: segment cleared.' }
    }
    const n = await update($, countAtom, c => c + 1)
    status($, ctx, `probe ${label} ${n}`)
    return { text: `probe ran ${n} time(s); label ${label}; radar ${ctx.isOn('radar') ? 'on' : 'off'}.` }
  })
}

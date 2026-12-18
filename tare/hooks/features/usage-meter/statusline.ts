// The status entry (the meter's segment of tare's one entry) and the tick that keeps it, the band and the panes fresh.

import { atom, read, update } from 'claude-code'

import { status } from '../../shared/status'
import { evaluateAlerts } from './band'
import { keeperOf } from './cache'
import { readHold } from './disk'
import { statusEtas } from './forecast'
import { mainContext, statusParts, ttlMs } from './format'
import { cacheAtOf, keeperTick } from './keeper'
import { monthKey } from './ledger'
import { PANE, S, WASTE_PANE, ttl } from './live'
import type { Engine } from './live'
import type { State } from './state'

const holdAtom = atom({ plugin: 'tare', key: 'hold' } as const, null as State['hold'])
const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])
const monthAtom = atom({ plugin: 'tare', key: 'month' } as const, null as State['month'])

export async function showStatus($: Engine, now: number): Promise<void> {
  const l = await read($, ledgerAtom)
  if (l === null) {
    status($, S.ctx, undefined, 'limits')
    return status($, S.ctx, undefined)
  }
  const t = ttl()
  const month = await read($, monthAtom)
  const parts = statusParts({
    // The band (its gauge and words) says the context whenever there is one to say (restTree in band.tsx).
    hasBand: (mainContext(l) ?? 0) > 0,
    ledger: l,
    month,
    monthKey: monthKey(now, S.tzOffset),
    budget: S.cfg.budget,
    isWorking: S.isWorking,
    isKept: keeperOf(l).nextAt !== undefined || (await read($, holdAtom))?.hold === 'warm',
    ...(t === undefined || cacheAtOf(l) === undefined ? {} : { cacheLeftMs: (cacheAtOf(l) ?? 0) + ttlMs(t) - now }),
    ...(S.cfg.forecast ? { etas: statusEtas(l, month, now, S.tzOffset) } : {}),
  })
  // The limits lead the whole entry and the rest follows the repo's (shared/status.ts); the band shows the context.
  status($, S.ctx, parts.limits, 'limits')
  status($, S.ctx, parts.rest)
}

export async function tick($: Engine): Promise<void> {
  const now = await $.clock.now()
  const own = await read($, ledgerAtom)
  if (own !== null) {
    // Another session's switchboard may have written this one's hold.
    const held = await readHold($, own.sessionId).catch(() => null)
    const current = await read($, holdAtom)
    if (held?.at !== current?.at || held?.hold !== current?.hold) await update($, holdAtom, () => held)
    await keeperTick($, now)
  }
  await showStatus($, now)
  await evaluateAlerts($, now)
  if ((await $.ui.panes()).some(pane => (pane.id === PANE || pane.id === WASTE_PANE) && pane.isShown)) $.ui.invalidate('ui.render')
}

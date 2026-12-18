// The status entry (the meter's segment of tare's one entry) and the tick that keeps it, the band and the panes fresh.

import { atom, read, update } from 'claude-code'

import { bandDrawn } from '../../shared/band'
import { guard } from '../../shared/guard'
import { status } from '../../shared/status'
import { alarmSaysContext, evaluateAlerts } from './band'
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

/** The band says the context: the gauge is drawn, or an alarm row that says it (over the line). Nothing drawn: the status keeps it. */
const isContextInBand = (): boolean => {
  const drawn = bandDrawn()

  return drawn === 'usage-meter/rest' || (drawn === 'usage-meter' && alarmSaysContext())
}

/** The cache clock beside the prompt drew on its last idle render (skeleton.tsx tells us): the footer leaves `cache` and `/call` to it. */
let besideDrawn = false

/**
 * BesidePrompt's note, after an idle render, whether it drew. It flipped: the footer follows at once. A render while a
 * turn runs says nothing (the cell is blank then by design), so the footer does not flicker between turns.
 */
export function besideMoved($: Engine, isDrawn: boolean): void {
  if (isDrawn === besideDrawn) return
  besideDrawn = isDrawn
  $.clock.after(0, () => void guard($, S.ctx, 'status', async () => showStatus($, await $.clock.now())))
}

/** What the band had drawn when the status last read it. */
let seenDrawn: string | undefined

/**
 * The entry hook calls this after each draw of the band. What holds the gauge's place changed (an inbox row, a cooling
 * row, the gauge back): the footer follows at once, not at the next tick.
 */
export async function bandMoved($: Engine): Promise<void> {
  if (bandDrawn() === seenDrawn) return
  seenDrawn = bandDrawn()
  $.clock.after(0, () => void guard($, S.ctx, 'status', async () => showStatus($, await $.clock.now())))
}

export async function showStatus($: Engine, now: number): Promise<void> {
  const l = await read($, ledgerAtom)
  if (l === null) {
    status($, S.ctx, undefined, 'limits')
    return status($, S.ctx, undefined)
  }
  const t = ttl()
  const month = await read($, monthAtom)
  seenDrawn = bandDrawn()
  const parts = statusParts({
    // The band says the context while its gauge, or an alarm that says it, is what is drawn (shared/band.ts).
    hasBand: (mainContext(l) ?? 0) > 0 && isContextInBand(),
    hasBeside: besideDrawn,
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

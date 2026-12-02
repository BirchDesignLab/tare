// `/meter demo <id>`: each surface through its real drawing or asking code, with sample figures and `(demo)` on it.
// Nothing real changes: no ledger, hold or budget writes, no ping, no command run, no prompt sent.

import { atom, update } from 'claude-code'

import { DEMO_TAG } from '../../shared/demo'
import { guard } from '../../shared/guard'
import { cacheExpiringAlert, handoverAlert, paceAlert, rateAlert } from './band'
import { missCost } from './cache'
import { overBudget } from './extras'
import { handoffCost, nextCallCost } from './format'
import { monthKey } from './ledger'
import { MINUTE, S, canHandOff } from './live'
import type { Engine } from './live'
import { rebuildCost } from './pricing'
import type { CacheTtl } from './pricing'
import { rebuildToast, receiptLine, stopNotice } from './receipts'
import { askCold, askPrice } from './sentinel'
import type { ColdChoice, PriceChoice } from './sentinel'
import type { Alert, State } from './state'

// Keyed `usageMeterDemo`: every feature that has a demo prefixes its key with its id.
const demoAtom = atom({ plugin: 'tare', key: 'usageMeterDemo' } as const, null as State['usageMeterDemo'])

export const DEMO_IDS = ['band-handover', 'band-cache', 'band-limit', 'band-forecast', 'band-budget', 'ask-price', 'ask-cold', 'toast-rebuild', 'receipt', 'notify'] as const
const DEMO_MODEL = 'claude-opus-5-5'
const DEMO_CTX = 300_000

const DEMO_WOULD: Record<NonNullable<Alert['actions']>[number], string> = {
  'keep-warm': 'would keep the cache warm, a ping before each lapse',
  'let-go': 'would let the cache lapse, no pings this gap',
  release: 'would stop keeping the cache warm',
  'hand-off': 'would run /handoff',
  compact: 'would run /compact',
  hide: 'would hide the row until it crosses again',
}

const PRICE_WOULD: Record<PriceChoice, string> = {
  run: 'would run /model now',
  later: 'would run /model after the next /clear',
  'not now': 'would not run /model; the cache stays warm',
}

const COLD_WOULD: Record<ColdChoice, string> = {
  send: 'would send the prompt',
  compact: 'would compact first, then send',
  handoff: 'would run /handoff transcript and put the prompt back in the box',
  cancel: 'would hold the prompt back and put it in the box',
}

const demoAlert = (id: string, now: number): Alert | undefined => {
  const t: CacheTtl = '1h'
  const budget = S.cfg.budget > 0 ? S.cfg.budget : 2500
  const base =
    id === 'band-handover'
      ? handoverAlert(Math.max(182_000, S.cfg.handoverTokens + 32_000), canHandOff(), { handoff: handoffCost(S.prices, DEMO_MODEL, DEMO_CTX) })
      : id === 'band-cache'
        ? cacheExpiringAlert(
            7 * MINUTE,
            DEMO_CTX,
            rebuildCost(S.prices, DEMO_MODEL, DEMO_CTX, t),
            { coldAt: now + 7 * MINUTE, cold: nextCallCost(S.prices, DEMO_MODEL, DEMO_CTX, t).cold, ping: nextCallCost(S.prices, DEMO_MODEL, DEMO_CTX, t).warm, handoff: handoffCost(S.prices, DEMO_MODEL, DEMO_CTX) },
            canHandOff(),
          )
        : id === 'band-limit'
          ? rateAlert({ kind: 'five_hour', percentUsed: Math.max(86, S.cfg.alertPercent), resetsAt: new Date(now + 2 * 60 * MINUTE).toISOString() }, now)
          : id === 'band-forecast'
            ? rateAlert({ kind: 'five_hour', percentUsed: 64, resetsAt: new Date(now + 2 * 60 * MINUTE).toISOString() }, now, now + 24 * MINUTE)
            : id === 'band-budget'
              ? paceAlert(monthKey(now, S.tzOffset), budget * 1.36, budget, budget * 0.76)
              : undefined

  return base === undefined ? undefined : { ...base, id: `demo-${base.id}`, text: `${base.text}${DEMO_TAG}` }
}

export const isDemo = (alert: Alert): boolean => alert.id.startsWith('demo-')

/** A press on the demo row: says what it would do, and clears the row. */
export async function demoPress($: Engine, action: keyof typeof DEMO_WOULD): Promise<void> {
  $.ui.toast(`demo: ${DEMO_WOULD[action]}`)
  await update($, demoAtom, () => null)
}

export async function demo($: Engine, id: string | undefined): Promise<string> {
  const list = `demo ids: ${DEMO_IDS.join(', ')}; off clears.`
  if (id === undefined || id === '') return list
  if (id === 'off') {
    await update($, demoAtom, () => null)

    return 'demo off: demo state cleared.'
  }
  const now = await $.clock.now()
  const alert = demoAlert(id, now)
  if (alert !== undefined) {
    await update($, demoAtom, () => alert)

    return `${id}: shown in the band above the prompt${DEMO_TAG}; Hide or /meter demo off clears it.`
  }
  if (id === 'ask-price') {
    const cost = rebuildCost(S.prices, DEMO_MODEL, DEMO_CTX, '1h')
    // An ask waits on the person: a timer, not the command's own dispatch.
    $.clock.after(0, () => void guard($, S.ctx, 'demo ask', async () => $.ui.toast(`demo: ${PRICE_WOULD[await askPrice($, 'model', DEMO_CTX, cost, '(demo) ')]}`)))

    return 'ask-price: asking (demo); the answer comes back as a toast, nothing runs.'
  }
  if (id === 'ask-cold') {
    const price = nextCallCost(S.prices, DEMO_MODEL, DEMO_CTX, '1h')
    const canHandOffNow = canHandOff()
    $.clock.after(0, () => void guard($, S.ctx, 'demo ask', async () => $.ui.toast(`demo: ${COLD_WOULD[await askCold($, DEMO_CTX, price, canHandOffNow, '(demo) ')]}`)))

    return 'ask-cold: asking (demo); the answer comes back as a toast, nothing is sent.'
  }
  if (id === 'toast-rebuild') {
    rebuildToast($, 'model switch', 280_000, missCost(S.prices, DEMO_MODEL, { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 280_000 }, '1h'), DEMO_TAG)

    return 'toast-rebuild: toast shown (demo).'
  }
  if (id === 'receipt') {
    receiptLine($, { calls: 7, cost: 0.84, polls: 2, errors: 1, rebuild: 0 }, undefined, DEMO_TAG)

    return 'receipt: line written to the transcript (demo).'
  }
  if (id === 'notify') {
    const why = overBudget({ calls: 3, cost: 5.2 }, { usd: 5, calls: 0 }) ?? '$5.20 since your last prompt'

    return `notify: ${await stopNotice($, `(demo) Turn stopped: ${why}. Send a prompt to go on.`)}`
  }

  return list
}

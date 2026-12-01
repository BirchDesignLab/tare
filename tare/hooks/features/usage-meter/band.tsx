// The band above the prompt: the alerts (handover, cache, rate limits, budget pace, a heavy main thread), a toast
// once per crossing, and the rows with their buttons. tare draws one band row per plugin: the hook in index.tsx
// returns this tree, or next(e) when there is nothing to show.

import { atom, read, update } from 'claude-code'
import type { RenderInput } from 'claude-code'

import { log } from '../../shared/guard'
import { startHandoff } from '../handoff/index'
import { keeperOf } from './cache'
import { demoPress, isDemo } from './demos'
import { SOON_MS, etasFor } from './forecast'
import { clockTime, dur, mainContext, monthName, nextCallCost, rateLabel, tok, ttlMs, usd } from './format'
import { cacheAtOf, holdOwn } from './keeper'
import { monthCost, monthKey, pace } from './ledger'
import { ACTION_LABELS, MINUTE, S, canHandOff, ttl } from './live'
import type { Engine } from './live'
import { rebuildCost } from './pricing'
import type { Alert, Ledger, State } from './state'

const alertsAtom = atom({ plugin: 'tare', key: 'alerts' } as const, [] as State['alerts'])
// Keyed `usageMeterDemo`: every feature that has a demo prefixes its key with its id.
const demoAtom = atom({ plugin: 'tare', key: 'usageMeterDemo' } as const, null as State['usageMeterDemo'])
const dismissedAtom = atom({ plugin: 'tare', key: 'dismissed' } as const, [] as State['dismissed'])
const holdAtom = atom({ plugin: 'tare', key: 'hold' } as const, null as State['hold'])
const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])
const monthAtom = atom({ plugin: 'tare', key: 'month' } as const, null as State['month'])

// The band's rows, built from figures: alertsFor passes the real ones, /meter demo samples.
export const handoverAlert = (ctx: number, canHandOffNow: boolean): Alert => ({
  id: 'handover',
  level: 'warn',
  text: `Context ${tok(ctx)} is past the ${tok(S.cfg.handoverTokens)} handover line: hand off or /compact before it grows.`,
  ...(canHandOffNow ? { actions: ['hand-off', 'hide'] as const } : {}),
})

export const cacheExpiringAlert = (left: number, ctx: number, extra: number): Alert => ({
  id: 'cache',
  level: 'info',
  text: `Cache expires in ${dur(left)} on ${tok(ctx)}: a call after that writes it again, about ${usd(extra)} extra.`,
  actions: ['keep-warm', 'let-go'],
})

/** `eta`: the forecast's fill time, given when it is under 30 minutes away. */
export const rateAlert = (r: { kind: string; percentUsed: number; resetsAt?: string }, now: number, eta?: number): Alert => ({
  id: `rate-${r.kind}`,
  level: 'warn',
  text: `${rateLabel(r.kind)} limit at ${Math.round(r.percentUsed)}%${eta === undefined ? '' : `, full about ${clockTime(new Date(eta).toISOString(), now, S.tzOffset)} at this pace`}${r.resetsAt === undefined ? '' : `, resets ${clockTime(r.resetsAt, now, S.tzOffset)}`}.`,
})

export const paceAlert = (month: string, projected: number, budget: number, spent: number): Alert => ({
  id: 'pace',
  level: 'warn',
  text: `${monthName(month)} is on pace for ${usd(projected)} against a ${usd(budget)} budget (${usd(spent)} so far).`,
})

export async function alertsFor($: Engine, l: Ledger, now: number): Promise<Alert[]> {
  const alerts: Alert[] = []
  const ctx = mainContext(l) ?? 0
  if (ctx >= S.cfg.handoverTokens) alerts.push(handoverAlert(ctx, canHandOff()))
  const t = ttl()
  const cacheAt = cacheAtOf(l)
  const hold = (await read($, holdAtom))?.hold ?? null
  if (t !== undefined && !S.isWorking && cacheAt !== undefined && ctx >= S.cfg.cacheAlertTokens && hold !== 'let-go') {
    const left = cacheAt + ttlMs(t) - now
    const warnWithin = t === '1h' ? 10 * MINUTE : 90_000
    const k = keeperOf(l)
    const ping = nextCallCost(S.prices, l.last.mainModel ?? '', ctx, t).warm
    if (left > 0 && hold === 'warm') {
      alerts.push({
        id: 'cache',
        level: 'info',
        text: `Cache kept warm on ${tok(ctx)}: a ping before each lapse, about ${usd(ping)} an ${t === '1h' ? 'hour' : '4 minutes'}.`,
        actions: ['release'],
      })
    } else if (left > 0 && left <= warnWithin) {
      const extra = rebuildCost(S.prices, l.last.mainModel ?? '', ctx, t)
      alerts.push(
        k.nextAt !== undefined
          ? {
              id: 'cache',
              level: 'info',
              text: `Cache expires in ${dur(left)} on ${tok(ctx)}: the keeper pings in ${dur(k.nextAt - now)} (${k.reason ?? 'planned'}), about ${usd(ping)}.`,
              actions: ['let-go'],
            }
          : cacheExpiringAlert(left, ctx, extra),
      )
    }
  }
  const month = await read($, monthAtom)
  // A window the forecast fills within 30 minutes raises its alert below the alert line too.
  const etas = S.cfg.forecast ? etasFor(l, month, now) : {}
  for (const r of l.engine.rateLimits) {
    const eta = etas[r.kind]
    const soon = eta !== undefined && eta - now < SOON_MS ? eta : undefined
    if (r.percentUsed >= S.cfg.alertPercent || soon !== undefined) alerts.push(rateAlert(r, now, soon))
  }
  const thisMonth = monthKey(now, S.tzOffset)
  if (S.cfg.budget > 0 && month !== null && month.month === thisMonth) {
    const spent = month.cost + monthCost(l, thisMonth)
    const projected = pace(spent, thisMonth, now, S.tzOffset)
    if (projected > S.cfg.budget) alerts.push(paceAlert(thisMonth, projected, S.cfg.budget, spent))
  }
  const heavy = [
    /fable|mythos/.test(l.last.mainModel ?? '') ? (l.last.mainModel ?? 'fable') : '',
    l.last.mainEffort === 'xhigh' || l.last.mainEffort === 'max' ? `effort ${l.last.mainEffort}` : '',
  ].filter(Boolean)
  if (heavy.length > 0) alerts.push({ id: 'heavy', level: 'info', text: `Heavy main thread: ${heavy.join(', ')}.` })

  return alerts
}

export async function evaluateAlerts($: Engine, now: number): Promise<void> {
  const l = await read($, ledgerAtom)
  if (l === null) return
  const alerts = await alertsFor($, l, now)
  const shown = await read($, alertsAtom)
  // A toast once per crossing: an alert that was not up before.
  for (const alert of alerts) {
    if (!shown.some(one => one.id === alert.id)) $.ui.toast(alert.text, { timeoutMs: 8000 })
  }
  const dismissed = await read($, dismissedAtom)
  const stillUp = dismissed.filter(id => alerts.some(alert => alert.id === id))
  if (stillUp.length !== dismissed.length) await update($, dismissedAtom, () => stillUp)
  const isSame =
    alerts.length === shown.length && alerts.every((alert, i) => alert.id === shown[i]?.id && alert.text === shown[i]?.text)
  if (!isSame) await update($, alertsAtom, () => alerts)
}

/** The band's rows, or undefined when there is nothing to show (the hook then answers next(e)). */
export async function bandTree($: Engine, e: RenderInput<'AbovePrompt'>) {
  const alerts = await read($, alertsAtom)
  const dismissed = await read($, dismissedAtom)
  const demoRow = await read($, demoAtom)
  const shown = [...alerts.filter(alert => !dismissed.includes(alert.id)), ...(demoRow === null ? [] : [demoRow])]
  if (e.props.hasSurvey || shown.length === 0) return undefined
  const { Box, Button, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="column">
      {shown.map(alert => (
        <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
          <Text color={alert.level === 'warn' ? 'warning' : 'suggestion'} wrap="wrap">
            usage-meter: {alert.text}
          </Text>
          {alert.actions === undefined ? (
            <Button
              key={`hide-${alert.id}`}
              label="Hide"
              plain
              dimColor
              onPress={() => (isDemo(alert) ? demoPress($, 'hide') : update($, dismissedAtom, ids => [...ids, alert.id]))}
            />
          ) : (
            alert.actions.map(action => (
              <Button
                key={`${action}-${alert.id}`}
                label={ACTION_LABELS[action]}
                plain
                dimColor
                onPress={() =>
                  isDemo(alert)
                    ? demoPress($, action)
                    : action === 'hide'
                      ? update($, dismissedAtom, ids => [...ids, alert.id])
                      : action === 'hand-off'
                        ? startHandoff($, 'auto').then(
                            text => $.ui.toast(text),
                            err => log($, S.ctx, `hand off: ${String(err)}`),
                          )
                        : holdOwn($, action === 'keep-warm' ? 'warm' : action === 'let-go' ? 'let-go' : null)
                }
              />
            ))
          )}
        </Box>
      ))}
    </Box>
  )
}

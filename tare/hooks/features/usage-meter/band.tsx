// The band above the prompt. At rest it is the context gauge (restTree); when something needs action, one alarm row
// takes the gauge's place (bandTree), the most urgent first:
//   over the line and the cache cooling   one combined row    332k · cools in 3:39 · Hand off · $0.15 (cold $2.60)
//   cooling, 5 minutes or less            (outranks the line)  Cache cools in 3:39 (cold $2.10) · Keep warm · $0.09 ...
//   over the line                                              332k · 32k past the line · Hand off · $0.15 · Compact
//   cooling                                                    Cache cools in 3:39 (cold $2.10) · Keep warm · $0.09 · Hand off · $0.13 · Let it cool
//   a rate limit, the month's pace, a heavy main thread
// inbox-batcher's row is the last alarm and sits below these (priority in feature.json). A toast comes once per
// crossing. Colors: ThemeKeys for Box and Text (the app, a look included, resolves them in its own mode); an Svg
// carries both modes of the palette in its own style.

import { atom, read, update } from 'claude-code'
import type { RenderInput } from 'claude-code'

import { activeLook } from '../look/active'
import { gaugeAlt, gaugeSvg, restText, textGauge } from '../../shared/gauge'
import { DEMO_TAG } from '../../shared/demo'
import { log } from '../../shared/guard'
import { NEUTRAL } from '../../shared/modecss'
import { LINE, callsToLine, coolingMs, growthPerCall } from '../../shared/scale'
import { startHandoff } from '../handoff/index'
import { keeperOf } from './cache'
import { demoPress, isDemo } from './demos'
import { SOON_MS, etasFor } from './forecast'
import { clockTime, dur, handoffCost, mainContext, monthName, nextCallCost, rateLabel, tok, ttlMs, usd } from './format'
import { cacheAtOf, holdOwn } from './keeper'
import { monthCost, monthKey, pace } from './ledger'
import { ACTION_LABELS, MINUTE, S, canHandOff, ttl } from './live'
import type { Engine } from './live'
import { openPane } from './panes'
import { rebuildCost } from './pricing'
import type { AlarmRow, Alert, Ledger, State } from './state'

const alertsAtom = atom({ plugin: 'tare', key: 'alerts' } as const, [] as State['alerts'])
// Keyed `usageMeterDemo`: every feature that has a demo prefixes its key with its id.
const demoAtom = atom({ plugin: 'tare', key: 'usageMeterDemo' } as const, null as State['usageMeterDemo'])
const dismissedAtom = atom({ plugin: 'tare', key: 'dismissed' } as const, [] as State['dismissed'])
const holdAtom = atom({ plugin: 'tare', key: 'hold' } as const, null as State['hold'])
const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])
const monthAtom = atom({ plugin: 'tare', key: 'month' } as const, null as State['month'])

/** The alert of the person's handover line (300k unless set), with the row the band draws it from. */
export const handoverAlert = (ctx: number, canHandOffNow: boolean, figures: { handoff?: number } = {}): Alert => ({
  id: 'handover',
  level: 'warn',
  text: `Context ${tok(ctx)} is past the ${tok(S.cfg.handoverTokens)} handover line: hand off or /compact before it grows.`,
  actions: canHandOffNow ? ['hand-off', 'compact', 'hide'] : ['compact', 'hide'],
  row: { kind: 'line', ctx, past: ctx - S.cfg.handoverTokens, ...(figures.handoff === undefined ? {} : { handoff: figures.handoff }) },
})

/** The cooling row's alert: the cache is in its last minutes (10 of a 1h cache, 2 of a 5m one). */
export const cacheExpiringAlert = (
  left: number,
  ctx: number,
  extra: number,
  figures: { coldAt?: number; cold?: number; ping?: number; handoff?: number } = {},
  canHandOffNow = false,
): Alert => ({
  id: 'cache',
  level: 'info',
  text: `Cache cools in ${dur(left)} on ${tok(ctx)}: a call after that writes it again, about ${usd(extra)} extra.`,
  actions: canHandOffNow ? ['keep-warm', 'hand-off', 'let-go'] : ['keep-warm', 'let-go'],
  row: { kind: 'cooling', ctx, ...figures },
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

const FIVE_MINUTES = 5 * MINUTE

/** The combined row: over the line while the cache cools, one row with the handoff's price beside the cold price. */
const combined = (line: Alert, cooling: Alert): Alert => ({
  id: line.id,
  level: 'warn',
  text: `${line.text} The cache cools too: ${cooling.text}`,
  actions: line.actions ?? ['hide'],
  row: { ...(line.row as AlarmRow), kind: 'combined', ...(cooling.row?.coldAt === undefined ? {} : { coldAt: cooling.row.coldAt }), ...(cooling.row?.cold === undefined ? {} : { cold: cooling.row.cold }) },
  also: [cooling.id],
})

export async function alertsFor($: Engine, l: Ledger, now: number): Promise<Alert[]> {
  const ctx = mainContext(l) ?? 0
  const model = l.last.mainModel ?? ''
  const t = ttl()
  const cacheAt = cacheAtOf(l)
  const hold = (await read($, holdAtom))?.hold ?? null
  const price = nextCallCost(S.prices, model, ctx, t)
  const handoff = handoffCost(S.prices, model, ctx)
  const handsOff = canHandOff()
  const line = ctx >= S.cfg.handoverTokens ? handoverAlert(ctx, handsOff, { handoff }) : undefined
  let cooling: Alert | undefined
  let left = Infinity
  if (t !== undefined && !S.isWorking && cacheAt !== undefined && ctx >= S.cfg.cacheAlertTokens && hold !== 'let-go') {
    left = cacheAt + ttlMs(t) - now
    const k = keeperOf(l)
    const figures = { coldAt: cacheAt + ttlMs(t), cold: price.cold, ping: price.warm, handoff }
    if (left > 0 && hold === 'warm') {
      cooling = {
        id: 'cache',
        level: 'info',
        text: `Cache kept warm on ${tok(ctx)}: a ping before each lapse, about ${usd(price.warm)} an ${t === '1h' ? 'hour' : '4 minutes'}.`,
        actions: ['release'],
        row: { kind: 'kept', ctx, ...figures, note: 'kept warm' },
      }
    } else if (left > 0 && left <= coolingMs(t)) {
      const extra = rebuildCost(S.prices, model, ctx, t)
      cooling =
        k.nextAt !== undefined
          ? {
              id: 'cache',
              level: 'info',
              text: `Cache cools in ${dur(left)} on ${tok(ctx)}: the keeper pings in ${dur(k.nextAt - now)} (${k.reason ?? 'planned'}), about ${usd(price.warm)}.`,
              actions: ['let-go'],
              row: { kind: 'kept', ctx, ...figures, note: `the keeper pings in ${dur(k.nextAt - now)} (${k.reason ?? 'planned'})` },
            }
          : cacheExpiringAlert(left, ctx, extra, figures, handsOff)
    }
  }
  const alerts: Alert[] = []
  if (line !== undefined && cooling?.row?.kind === 'cooling') alerts.push(combined(line, cooling))
  else if (cooling !== undefined && left <= FIVE_MINUTES) alerts.push(cooling, ...(line === undefined ? [] : [line]))
  else alerts.push(...(line === undefined ? [] : [line]), ...(cooling === undefined ? [] : [cooling]))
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
  const stillUp = dismissed.filter(id => alerts.some(alert => alert.id === id || alert.also?.includes(id) === true))
  if (stillUp.length !== dismissed.length) await update($, dismissedAtom, () => stillUp)
  const isSame =
    alerts.length === shown.length && alerts.every((alert, i) => alert.id === shown[i]?.id && alert.text === shown[i]?.text && alert.row?.kind === shown[i]?.row?.kind)
  if (!isSame) await update($, alertsAtom, () => alerts)
}

const labelOf = (action: NonNullable<Alert['actions']>[number], row: AlarmRow | undefined): string => {
  const price = action === 'keep-warm' ? row?.ping : action === 'hand-off' ? row?.handoff : undefined

  return price === undefined ? ACTION_LABELS[action] : `${ACTION_LABELS[action]} · ${usd(price)}`
}

/** The alert's buttons, each pressing what its words say; a demo row only says what it would do. */
function actionButtons($: Engine, e: RenderInput<'AbovePrompt'>, alert: Alert) {
  const { Button } = $.ui.resolve(e)
  const hide = () => update($, dismissedAtom, ids => [...new Set([...ids, alert.id, ...(alert.also ?? [])])])

  return (alert.actions ?? ['hide']).map(action => (
    <Button
      key={`${action}-${alert.id}`}
      label={labelOf(action, alert.row)}
      plain
      dimColor={action === 'hide'}
      onPress={() =>
        isDemo(alert)
          ? demoPress($, action)
          : action === 'hide'
            ? hide()
            : action === 'hand-off'
              ? startHandoff($, 'auto').then(
                  text => $.ui.toast(text),
                  err => log($, S.ctx, `hand off: ${String(err)}`),
                )
              : action === 'compact'
                ? $.session.compact().then(
                    () => undefined,
                    err => log($, S.ctx, `compact: ${String(err)}`),
                  )
                : holdOwn($, action === 'keep-warm' ? 'warm' : action === 'let-go' ? 'let-go' : null)
      }
    />
  ))
}

/** The cooling countdown: a Client where the surface has one (it ticks by itself), else the words as of this draw. */
function countdown($: Engine, e: RenderInput<'AbovePrompt'>, alert: Alert, coldAt: number | undefined, now: number) {
  const els = $.ui.resolve(e)
  const { Text } = els
  const t = ttl()
  if (coldAt === undefined || t === undefined) return <Text key={`cools-${alert.id}`}>cools soon</Text>
  if ('Client' in els) {
    const { Client } = els

    return (
      <Client
        key={`cools-${alert.id}`}
        module="./cacheclock.tsx"
        props={{ view: 'countdown', coldAt, cooling: coolingMs(t), next: '', cold: '' }}
      />
    )
  }

  return <Text key={`cools-${alert.id}`}>{`cools in ${dur(coldAt - now)}`}</Text>
}

/** What the band draws for an alert: its row, by kind. */
function alarmRow($: Engine, e: RenderInput<'AbovePrompt'>, alert: Alert, now: number) {
  const { Box, Text } = $.ui.resolve(e)
  const row = alert.row
  const buttons = [...actionButtons($, e, alert), ...(isDemo(alert) ? [<Text key="demo-tag" dimColor>{DEMO_TAG.trim()}</Text>] : [])]
  const cold = row?.cold === undefined ? '' : `(cold ${usd(row.cold)})`
  if (row?.kind === 'combined') {
    return (
      <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
        <Text color="error" weight="bold">{tok(row.ctx)}</Text>
        <Text>·</Text>
        {countdown($, e, alert, row.coldAt, now)}
        <Text>·</Text>
        {buttons}
        {cold !== '' && <Text dimColor>{cold}</Text>}
      </Box>
    )
  }
  if (row?.kind === 'cooling') {
    return (
      <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
        <Text color="warning">Cache</Text>
        {countdown($, e, alert, row.coldAt, now)}
        {cold !== '' && <Text dimColor>{cold}</Text>}
        <Text>·</Text>
        {buttons}
      </Box>
    )
  }
  if (row?.kind === 'line') {
    const past = S.cfg.handoverTokens === LINE ? `${tok(row.past ?? 0)} past the line` : `past the ${tok(S.cfg.handoverTokens)} handover line`
    return (
      <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
        <Text color="error" weight="bold">{tok(row.ctx)}</Text>
        <Text>·</Text>
        <Text>{past}</Text>
        <Text>·</Text>
        {buttons}
      </Box>
    )
  }

  return (
    <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
      <Text color={alert.level === 'warn' ? 'warning' : 'suggestion'} wrap="wrap">
        {alert.text}
      </Text>
      {buttons}
    </Box>
  )
}

/** The alarm row, or undefined when there is none to show (the hook then lets a lower offer draw). */
export async function bandTree($: Engine, e: RenderInput<'AbovePrompt'>) {
  const alerts = await read($, alertsAtom)
  const dismissed = await read($, dismissedAtom)
  const demoRow = await read($, demoAtom)
  const shown = [...(demoRow === null ? [] : [demoRow]), ...alerts.filter(alert => !dismissed.includes(alert.id))]
  const first = shown[0]
  if (e.props.hasSurvey || first === undefined) return undefined
  const { Box } = $.ui.resolve(e)

  // One row at a time, in place of the gauge.
  return <Box flexDirection="column">{alarmRow($, e, first, await $.clock.now())}</Box>
}

/** The pips and the pace of the main thread: its last contexts, and the calls they say are left to the line. */
export const paceOf = (l: Ledger): { ctx: number; pips: number[]; calls: number | undefined } => {
  const ctx = mainContext(l) ?? 0
  const pips = (l.last.mainCtxs ?? []).slice(-9)

  return { ctx, pips, calls: callsToLine(ctx, growthPerCall(l.last.mainCtxs ?? [])) }
}

/** The band at rest: the context gauge on the shared 0-400k scale and the same in words. */
export async function restTree($: Engine, e: RenderInput<'AbovePrompt'>) {
  if (e.props.hasSurvey) return undefined
  const l = await read($, ledgerAtom)
  if (l === null || (mainContext(l) ?? 0) <= 0) return undefined
  const { ctx, pips, calls } = paceOf(l)
  const els = $.ui.resolve(e)
  const { Box, Button, Text } = els
  const words = restText(ctx, calls)
  let gauge
  // The terminal draws no Svg: its gauge is Text.
  if (e.surface !== 'terminal' && 'Svg' in els) {
    const { Svg } = els
    const look = await activeLook($)
    gauge = <Svg key="gauge" source={gaugeSvg({ ctx, pips, colors: look.modes ?? NEUTRAL })} alt={gaugeAlt(ctx)} width={240} height={17} />
  } else {
    gauge = (
      <Box key="gauge" flexDirection="row">
        {textGauge(ctx).map((cell, i) => (
          <Text key={`cell-${i}`} color={cell.kind === 'over' || cell.kind === 'line' ? 'error' : undefined} dimColor={cell.kind === 'empty'}>
            {cell.text}
          </Text>
        ))}
      </Box>
    )
  }

  return (
    <Box flexDirection="row" gap={1}>
      {gauge}
      <Text wrap="wrap">{words}</Text>
      <Button key="meter" label="Meter" plain dimColor onPress={() => openPane($).then(text => (text === 'pane opened.' ? undefined : $.ui.toast(text)))} />
    </Box>
  )
}

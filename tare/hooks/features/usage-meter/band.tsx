// The band above the prompt. At rest it is the context gauge (restTree); when something needs action, one alarm row
// takes the gauge's place (bandTree), the most urgent first:
//   over the line and the cache cooling   one combined row    332k · cools in 3:39 · Hand off · $0.15 (cold $2.60)
//   cooling, 5 minutes or less            (outranks the line)  Cache cools in 3:39 (cold $2.10) · Keep warm · $0.09 ...
//   over the line                                              332k · 32k past the line · Hand off · $0.15 · Compact
//   cooling                                                    Cache cools in 3:39 (cold $2.10) · Keep warm · $0.09 · Hand off · $0.13 · Let it cool
//   a rate limit, the month's pace
// Not alarms, so not rows: a kept cache (Keep warm, or a ping the keeper has planned) is in the status entry's `cache 52m kept`
// and the Meter's keeper row; a heavy main thread (xhigh, max, Fable) is in the Meter's session section. Neither takes the
// gauge's place: it is the skeleton's main surface and has to show in every session.
// inbox-batcher's row is the last alarm and sits below these (priority in feature.json). A toast comes once per
// crossing. Colors: ThemeKeys for Box and Text (the app, a look included, resolves them in its own mode); an Svg
// carries both modes of the palette in its own style.

import { atom, read, update } from 'claude-code'
import type { RenderElement, RenderInput } from 'claude-code'

import { activeLook, lookState, themeGauge } from '../look/active'
import { gaugeAlt, gaugeSvg, restText, textGauge } from '../../shared/gauge'
import { DEMO_TAG } from '../../shared/demo'
import { emit } from '../../shared/feedback'
import { log } from '../../shared/guard'
import { NEUTRAL } from '../../shared/modecss'
import { LINE, callsToLine, coolingMs, growthPerCall } from '../../shared/scale'
import { startHandoff } from '../handoff/index'
import { holdStopSays, keeperOf } from './cache'
import type { HoldStop } from './cache'
import { demoPress, isDemo } from './demos'
import { SOON_MS, etasFor } from './forecast'
import { clockTime, dur, handoffCost, mainContext, monthName, nextCallCost, rateLabel, tok, ttlMs, usd } from './format'
import { cacheAtOf, holdOwn, holdStopOf, workNow } from './keeper'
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

/** A Keep warm in force that has stopped (#77): what stopped it, and the way out: try again (where there is nothing to fork, the press says so at once), or Let it cool. */
export const holdStoppedAlert = (stop: HoldStop, ctx: number, ping: number | undefined): Alert => ({
  id: 'cache',
  level: 'info',
  text: `Keep warm stopped: ${holdStopSays(stop)}.`,
  actions: ['keep-warm', 'let-go'],
  row: { kind: 'stopped', ctx, why: holdStopSays(stop), ...(ping === undefined ? {} : { ping }) },
})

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
    // A cache that is held warm, or that the keeper pings before it lapses, has nothing to ask: no row (status and Meter say it).
    if (left > 0 && hold !== 'warm' && left <= coolingMs(t) && k.nextAt === undefined) {
      cooling = cacheExpiringAlert(left, ctx, rebuildCost(S.prices, model, ctx, t), figures, handsOff)
    }
  }
  // A hold in force whose pings have stopped: the buttons the cooling row would give, with the stop said.
  const stop = holdStopOf(l, await read($, holdAtom))
  const stopped =
    stop !== undefined && t !== undefined && !S.isWorking && cacheAt !== undefined && cacheAt + ttlMs(t) - now > 0 ? holdStoppedAlert(stop, ctx, price.warm) : undefined
  const alerts: Alert[] = []
  if (stopped !== undefined) alerts.push(...(line === undefined ? [] : [line]), stopped)
  else if (line !== undefined && cooling !== undefined) alerts.push(combined(line, cooling))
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
  return alerts
}

/** Compactions this plugin asked for that the engine has not run yet: `/compact` is queued, and runs at idle. */
const asked = new Set<{ what: string }>()

/** An ask nobody compacted for in this long is dropped, so a typed /compact later does not toast for an old press. */
const ASK_EXPIRES_MS = 10 * 60_000

async function say($: Engine, text: string): Promise<void> {
  try {
    await $.ui.toast(text)
  } catch {
    // no toast to show it in: the log line has the reason
  }
}

/** A refused Compact, as a feedback signal. The reason stays out: it can be anything a hook said. */
async function refusedSignal($: Engine): Promise<void> {
  await emit($, S.ctx, { signature: 'toast:compact-refused' })
}

/** The usage-meter's session.compact hook reports a main-thread compaction here (`skip` is a hook's veto). Every ask
 * still waiting is answered once, `Compacted.` or `Compact refused: <why>`; with none waiting (a typed /compact) nothing is said. */
export async function sawCompaction($: Engine, skip: string | undefined): Promise<void> {
  if (asked.size === 0) return
  const waiting = [...asked]
  asked.clear()
  const said = skip === undefined ? 'Compacted.' : `Compact refused: ${skip}`
  for (const a of waiting) if (skip !== undefined) log($, S.ctx, `${a.what}: ${said}`)
  if (skip !== undefined) await refusedSignal($)
  await say($, said)
}

/** A slow queue: a queued `/compact` still waiting this long gets one `Queued: ...` toast. */
const SLOW_QUEUE_MS = 5000

/** Compacts, or asks the person to, and says so in a toast (#29). Never throws. Which one depends on what the session is doing:
 *
 * - **Nothing running** (no turn, no background agent, no background shell): `$.command.run({ command: 'compact' })` is
 *   queued and not awaited. The engine drains its queue at idle and `/compact` then runs as a typed one does (`manual`,
 *   a hook's veto, `skip`, stands; `$.session.compact()` is not the same: trigger `plugin`, no instructions, refused in
 *   the desktop app). A rejection toasts `Compact refused: <why>`. `Compacting…` is said from the clock's next turn if the
 *   ask is still waiting, and `Queued: /compact runs when the session is free.` once if it is still waiting after 5 s.
 * - **Background work running** (owner test 2026-12-18: the button spun and nothing ran until the next message): the engine
 *   holds a queued command, so nothing is queued. `/compact` goes in the prompt box for the person's Enter, which runs it
 *   at once: `Press Enter to compact (background work is running).`, or `Type /compact to compact.` where the box cannot be
 *   filled. A draft in the box is not replaced: `Type /compact to compact (your draft is kept).`
 * - `held` (compact first: a prompt hook holds the person's prompt and a turn is about to run): the fill path always, over
 *   any draft, and no toast, the caller words it.
 *
 * One press takes one path, never both, so nothing compacts twice. The ask stays waiting, so the session.compact hook
 * (`sawCompaction`) says `Compacted.` or `Compact refused: <why>` when it runs; an ask nobody answers in ten minutes is
 * dropped. Returns whether the box now holds `/compact`. */
export async function compactNow($: Engine, what: string, held = false): Promise<boolean> {
  const mine = { what }
  asked.add(mine)
  $.clock.after(ASK_EXPIRES_MS, () => void asked.delete(mine))
  const work = workNow(await $.clock.now())
  const isBusy = S.isWorking || work.agents > 0 || work.shells > 0
  if (!held && !isBusy) {
    void $.command.run({ command: 'compact', args: '' }).then(
      () => undefined,
      async err => {
        if (!asked.delete(mine)) return
        const said = `Compact refused: ${String(err)}`
        log($, S.ctx, `${what}: ${said}`)
        await refusedSignal($)
        await say($, said)
      },
    )
    // A refusal at once, or a compaction that ran inline, came before this: said already.
    $.clock.after(0, () => void (asked.has(mine) && say($, 'Compacting…')))
    $.clock.after(SLOW_QUEUE_MS, () => void (asked.has(mine) && say($, 'Queued: /compact runs when the session is free.')))

    return false
  }
  const isDraft = !held && S.draft.trim() !== ''
  const filled = isDraft ? { isFilled: false } : await $.prompt.fill({ text: '/compact' }).catch(() => ({ isFilled: false }))
  if (!held) {
    await say(
      $,
      filled.isFilled
        ? 'Press Enter to compact (background work is running).'
        : isDraft
          ? 'Type /compact to compact (your draft is kept).'
          : 'Type /compact to compact.',
    )
  }

  return filled.isFilled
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

  return (alert.actions ?? ['hide']).map(action => ({
    action,
    button: (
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
                ? compactNow($, 'compact')
                : holdOwn($, action === 'keep-warm' ? 'warm' : action === 'let-go' ? 'let-go' : null)
      }
    />
    ),
  }))
}

/** The buttons told apart by a ·: their labels hold one of their own (`Keep warm · $0.09`). `after` puts a node right after one action's button. */
function joined($: Engine, e: RenderInput<'AbovePrompt'>, alert: Alert, after: { action: string; node: RenderElement } | undefined = undefined) {
  const { Text } = $.ui.resolve(e)
  const out: RenderElement[] = []
  actionButtons($, e, alert).forEach(({ action, button }, i) => {
    if (i > 0) out.push(<Text key={`dot-${alert.id}-${i}`}>·</Text>)
    out.push(button)
    if (after !== undefined && after.action === action) out.push(after.node)
  })

  return out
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
  const tag = isDemo(alert) ? [<Text key="demo-tag" dimColor>{DEMO_TAG.trim()}</Text>] : []
  const cold = row?.cold === undefined ? undefined : <Text key="cold" dimColor>{`(cold ${usd(row.cold)})`}</Text>
  if (row?.kind === 'combined') {
    // 332k · cools in 3:39 · Hand off · $0.15 (cold $2.60) · Compact · Hide: the cold price right after the handoff's.
    const hasHandoff = (alert.actions ?? []).includes('hand-off')
    return (
      <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
        <Text color="error" weight="bold">{tok(row.ctx)}</Text>
        <Text>·</Text>
        {countdown($, e, alert, row.coldAt, now)}
        {!hasHandoff && cold}
        <Text>·</Text>
        {joined($, e, alert, cold === undefined || !hasHandoff ? undefined : { action: 'hand-off', node: cold })}
        {tag}
      </Box>
    )
  }
  if (row?.kind === 'cooling') {
    return (
      <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
        <Text color="warning">Cache</Text>
        {countdown($, e, alert, row.coldAt, now)}
        {cold}
        <Text>·</Text>
        {joined($, e, alert)}
        {tag}
      </Box>
    )
  }
  if (row?.kind === 'stopped') {
    return (
      <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
        <Text color="warning">Keep warm stopped</Text>
        <Text>·</Text>
        <Text>{row.why}</Text>
        <Text>·</Text>
        {joined($, e, alert)}
        {tag}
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
        {joined($, e, alert)}
        {tag}
      </Box>
    )
  }

  return (
    <Box key={`alert-${alert.id}`} flexDirection="row" gap={1}>
      <Text color={alert.level === 'warn' ? 'warning' : 'suggestion'} wrap="wrap">
        {alert.text}
      </Text>
      {joined($, e, alert)}
      {tag}
    </Box>
  )
}

/** Whether the alarm row last built says the context itself (over the line, or over it with the cache cooling). */
let isCtxInAlarm = false
export const alarmSaysContext = (): boolean => isCtxInAlarm

/** The alarm row, or undefined when there is none to show (the hook then lets a lower offer draw). */
export async function bandTree($: Engine, e: RenderInput<'AbovePrompt'>) {
  const alerts = await read($, alertsAtom)
  const dismissed = await read($, dismissedAtom)
  const demoRow = await read($, demoAtom)
  const shown = [...(demoRow === null ? [] : [demoRow]), ...alerts.filter(alert => !dismissed.includes(alert.id))]
  const first = shown[0]
  if (e.props.hasSurvey || first === undefined) return undefined
  isCtxInAlarm = first.row?.kind === 'line' || first.row?.kind === 'combined'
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
  const isDesktop = e.surface !== 'terminal' && 'Svg' in els
  // The terminal draws no Svg: its gauge is Text.
  if (isDesktop) {
    const { Svg } = els
    // The showing look's own gauge (a hairline, posterized bands, a dial), else the shared ruler in the look's colors.
    const own = await themeGauge($, { ...(await lookState($)), ctx, calls: pips })
    const look = own === null ? await activeLook($) : undefined
    gauge = own ?? <Svg key="gauge" source={gaugeSvg({ ctx, pips, colors: look?.modes ?? NEUTRAL })} alt={gaugeAlt(ctx)} width={240} height={17} />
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
      {/* The desktop's panes sit side by side, 490 px wide: the label wrapped onto a row of its own. There /meter and "What did this cost?" open the Meter. */}
      {!isDesktop && <Button key="meter" label="Meter" plain dimColor onPress={() => openPane($).then(text => (text === 'pane opened.' ? undefined : $.ui.toast(text)))} />}
    </Box>
  )
}

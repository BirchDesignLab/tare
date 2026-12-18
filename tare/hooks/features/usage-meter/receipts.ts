// Each model call: priced, sensed for cache misses and waste, written to the ledger; then the turn receipt and the
// budget stop.

import { atom, read, update } from 'claude-code'
import type { TurnStepInput, TurnStepToolUse, TurnUsage } from 'claude-code'

import { emit } from '../../shared/feedback'
import { guard, log } from '../../shared/guard'
import { evaluateAlerts } from './band'
import { markDirty } from './disk'
import { addTally, chargeCarry, isAvoidable, isPoll, keeperOf, missCost, missOf, toolKey, wasteOf } from './cache'
import type { Shape } from './cache'
import { emptyTally, overBudget, receiptText } from './extras'
import type { TurnTally } from './extras'
import { withBurn } from './forecast'
import { tok, ttlMs, usd } from './format'
import { cacheAtOf, learnTtl } from './keeper'
import { applyStep, dayKey, hourKey } from './ledger'
import { MAX_ROWS, S, agentTtl, commandOf, indexIn, ttl } from './live'
import type { Engine } from './live'
import { FALLBACK_NAME, callCost, contextOf, isPriced, rebuildCost } from './pricing'
import type { AgentKind, Ledger, MissCause, State, Waste } from './state'
import { showStatus } from './statusline'

const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])
const turnAtom = atom({ plugin: 'tare', key: 'usageMeterTurn' } as const, null as State['usageMeterTurn'])
const costAtom = atom({ plugin: 'tare', key: 'usageMeterCost' } as const, null as State['usageMeterCost'])

type Sense = {
  cause: MissCause | undefined
  missCost: number
  saved: number
  pollCost: number
  errorCost: number
  model: string
  ctx: number
  now: number
}

/** What a main call says about the cache and the waste: a miss and its cause, a rebuild the keeper avoided, polls, errors. */
const senseMain = (
  l: Ledger,
  model: string,
  effort: string | undefined,
  usage: TurnUsage,
  toolUses: readonly TurnStepToolUse[],
  cost: number,
  now: number,
): Sense => {
  const t = ttl()
  const shape: Shape = { model, compactions: S.compactions, ...(effort === undefined ? {} : { effort }), ...S.composed }
  const k = keeperOf(l)
  const cacheAt = S.prevShape === undefined && !S.isResumed ? undefined : cacheAtOf(l)
  const cause = missOf({ usage, now, ttl: t, cacheAt, prev: S.prevShape, shape, isResumed: S.isResumed })
  const ctx = contextOf(usage)
  // The call came after the cache would have lapsed, the keeper's pings held it, and the call read it.
  const isSave =
    cause === undefined && k.gapPings > 0 && t !== undefined && l.last.mainAt !== undefined && now - l.last.mainAt >= ttlMs(t)
  S.prevShape = shape
  S.isResumed = false
  const isPollCall = toolUses.some(use => isPoll(toolKey(use.name, commandOf(use.input))))
  const errorCost = S.pendingErrors > 0 ? cost : 0
  S.pendingErrors = 0

  return {
    cause,
    missCost: cause === undefined ? 0 : missCost(S.prices, model, usage, t),
    saved: isSave ? rebuildCost(S.prices, model, ctx, t) : 0,
    pollCost: isPollCall ? cost : 0,
    errorCost,
    model,
    ctx,
    now,
  }
}

const withSense = (l: Ledger, s: Sense | undefined): Ledger => {
  if (s === undefined) return l
  const k = keeperOf(l)
  let w: Waste = chargeCarry(wasteOf(l), S.prices, s.model, s.ctx)
  if (s.cause !== undefined) {
    w = {
      ...w,
      misses: { ...w.misses, [s.cause]: addTally(w.misses[s.cause], 1, l.last.mainCtx ?? s.ctx, s.missCost) },
      lastMiss: { at: s.now, cause: s.cause, tokens: s.ctx, cost: s.missCost },
    }
  }
  if (s.pollCost > 0) w = { ...w, polls: addTally(w.polls, 0, 0, s.pollCost) }
  if (s.errorCost > 0) w = { ...w, errors: addTally(w.errors, 0, 0, s.errorCost) }
  const { nextAt: _nextAt, ...rest } = k

  return {
    ...l,
    waste: w,
    // A real call opens the next idle gap: the cache is fresh and no ping has gone out in it yet.
    keeper: { ...rest, cacheAt: s.now, gapPings: 0, saves: k.saves + (s.saved > 0 ? 1 : 0), saved: k.saved + s.saved },
  }
}

/** A model no price row matches is priced as Opus 5.5: said once per model per process, so the figures read as estimates. */
export function noteUnpriced($: Engine, model: string): void {
  if (model === '' || S.unpriced.has(model) || isPriced(S.prices, model)) return
  S.unpriced.add(model)
  $.ui.toast(`usage-meter: ${model} has no list price; its calls are estimated at ${FALLBACK_NAME}'s. priceOverrides sets one.`, { timeoutMs: 15_000 })
  log($, S.ctx, `no list price for ${model}: priced as ${FALLBACK_NAME} (est.)`)
}

/** The feedback signal names only the misses the meter classifies as these three; others (effort, tools, unknown) are left out. */
const MISS_SIGNAL: Partial<Record<MissCause, string>> = { resume: 'resume', 'idle past TTL': 'ttl', 'model switch': 'model-switch' }

async function missSignal($: Engine, sense: { cause: MissCause | undefined; missCost: number } | undefined, tokens: number): Promise<void> {
  const kind = sense?.cause === undefined ? undefined : MISS_SIGNAL[sense.cause]
  if (kind === undefined || sense === undefined || sense.missCost < 0.5) return
  await emit($, S.ctx, { signature: `cache:${kind}`, detail: { cents: Math.round(sense.missCost * 100), tokensK: Math.round(tokens / 1000) } })
}

export async function recordStep($: Engine, e: TurnStepInput, usage: TurnUsage, toolUses: readonly TurnStepToolUse[]): Promise<void> {
  const held = await read($, ledgerAtom)
  if (held === null) return
  const now = await $.clock.now()
  const kind: AgentKind = e.agentId === undefined ? 'main' : (held.agents[e.agentId]?.kind ?? 'other')
  const model = usage.model === '' ? e.model : usage.model
  const effort = e.effort === undefined ? undefined : String(e.effort)
  if (kind === 'main') await learnTtl($, held, model, effort, usage, now)
  noteUnpriced($, model)
  const cost = callCost(S.prices, model, usage, kind === 'main' ? ttl() : agentTtl())
  const sense = kind === 'main' ? senseMain(held, model, effort, usage, toolUses, cost, now) : undefined
  // With the forecast on, the call's cost also lands in its 5-minute bucket (each live session's share of the hour).
  const burned = (l: Ledger): Ledger => (S.cfg.forecast ? withBurn(l, now, cost) : l)
  await update($, ledgerAtom, l =>
    l === null || l.sessionId !== held.sessionId
      ? l
      : burned(withSense(applyStep(l, {
          at: now,
          day: dayKey(now, S.tzOffset),
          hour: hourKey(now, S.tzOffset),
          kind,
          model,
          usage,
          cost,
          ...(e.agentId === undefined ? {} : { agentId: e.agentId }),
          ...(effort === undefined ? {} : { effort }),
        }),
        sense,
      )),
  )
  if (sense?.cause !== undefined && isAvoidable(sense.cause) && sense.missCost >= 0.5) {
    rebuildToast($, sense.cause, usage.cache_creation_input_tokens, sense.missCost)
  }
  await missSignal($, sense, usage.cache_creation_input_tokens)
  if (S.rows.length < MAX_ROWS) {
    S.rows.push([
      Math.round((now - held.startedAt) / 1000),
      e.agentId === undefined ? -1 : indexIn(S.agentIds, e.agentId),
      indexIn(S.models, model),
      usage.input_tokens,
      usage.cache_creation_input_tokens,
      usage.cache_read_input_tokens,
      usage.output_tokens,
      Math.round(cost * 1e6),
    ])
  }
  markDirty($)
  S.sinceInput = { calls: S.sinceInput.calls + 1, cost: S.sinceInput.cost + cost }
  // The turn's tally, the spinner's suffix and the right-click price count the main thread's calls only: an agent's call
  // that lands after the turn ended would start a "last turn" of one call.
  if (kind === 'main') {
    S.turnTally = { ...S.turnTally, calls: S.turnTally.calls + 1, cost: S.turnTally.cost + cost, rebuild: S.turnTally.rebuild + (sense?.missCost ?? 0) }
    S.turnRead += usage.cache_read_input_tokens
    const turn = S.turnTally
    await update($, turnAtom, () => ({ calls: turn.calls, cost: turn.cost }))
    await update($, costAtom, () => ({ text: costNote(turn.calls, turn.cost, S.turnRead) }))
  }
  await stopIfOver($)
  await showStatus($, now)
  if (kind === 'main') await evaluateAlerts($, now)
}

/** The budget stop: past the limit with no prompt from the person, the running main turn ends, once per stretch. */
export async function stopIfOver($: Engine): Promise<void> {
  if (S.stoppedFor !== undefined) return
  const why = overBudget(S.sinceInput, { usd: S.cfg.stopUsd, calls: S.cfg.stopCalls })
  if (why === undefined) return
  S.stoppedFor = why
  const turnId = S.mainTurnId
  if (turnId !== undefined) $.clock.after(0, () => void guard($, S.ctx, 'stop', () => $.turn.abort({ turnId })))
  await stopNotice($, `Turn stopped: ${why}. Send a prompt to go on.`)
}

/** The stop's notice: a transcript line, a native notification, else a toast (the desktop answers no-surface). */
export async function stopNotice($: Engine, text: string): Promise<string> {
  $.ui.log(`usage-meter: ${text}`)
  const sent = await $.ui.notify(text).catch(err => ({ isSent: false as const, reason: `failed: ${String(err).slice(0, 80)}` }))
  if (sent.isSent) return `sent via ${sent.channel}`
  $.ui.toast(text, { timeoutMs: 15_000 })

  return `not sent (${sent.reason}), toast shown instead`
}

export function rebuildToast($: Engine, cause: MissCause, tokens: number, cost: number, tag = ''): void {
  $.ui.toast(`cache rebuilt (${cause}): ${tok(tokens)} written again, about ${usd(cost)}.${tag}`, { timeoutMs: 10_000 })
}

export function receiptLine($: Engine, t: TurnTally, stopped?: string, tag = ''): void {
  $.ui.log(`usage-meter: ${receiptText(t, stopped)}${tag}`)
}

/** `≈ $0.31 · 9 calls · 205k read from cache`: what a turn cost, as the right-click menu says it. */
export const costNote = (calls: number, cost: number, read: number): string =>
  `≈ ${usd(cost)} · ${calls} call${calls === 1 ? '' : 's'} · ${tok(read)} read from cache`

/** One dim transcript line after each main turn, in a terminal only (the desktop has the spinner's suffix and the right-click price); the model never reads it. */
export function receipt($: Engine, isAborted: boolean): void {
  const t = S.turnTally
  S.turnTally = emptyTally()
  S.turnRead = 0
  if (!S.cfg.receipts || t.calls === 0 || S.surface !== 'terminal') return
  receiptLine($, t, isAborted && S.stoppedFor !== undefined ? 'budget' : undefined)
}

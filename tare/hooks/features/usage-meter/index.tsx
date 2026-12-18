// usage-meter in tare: a local ledger of every model call, the status segment, the alerts band, the /meter pane; a
// cache keeper, price tags before cache breakers, a switchboard of live sessions, /meter waste, turn receipts, a
// budget stop and /meter ask. The code is split by concern:
//
//   live.ts        module state (S), atoms, constants, config     disk.ts      ledgers, hold files, the month view
//   statusline.ts  the status segment and the tick                band.tsx     alerts and the band's rows
//   keeper.ts      the cache keeper, holds, the learned TTL       receipts.ts  each call priced; receipts, budget stop
//   sentinel.ts    price tags and the cold-send guard             panes.tsx    the /meter and /meter waste panes
//   commands.ts    ask, backfill, the report                      demos.ts     /meter demo <id>
//
// This file holds the hooks: every `on(...)` is here, with `on` itself, so `claude plugin validate` sees them.

import { atom, read, update } from 'claude-code'
import type { RenderInput } from 'claude-code'
import type { AgentKind } from './state'

import type { Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { dataDir } from '../../shared/paths'
import { slash } from '../../shared/slash'
import { readTzOffset } from '../../shared/tz'
import { startHandoff } from '../handoff/index'
import { bandTree, restTree } from './band'
import { addTally, dropCarry, hashOf, holdCarry, isPoll, tokensOfText, toolKey, wasteOf } from './cache'
import { ask, backfill, startBackfill, writeReport } from './commands'
import { demo } from './demos'
import { ensureLedger, flush, markDirty, readSettingsTtl, refreshMonth } from './disk'
import { emptyTally } from './extras'
import { withTrail } from './forecast'
import { keeperTick, setHold } from './keeper'
import { withAgent, withEngine } from './ledger'
import { BREAKERS, MONTH_MS, PANE, S, TICK_MS, WASTE_PANE, configOf, isPerson, localHour, ttlOf } from './live'
import type { State } from './state'
import type { Engine } from './live'
import { meterPane, openPane, openWaste, wastePane } from './panes'
import { parseOverrides, LIST_PRICES } from './pricing'
import { receipt, recordStep } from './receipts'
import { coldSend, priceTag } from './sentinel'
import { besideCell, costRow, spinnerSuffix, withChip } from './skeleton'
import { bandMoved as bandMovedImpl, resetFooter, showStatus, tick } from './statusline'
import { compactNow, evaluateAlerts, sawCompaction } from './band'

const ledgerAtom = atom({ plugin: 'tare', key: 'ledger' } as const, null as State['ledger'])
const holdAtom = atom({ plugin: 'tare', key: 'hold' } as const, null as State['hold'])
const turnAtom = atom({ plugin: 'tare', key: 'usageMeterTurn' } as const, null as State['usageMeterTurn'])

/** Puts a held-back prompt back in the box and says where it is. The desktop app draws its own box, which a plugin
 * cannot fill (`no_composer`): there the words carry the prompt itself, so holding it back never loses it. */
async function putBack($: Engine, text: string): Promise<{ where: string; tail: string }> {
  const isFilled = await $.prompt.fill({ text }).then(
    r => r.isFilled,
    () => false,
  )

  return isFilled
    ? { where: 'the prompt is back in the box', tail: '' }
    : { where: 'the prompt box could not be refilled, so your prompt is below', tail: `\n\n${text}` }
}

async function countPrompt($: Engine, now: number): Promise<void> {
  const hours = ((await $.store.get('hours')) as number[] | undefined) ?? Array.from({ length: 24 }, () => 0)
  const hour = localHour(now)
  await $.store.set(
    'hours',
    hours.map((n, i) => (i === hour ? n + 1 : n)),
  )
}

async function start($: Engine): Promise<void> {
  const now = await $.clock.now()
  S.root = slash(S.cfg.ledgerDir === '' ? await dataDir($, 'usage-meter') : S.cfg.ledgerDir)
  S.tzOffset = await readTzOffset($, now)
  S.learnedTtl = ttlOf(await $.store.get('learnedTtl'))
  await readSettingsTtl($)
  await $.command.register({
    name: 'meter',
    description: 'Usage meter pane: this session, live sessions, the month',
    argumentHint: '[waste | ask "<question>" | refresh | report [YYYY-MM] | backfill [YYYY-MM] [--force] [--dry-run] [--wait] | demo <id>]',
  })
  await $.command.register({
    name: 'meter-report',
    description: 'Write the month usage report (Markdown and CSV)',
    argumentHint: '[YYYY-MM]',
  })
  await ensureLedger($)
  // No welcome toast here: tare's entry module welcomes every feature newly on.
  $.clock.every(TICK_MS, () => void guard($, S.ctx, 'tick', () => tick($)))
  $.clock.every(MONTH_MS, () => void guard($, S.ctx, 'month', () => refreshMonth($)))
  $.clock.after(0, () => void guard($, S.ctx, 'month', () => refreshMonth($).then(() => tick($))))
}

const spawnedKind = (e: { workflow?: unknown; isTeammate?: true; fork: boolean }): AgentKind =>
  e.workflow !== undefined ? 'workflow' : e.isTeammate === true ? 'teammate' : e.fork ? 'fork' : 'subagent'

/**
 * The meter's offer to tare's ranked band (shared/band.ts): its alert rows, or undefined when none is up. The entry
 * module asks it first (priority in feature.json) and draws the next feature's offer when this one has none.
 */
export async function band($: Engine, e: RenderInput<'AbovePrompt'>) {
  return bandTree($, e)
}

/** The meter's resting offer, below every alarm (inbox-batcher's included): the context gauge and "≈ N calls to the line". */
export async function bandRest($: Engine, e: RenderInput<'AbovePrompt'>) {
  return restTree($, e)
}

/** The entry hook's note, after each draw of the band, that what it drew may have changed: the status follows (statusline.ts). */
export async function bandMoved($: Engine) {
  return bandMovedImpl($)
}

/** What `/meter` answers. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerMeter($: Engine, e: { args: string }) {
  const [sub, ...rest] = e.args.trim().split(/\s+/)
  if (sub === 'waste') return { text: await openWaste($) }
  if (sub === 'ask') return { text: await ask($, e.args) }
  if (sub === 'demo') return { text: await demo($, rest[0]) }
  if (sub === 'report') return { text: await writeReport($, rest[0]) }
  // --wait answers when the backfill is done, for `claude -p`, which exits before a toast.
  if (sub === 'backfill') return { text: rest.includes('--wait') ? await backfill($, rest) : startBackfill($, rest) }
  if (sub === 'refresh') {
    await refreshMonth($)

    return { text: 'ledgers read again.' }
  }

  return { text: await openPane($) }
}

export const register: Feature = (on, options, ctx) => {
  S.ctx = ctx
  resetFooter()
  S.cfg = configOf(options)
  S.prices = [...parseOverrides(S.cfg.priceOverrides), ...LIST_PRICES]

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    S.surface = e.surface ?? undefined
    try {
      await start($)
    } catch (err) {
      log($, S.ctx, `start: ${String(err)}`)
    }

    return started
  })

  on('session.end', {}, async ($, e, next) => {
    try {
      const now = await $.clock.now()
      await update($, ledgerAtom, l =>
        l === null || l.sessionId !== e.sessionId ? l : { ...l, endedAt: now, endReason: e.reason },
      )
      await flush($, true)
    } catch (err) {
      log($, S.ctx, `end: ${String(err)}`)
    }

    return next(e)
  })

  // A /clear or a resume moves the process to another session id: the next main turn starts its ledger.
  on('turn.start', {}, async ($, e, next) => {
    if (e.agentId === undefined) {
      S.isWorking = true
      S.mainTurnId = e.turnId
      S.turnTally = emptyTally()
      S.turnRead = 0
      await update($, turnAtom, () => ({ calls: 0, cost: 0 }))
      try {
        await ensureLedger($)
      } catch (err) {
        log($, S.ctx, `turn: ${String(err)}`)
      }
      // Stopped and still no prompt from the person (a task notification, a peer's message): this turn ends too.
      if (S.stoppedFor !== undefined) {
        const turnId = e.turnId
        $.clock.after(0, () => void guard($, S.ctx, 'stop', () => $.turn.abort({ turnId })))
        $.ui.log(`usage-meter: turn stopped: ${S.stoppedFor}. Send a prompt to go on.`)
      }
    }

    return next(e)
  })

  on('turn.complete', {}, async ($, e, next) => {
    const answered = await next(e)
    if (e.agentId !== undefined) S.runningAgents.delete(e.agentId)
    if (e.agentId === undefined) {
      S.isWorking = false
      S.mainTurnId = undefined
      await update($, turnAtom, () => null)
      receipt($, e.reason === 'aborted')
      try {
        await flush($, false)
        await tick($)
      } catch (err) {
        log($, S.ctx, `turn end: ${String(err)}`)
      }
    }

    return answered
  })

  on('turn.step', {}, async function* ($, e, next) {
    if (e.agentId === undefined) S.mainSteps += 1
    let response
    try {
      response = yield* next(e)
    } finally {
      if (e.agentId === undefined) S.mainSteps -= 1
    }
    try {
      if (response.usage !== null) await recordStep($, e, response.usage, response.toolUses)
    } catch (err) {
      log($, S.ctx, `step: ${String(err)}`)
    }

    return response
  })

  // Tags each agent with what spawned it, so its calls count as subagent, workflow, teammate or fork.
  on('agent.spawn', {}, async ($, e, next) => {
    const started = await next(e)
    const agentId = started.agentId
    if (agentId !== undefined) {
      S.runningAgents.set(agentId, await $.clock.now())
      try {
        await update($, ledgerAtom, l =>
          l === null
            ? l
            : withAgent(l, agentId, {
                kind: spawnedKind(e),
                type: e.subagentType,
                ...(e.workflow === undefined ? {} : { runId: e.workflow.runId }),
                ...(e.description === '' ? {} : { description: e.description.slice(0, 80) }),
              }),
        )
        markDirty($)
      } catch (err) {
        log($, S.ctx, `spawn: ${String(err)}`)
      }
    }

    return started
  }).catch(($, e, next) => next(e)) // an observer: whatever fails here, the spawn goes on

  on('session.measure', {}, async ($, e, next) => {
    try {
      const now = await $.clock.now()
      // The forecast's readings of the limit windows go in with the engine's figures.
      await update($, ledgerAtom, l => (l === null ? l : S.cfg.forecast ? withTrail(withEngine(l, e), e.rateLimits, now) : withEngine(l, e)))
      markDirty($)
      await showStatus($, now)
      await evaluateAlerts($, now)
    } catch (err) {
      log($, S.ctx, `measure: ${String(err)}`)
    }

    return next(e)
  })

  on('prompt.submit', {}, async ($, e, next) => {
    if (e.origin.kind === 'task-notification' && S.shells.length > 0) S.shells = S.shells.slice(1)
    if (!isPerson(e.origin) || e.isMeta === true) return next(e)
    // The person is here, a slash command they typed too: the budget stop counts afresh.
    S.sinceInput = { calls: 0, cost: 0 }
    S.stoppedFor = undefined
    if (e.command !== undefined) return next(e)
    const now = await $.clock.now()
    S.typedAt = undefined
    S.draft = ''
    $.clock.after(0, () => void guard($, S.ctx, 'hours', () => countPrompt($, now)))
    const own = await read($, ledgerAtom)
    // The person is back: a Keep warm or Let go held for the gap that just ended.
    if (own !== null && (await read($, holdAtom))?.hold != null) {
      $.clock.after(0, () => void guard($, S.ctx, 'hold', () => setHold($, own.sessionId, null)))
    }
    const choice = await coldSend($)
    if (choice === 'cancel') {
      const back = await putBack($, e.text)

      return { drop: `held back: the cache is cold; ${back.where}.${back.tail}` }
    }
    if (choice === 'handoff') {
      const back = await putBack($, e.text)
      // handoff is on (the guard offers Hand off only then): its own start, the one /handoff transcript runs.
      $.clock.after(0, () => void guard($, S.ctx, 'hand off', async () => $.ui.toast(await startHandoff($, 'transcript'))))

      return { drop: `held back: the cache is cold. /handoff writes the handoff from the transcript; ${back.where}.${back.tail}` }
    }
    if (choice === 'compact') {
      // #29: the host refuses a compaction called from this hook, and a queued /compact waits for the next submit. So the
      // prompt is held back and `/compact` goes in the box for the person's Enter (a toast-free fill: the words here say
      // it). The held prompt cannot also go back in the box, so the message carries it, to send after the compaction.
      const isFilled = await compactNow($, 'compact first', true)
      const next1 = isFilled ? 'Press Enter to compact' : 'Type /compact to compact'

      return { drop: `held back: compacting first. ${next1}, then send your prompt again:\n\n${e.text}` }
    }

    return next(e)
  }).catch(($, e, next) => next(e)) // the guard fails open: the prompt goes

  // Typing into a session whose cache lapses within minutes: the keeper warms it before the prompt goes.
  on('prompt.change', {}, async ($, e, next) => {
    const answered = await next(e)
    S.draft = e.text
    if (e.text.trim() !== '' && !S.isWorking) {
      const now = await $.clock.now()
      S.typedAt = now
      $.clock.after(0, () => void guard($, S.ctx, 'typing', () => keeperTick($, now)))
    }

    return answered
  }).catch(($, e, next) => next(e))

  // The request's tools and system prompt, hashed: a miss compares them with the last request's. A subagent renders
  // its own, so only a render while a main-thread step is out counts.
  on('prompt.compose', {}, async ($, e, next) => {
    const composedNow = await next(e)
    if (S.mainSteps === 0) return composedNow
    S.composed = {
      tools: hashOf([...e.tools].sort().join(',')),
      system: hashOf(composedNow.sections.map(section => `${section.id}\n${section.text}`).join('\n')),
    }

    return composedNow
  }).catch(($, e, next) => next(e))

  on('session.compact', {}, async ($, e, next) => {
    const compacted = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute') await sawCompaction($, 'skip' in compacted ? compacted.skip : undefined)
    if (e.agentId === undefined && !('skip' in compacted && compacted.skip !== undefined)) {
      S.compactions += 1
      await update($, ledgerAtom, l => (l === null ? l : { ...l, waste: dropCarry(wasteOf(l)) }))
      markDirty($)
    }

    return compacted
  }).catch(($, e, next) => next(e))

  // Tool results the main thread keeps (carry), its errors, and background work it will wait on.
  on('tool.call', {}, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId !== undefined || ran.deny !== undefined) return ran
    try {
      const input = e as unknown as { command?: unknown; run_in_background?: unknown }
      const key = toolKey(String(e.tool), typeof input.command === 'string' ? input.command : undefined)
      if (ran.isError === true) S.pendingErrors += 1
      if (ran.isError === true) S.turnTally = { ...S.turnTally, errors: S.turnTally.errors + 1 }
      if (isPoll(key)) S.turnTally = { ...S.turnTally, polls: S.turnTally.polls + 1 }
      if ((key.startsWith('Bash:') || key.startsWith('PowerShell:')) && input.run_in_background === true) S.shells.push(await $.clock.now())
      if (String(e.tool) === 'Monitor') S.shells.push(await $.clock.now())
      const tokens = tokensOfText(ran.text ?? '')
      await update($, ledgerAtom, l => {
        if (l === null) return l
        let w = holdCarry(wasteOf(l), key, tokens)
        if (isPoll(key)) w = { ...w, polls: addTally(w.polls, 1, tokens, 0) }
        if (ran.isError === true) w = { ...w, errors: addTally(w.errors, 1, tokens, 0) }

        return { ...l, waste: w }
      })
      markDirty($)
    } catch (err) {
      log($, S.ctx, `tool: ${String(err)}`)
    }

    return ran
  }).catch(($, e, next) => next(e)) // an observer: the call goes on

  for (const command of BREAKERS) {
    on('command.run', { command }, async ($, e, next) => {
      if (!S.cfg.priceTags || !isPerson(e.origin)) return next(e)
      const choice = await priceTag($, command)
      if (choice === 'not now') return { text: `/${command} not run: the cache stays warm.` }
      if (choice === 'later') {
        S.pendingBreaker = { command, args: e.args }

        return { text: `/${command} runs after the next /clear.` }
      }

      return next(e)
    }).catch(($, e, next) => next(e))
  }

  on('command.run', { command: 'clear' }, async ($, e, next) => {
    const cleared = await next(e)
    const held = S.pendingBreaker
    S.pendingBreaker = undefined
    if (held !== undefined) $.clock.after(0, () => void guard($, S.ctx, 'after clear', () => $.command.run({ command: held.command, args: held.args })))

    return cleared
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'meter' }, async ($, e) => answerMeter($, e))

  on('command.run', { command: 'meter-report' }, async ($, e) => ({
    text: await writeReport($, e.args.trim() === '' ? undefined : e.args.trim()),
  }))

  // Beside the prompt: the cache clock over the next (or cold) call's price. A Client, so it ticks without a redraw.
  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => (await besideCell($, e)) ?? next(e)).catch(($, e, next) => next(e))

  // A tool row's weight chip from 5k tokens: what the result adds to every later call. No price on a tool row.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => withChip($, e, await next(e))).catch(($, e, next) => next(e))

  // Right-click on a reply: what the turn cost, precomputed from the ledger.
  on('ui.render', { component: 'ContextMenu', props: { row: { component: 'AssistantMessage' } } }, async ($, e, next) => (await costRow($, e)) ?? next(e)).catch(($, e, next) => next(e))

  // The spinner keeps the engine's word; the meter writes its suffix.
  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    const suffix = await spinnerSuffix($, e)

    return next(suffix === undefined ? e : { ...e, props: { ...e.props, suffix } })
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => meterPane($, e))

  on('ui.render', { component: 'Pane', requestId: WASTE_PANE }, async ($, e) => wastePane($, e))
}

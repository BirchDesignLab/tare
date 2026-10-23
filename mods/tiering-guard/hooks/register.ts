import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Mix } from '../types'
import { configOf, counted, decideSpawn, EMPTY_MIX, highEffortOf, lowered, refusedOne, statusText } from './policy'
import type { Config } from './policy'

const mixAtom = atom({ plugin: 'tiering-guard', key: 'mix' } as const, EMPTY_MIX)

let cfg: Config
let configError: string | undefined

const LOWER = 'Use high'
const REFUSE = 'Refuse'
const allowLabel = (level: string): string => `Run at ${level}`

// The mix only feeds the status entry: a failure here never blocks a spawn.
const bump = async ($: EngineInterface, fn: (m: Mix) => Mix): Promise<void> => {
  try {
    await update($, mixAtom, fn)
    $.ui.status(statusText(await read($, mixAtom)))
  } catch {
    // status only
  }
}

export const register: Register = (on, options) => {
  const parsed = configOf(options)
  cfg = parsed.cfg
  configError = parsed.error

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (configError !== undefined) $.ui.log(`tiering-guard: ${configError}`, { to: 'debug' })
    $.ui.status(statusText(await read($, mixAtom)))
    try {
      if ((await $.store.get('welcomed')) !== true) {
        await $.store.set('welcomed', true)
        $.ui.toast(
          // The engine puts the plugin's name in front of a toast. A terminal shows one line of it: keep it short.
          'on: a subagent with no model gets its type default; xhigh and max ask first.',
          { timeoutMs: 15_000 },
        )
      }
    } catch {
      // a welcome only
    }
    return started
  })

  on('agent.spawn', async ($, e, next) => {
    const d = decideSpawn(cfg, {
      subagentType: e.subagentType,
      ...(e.model === undefined ? {} : { model: e.model }),
      parentModel: e.parentModel,
      fork: e.fork,
      isResume: e.resume !== undefined,
    })
    if (d.kind === 'deny') {
      await bump($, refusedOne)
      return { deny: `tiering-guard: ${d.reason}` }
    }
    const spawned = await next(d.kind === 'default' ? { ...e, model: d.model } : e)
    if (spawned.deny === undefined && e.resume === undefined) {
      const model = spawned.model
      await bump($, m => counted(m, model, d.kind === 'default'))
    }
    return spawned
  }).catch(($, e, next) => {
    // Fail open: a broken guard must not stop every subagent. After next ran, its answer stands.
    if (next.called) throw new Error('tiering-guard: spawn hook failed after the spawn')
    $.ui.log('tiering-guard: spawn hook failed; dispatch passed unguarded', { to: 'debug' })
    return next(e)
  })

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const level = highEffortOf(e)
    if (level === null || cfg.highEffort === 'allow') return next(e)
    // The deny is what the model reads: it says who refused, so the model does not offer to retry what the user said no to.
    const refused = async (why: string) => {
      await bump($, refusedOne)
      return { deny: `tiering-guard: effort ${level} refused for "${e.description}": ${why}` }
    }
    if (cfg.highEffort === 'refuse') {
      return refused('the highEffort setting is refuse. Dispatch at effort high or lower.')
    }
    let answer: string | undefined
    try {
      // The safe pick first: Enter on the dialog lowers the effort rather than spending it.
      answer = await $.ui.ask(
        `tiering-guard: subagent "${e.description}" (${e.subagent_type ?? 'general-purpose'}) asks for effort ${level}, which spends several times the tokens of high. Run it at ${level}?`,
        { header: 'Effort', options: [LOWER, allowLabel(level), REFUSE] },
      )
    } catch {
      // dismissed, or nobody to ask (-p)
    }
    if (answer === allowLabel(level)) return next(e)
    if (answer === LOWER) return next(lowered(e))
    if (answer === REFUSE) {
      return refused('the user chose Refuse. Do not retry it at this effort; go on without it, or at effort high or lower if the task still needs it.')
    }
    if (answer !== undefined) return refused(`the user answered instead: "${answer}". Follow that.`)
    return refused('nobody answered the question (dismissed, or no one to ask). Dispatch at effort high or lower, or ask the user first.')
  }).catch(($, e, next) => {
    if (next.called) throw new Error('tiering-guard: effort hook failed after the call')
    $.ui.log('tiering-guard: effort hook failed; call passed unguarded', { to: 'debug' })
    return next(e)
  })
}

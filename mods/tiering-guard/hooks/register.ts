import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Mix } from '../types'
import { configOf, counted, decideSpawn, EMPTY_MIX, highEffortOf, lowered, refusedOne, statusText } from './policy'
import type { Config } from './policy'

const mixAtom = atom({ plugin: 'tiering-guard', key: 'mix' } as const, EMPTY_MIX)

let cfg: Config
let configError: string | undefined

const ALLOW = 'Run it'
const LOWER = 'Use high'
const REFUSE = 'Refuse'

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
    const refusal = {
      deny: `tiering-guard: effort ${level} refused for "${e.description}". Use effort high or lower, or ask the user to allow it.`,
    }
    if (cfg.highEffort === 'refuse') {
      await bump($, refusedOne)
      return refusal
    }
    let answer = REFUSE
    try {
      answer = await $.ui.ask(
        `Subagent "${e.description}" asks for effort ${level} (${e.subagent_type ?? 'general-purpose'}). Run it?`,
        { header: 'Effort', options: [ALLOW, LOWER, REFUSE] },
      )
    } catch {
      // dismissed, or nobody to ask (-p): refuse
    }
    if (answer === ALLOW) return next(e)
    if (answer === LOWER) return next(lowered(e))
    await bump($, refusedOne)
    return refusal
  }).catch(($, e, next) => {
    if (next.called) throw new Error('tiering-guard: effort hook failed after the call')
    $.ui.log('tiering-guard: effort hook failed; call passed unguarded', { to: 'debug' })
    return next(e)
  })
}

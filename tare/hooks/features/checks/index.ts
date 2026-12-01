// checks: after an Edit or Write on a file one of the person's globs matches, run the command they set for it and put a
// failure's last lines in front of the model in the same turn. Inert until `edit` is set; nothing is ever detected.
// Main thread only: a subagent's edits are left to the subagent and to the person's own checks.
// Every path fails open: whatever goes wrong here, the edit's own result reaches the model unchanged.
// The done gate, which runs a command when a turn that edited ends, is done.ts.

import type { EngineInterface, ToolCallResult } from 'claude-code'

import type { Ctx, Feature } from '../../shared/feature'
import { log } from '../../shared/guard'
import { argvFor, caseless, configOf, globMatch, relativeTo, shown } from './config'
import { registerDone } from './done'
import type { Config, Rule } from './config'
import { runCheck } from './run'

type Engine = EngineInterface
type Ran = ToolCallResult

/** Lines of a failing check's output the model gets. */
const TAIL_LINES = 20

let cfg: Config = configOf({})
let who: Ctx | string = 'checks'
/** The session's folder, from session.start: where checks run, and the only place {file} may point. */
let root: string | undefined
/** Commands whose timeout or failure to start was told this session: one line each, once. */
const told = new Set<string>()

/** The note for one check's outcome, or undefined when the model needs none. */
function noteOf(rule: Rule, rel: string, outcome: Awaited<ReturnType<typeof runCheck>>): string | undefined {
  const cmd = shown(rule.argv)
  if (outcome.kind === 'pass') return undefined
  if (outcome.kind === 'fail') {
    const body = outcome.tail === '' ? '(no output)' : outcome.tail
    return `checks: \`${cmd}\` exited ${outcome.exitCode} after this edit to ${rel}. Its last ${TAIL_LINES} lines:\n${body}`
  }
  const key = JSON.stringify(rule.argv)
  if (told.has(key)) return undefined
  told.add(key)
  if (outcome.kind === 'timeout') {
    return `checks: \`${cmd}\` timed out after ${Math.round(cfg.timeoutMs / 1000)} s; the edit stands (checksEditTimeoutSeconds sets the limit; said once this session).`
  }
  return `checks: \`${cmd}\` could not start (${outcome.why}); the edit stands (fix the command in checksEdit; said once this session).`
}

/** Runs every rule whose glob matches the edited file, in the order set, and returns the notes for the model. */
async function checkFile($: Engine, file: string): Promise<string[]> {
  const base = root ?? (await $.session.cwd())
  const rel = relativeTo(base, file)
  if (rel === undefined) {
    if (cfg.rules.some(r => globMatch(r.glob, file, caseless(base)))) log($, who, `not checked, outside ${base}: ${file}`)
    return []
  }
  const nocase = caseless(base)
  const notes: string[] = []
  for (const rule of cfg.rules) {
    if (!globMatch(rule.glob, rel, nocase)) continue
    const outcome = await runCheck($, argvFor(rule.argv, file), base, cfg.timeoutMs, TAIL_LINES)
    if (outcome.kind !== 'pass') log($, who, `${shown(rule.argv)} on ${rel}: ${outcome.kind}`)
    const note = noteOf(rule, rel, outcome)
    if (note !== undefined) notes.push(note)
  }
  return notes
}

/** After the edit ran: its result as it came, plus a note per check that has something to say. Never throws. */
async function afterEdit($: Engine, e: { file_path: string; agentId?: string }, ran: Ran): Promise<Ran> {
  if (cfg.rules.length === 0 || e.agentId !== undefined) return ran
  if (ran.deny !== undefined || ran.isError === true || typeof e.file_path !== 'string') return ran
  try {
    const notes = await checkFile($, e.file_path)
    if (notes.length === 0) return ran
    return { ...ran, context: [...(ran.context ?? []), ...notes] } as Ran
  } catch (err) {
    try {
      log($, who, `check failed, edit result passed on: ${String(err)}`)
    } catch {
      // nothing more to do
    }
    return ran
  }
}

export const register: Feature = (on, options, ctx) => {
  cfg = configOf(options)
  who = ctx
  root = undefined

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    root = typeof e.cwd === 'string' && e.cwd !== '' ? e.cwd : undefined
    told.clear()
    if (cfg.error !== undefined) {
      try {
        $.ui.toast(`checks: the checksEdit setting ${cfg.error}; no check runs until it is fixed.`, { timeoutMs: 10_000 })
      } catch {
        // a toast is a courtesy
      }
    }
    return started
  })

  on('session.end', {}, async ($, e, next) => {
    // A clear goes on under a new session id with no session.start: its timeouts are told again.
    if (e.reason === 'clear') told.clear()
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => afterEdit($, e, await next(e))).catch(($, e, next) => {
    // Fail open. After next ran, its answer stands with the engine; nothing here can change it.
    if (next.called) throw new Error('checks: Edit hook failed after the call')
    return next(e)
  })

  on('tool.call', { tool: 'Write' }, async ($, e, next) => afterEdit($, e, await next(e))).catch(($, e, next) => {
    if (next.called) throw new Error('checks: Write hook failed after the call')
    return next(e)
  })

  // The done gate (done.ts): its own hooks, none while `done` is empty.
  registerDone(on, options, ctx)
}

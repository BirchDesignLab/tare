// checks' done gate: when a main-thread turn that edited a file ends with an answer, run the command the person set
// (`done`). A pass is a toast. A failure starts one follow-up turn with the output's last lines, at most `doneRetries`
// such turns per prompt the person typed, counted across the follow-ups themselves. Inert until `done` is set.
// Loop safety is the point: the gate's own prompt never resets the count; an interrupted, failed or refused turn, a
// question to the person, a subagent's turn, a timeout and a command that cannot start never start a turn; one run at
// a time. Every guard fails open: whatever goes wrong here, the turn ends as it would have.

import type { EngineInterface, On, PluginOptions } from 'claude-code'

import type { Ctx } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { shown } from './config'
import { runCheck } from './run'

type Engine = EngineInterface

/** Lines of a failing run's output the follow-up turn carries. */
const TAIL_LINES = 40
const DEFAULT_TIMEOUT_S = 120
const MAX_TIMEOUT_S = 600
const DEFAULT_RETRIES = 1
const MAX_RETRIES = 5
/** The follow-up prompt's first words: how the gate knows its own prompt if the text it held is gone. */
const MARK = 'checks (done gate):'
/** The person typed it: the terminal's prompt box, a remote client, the desktop app (an SDK host). As handoff's loop. */
const PEOPLE = new Set(['composer', 'bridge', 'sdk'])
const EDITS = new Set(['Edit', 'Write', 'NotebookEdit'])

export type DoneConfig = { argv?: readonly string[]; error?: string; timeoutMs: number; retries: number }

/** The done setting: a JSON array of strings, the program first. Empty is inert; anything else is an error. */
export const parseDone = (text: unknown): { argv?: string[]; error?: string } => {
  if (typeof text !== 'string' || text.trim() === '') return {}
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { error: 'is not JSON (write it as ["npm", "test"])' }
  }
  const ok = Array.isArray(value) && value.length > 0 && value.every(a => typeof a === 'string') && (value[0] as string).trim() !== ''
  return ok ? { argv: value as string[] } : { error: 'must be a JSON array of strings, the program first' }
}

/** The gate's options, by their bare names, defaults filled in. */
export const doneConfigOf = (options: Readonly<Record<string, unknown>>): DoneConfig => {
  const t = options.doneTimeoutSeconds
  const seconds = typeof t === 'number' && Number.isFinite(t) && t > 0 ? Math.min(MAX_TIMEOUT_S, Math.max(1, t)) : DEFAULT_TIMEOUT_S
  const r = options.doneRetries
  const retries = typeof r === 'number' && Number.isFinite(r) && r >= 0 ? Math.min(MAX_RETRIES, Math.floor(r)) : DEFAULT_RETRIES
  return { ...parseDone(options.done), timeoutMs: Math.round(seconds * 1000), retries }
}

/**
 * Does the answer end by asking the person something? The engine says only that the model answered, so this reads
 * the answer's last line: one ending in a question mark (markdown and quotes after it ignored) waits on the person.
 */
export const asksPerson = (answer: string): boolean => {
  const last = answer.trimEnd().split(/\r?\n/).pop() ?? ''
  return /\?[\s*_`'")\]]*$/.test(last)
}

/** The follow-up turn's prompt. */
export const followUpText = (argv: readonly string[], exitCode: number, tail: string, retries: number): string =>
  `${MARK} the work was reported done, but \`${shown(argv)}\` fails (exit ${exitCode}). Its last ${TAIL_LINES} lines:\n` +
  `${tail === '' ? '(no output)' : tail}\n\n` +
  'Fix what it reports and finish. If it cannot be fixed here, say so in a line and stop. ' +
  `(The checks done gate starts at most ${retries} such turn${retries === 1 ? '' : 's'} per prompt the person types.)`

let cfg: DoneConfig = doneConfigOf({})
let who: Ctx | string = 'checks'
let root: string | undefined
/** The main turn under way edited or wrote a file (a successful Edit, Write or NotebookEdit on the main thread). */
let edited = false
/** A main turn is under way. */
let busy = false
/** Bumps on every prompt the person types. */
let typedGen = 0
/** Follow-up turns started since the person last typed. */
let used = 0
/** "Still fails" was said for this typed prompt. */
let toldStill = false
/** A run of the gate is in flight, from the turn's end until its follow-up prompt (if any) is submitted. */
let running = false
/** The follow-up prompt the gate submitted, until its prompt.submit is seen. */
let gateText: string | undefined
let ended = false
/** Outcomes said once per session: `timeout`, `nostart`. */
const told = new Set<string>()

function toast($: Engine, text: string): void {
  try {
    $.ui.toast(text, { timeoutMs: 10_000 })
  } catch {
    // a toast is a courtesy
  }
}

/** One run of the gate, after a turn's end. Clears `running` however it ends. */
async function gate($: Engine): Promise<void> {
  try {
    const argv = cfg.argv
    if (argv === undefined) return
    const gen = typedGen
    const cmd = shown(argv)
    const outcome = await runCheck($, argv, root ?? (await $.session.cwd()), cfg.timeoutMs, TAIL_LINES)
    if (outcome.kind !== 'pass') log($, who, `done gate: ${cmd}: ${outcome.kind}`)
    if (outcome.kind === 'pass') return toast($, `checks: \`${cmd}\` passed.`)
    if (outcome.kind === 'timeout' || outcome.kind === 'nostart') {
      if (told.has(outcome.kind)) return
      told.add(outcome.kind)
      return toast(
        $,
        outcome.kind === 'timeout'
          ? `checks: \`${cmd}\` timed out after ${Math.round(cfg.timeoutMs / 1000)} s; the done gate starts no turn for it (checksDoneTimeoutSeconds sets the limit; said once this session).`
          : `checks: \`${cmd}\` could not start (${outcome.why}); fix checksDone (said once this session).`,
      )
    }
    if (ended) return
    if (gen !== typedGen || busy) {
      return toast($, `checks: \`${cmd}\` failed (exit ${outcome.exitCode}); a turn started meanwhile, so no follow-up.`)
    }
    if (used >= cfg.retries) {
      if (toldStill) return
      toldStill = true
      return toast(
        $,
        cfg.retries === 0
          ? `checks: \`${cmd}\` fails (exit ${outcome.exitCode}); no follow-up turn (checksDoneRetries is 0).`
          : `checks: \`${cmd}\` still fails (exit ${outcome.exitCode}) after ${cfg.retries} follow-up turn${cfg.retries === 1 ? '' : 's'}; over to you.`,
      )
    }
    used += 1
    const text = followUpText(argv, outcome.exitCode, outcome.tail, cfg.retries)
    gateText = text
    toast($, `checks: \`${cmd}\` failed (exit ${outcome.exitCode}); follow-up turn ${used} of ${cfg.retries} started (it costs tokens you did not type).`)
    const r = await $.prompt.submit({ text })
    if ('drop' in r && r.drop !== undefined) log($, who, `done gate: follow-up dropped: ${String(r.drop)}`)
  } finally {
    running = false
  }
}

/** Registers the gate's hooks; with `done` empty it registers none. */
export function registerDone(on: On, options: PluginOptions, ctx: Ctx): void {
  cfg = doneConfigOf(options)
  who = ctx
  root = undefined
  if (cfg.argv === undefined && cfg.error === undefined) return

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    root = typeof e.cwd === 'string' && e.cwd !== '' ? e.cwd : undefined
    edited = busy = running = ended = toldStill = false
    used = 0
    gateText = undefined
    told.clear()
    if (cfg.error !== undefined) toast($, `checks: the checksDone setting ${cfg.error}; the done gate runs nothing until it is fixed.`)
    return started
  })

  if (cfg.argv === undefined) return

  on('session.end', {}, async ($, e, next) => {
    if (e.reason === 'clear') told.clear()
    else ended = true
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', {}, async ($, e, next) => {
    const text = typeof e.text === 'string' ? e.text : ''
    const ours = (gateText !== undefined && text === gateText) || (e.origin?.kind === 'plugin' && text.startsWith(MARK))
    if (ours) gateText = undefined
    else if (PEOPLE.has(String(e.origin?.kind)) && e.isMeta !== true) {
      typedGen += 1
      used = 0
      toldStill = false
    }
    return next(e)
  }).catch(($, e, next) => {
    // A failure here must never drop the prompt.
    if (next.called) throw new Error('checks: done prompt hook failed after the prompt entered')
    return next(e)
  })

  on('turn.start', {}, async ($, e, next) => {
    if (e.agentId === undefined) {
      busy = true
      edited = false
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', {}, async ($, e, next) => {
    const ran = await next(e)
    try {
      if (e.agentId === undefined && EDITS.has(e.tool) && ran.deny === undefined && ran.isError !== true) edited = true
    } catch {
      // fails open
    }
    return ran
  }).catch(($, e, next) => {
    if (next.called) throw new Error('checks: done edit tracker failed after the call')
    return next(e)
  })

  on('turn.complete', {}, async ($, e, next) => {
    const done = await next(e)
    try {
      if (e.agentId !== undefined) return done
      busy = false
      const did = edited
      edited = false
      if (!did || e.reason !== 'answer' || e.isAborted === true || running) return done
      if (asksPerson(typeof e.answer === 'string' ? e.answer : '')) return done
      running = true
      $.clock.after(0, () => void guard($, who, 'done gate', () => gate($)))
    } catch (err) {
      running = false
      log($, who, `done gate: turn end: ${String(err)}`)
    }
    return done
  }).catch(($, e, next) => {
    if (next.called) throw new Error('checks: done turn hook failed after the turn ended')
    return next(e)
  })
}

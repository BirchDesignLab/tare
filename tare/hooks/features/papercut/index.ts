// papercut: edit rescue, shell guards, the loop breaker, and its waste `hints` part (hints.ts); all of them only add
// notes to tool results or refuse a call. Hints register first, so they stay outermost and see a call papercut refuses.

import type { EngineInterface, ToolCallInput, ToolCallResult } from 'claude-code'

import type { Ctx, Feature } from '../../shared/feature'
import { emit } from '../../shared/feedback'
import { log } from '../../shared/guard'
import { rescueEdit } from './edit'
import { ownEditKey, ownEdits, registerHints } from './hints'
import { configOf, due, isDecision, powershellEdition, ps51Applies, signature, Tally } from './policy'
import type { Config, PsEdition } from './policy'
import { gitMessage, gitNeedingRepo, hasBypass, lengthMessage, powershell7Syntax, powershellMessage, quoteMessage, scanBash } from './shell'

type Engine = EngineInterface
type Ran = ToolCallResult

let cfg: Config
let who: Ctx
let mainTurn: string | undefined
const tally = new Tally()
/** Edits being retried right now, so the retry's own call is not rescued again. */
const retrying = new Set<string>()
/** Is this directory inside a git repository: the answer and when it was asked. */
const repos = new Map<string, { inside: boolean; at: number }>()
const REPO_TTL_MS = 30_000

/** Where the session runs: Windows or not, and the PowerShell tool's edition. Read once per load. */
type Host = { windows: boolean; ps: PsEdition | undefined }
let host: Promise<Host> | undefined

const hostOf = ($: Engine): Promise<Host> =>
  (host ??= (async () => {
    let windows = false
    let ps: PsEdition | undefined
    try {
      // Windows sets OS=Windows_NT for every process. ($.session.info().platform says the same, but engines before
      // 2.1.330 refuse to load a module that calls it.)
      windows = (await $.env.get('OS')) === 'Windows_NT'
    } catch {
      windows = false
    }
    try {
      ps = powershellEdition((await $.tool.list()).find(t => t.name === 'PowerShell')?.description)
    } catch {
      ps = undefined
    }
    return { windows, ps }
  })())

const insideRepo = async ($: Engine, cwd: string): Promise<boolean> => {
  const known = repos.get(cwd)
  if (known !== undefined && Date.now() - known.at < REPO_TTL_MS) return known.inside
  let inside = true
  try {
    const r = await $.process.run(['git', 'rev-parse', '--git-dir'], { cwd, timeoutMs: 5000 })
    // Only git's own word counts: a missing git or an ownership complaint is not "outside".
    inside = !(r.exitCode !== 0 && /not a git repository/i.test(r.stderr))
  } catch {
    inside = true
  }
  repos.set(cwd, { inside, at: Date.now() })
  return inside
}

/** Why this call should not run, and the rule's slug for the feedback record, or undefined. Runs before the tool. */
const refusalFor = async ($: Engine, e: ToolCallInput): Promise<{ rule: string; message: string } | undefined> => {
  if (e.tool === 'Bash') {
    if (hasBypass(e.command)) return undefined
    if (cfg.bashMaxChars > 0 && e.command.length > cfg.bashMaxChars && (await hostOf($)).windows) {
      return { rule: 'bash-length', message: lengthMessage(e.command.length, cfg.bashMaxChars) }
    }
    const scan = scanBash(e.command)
    if (cfg.bashQuotes && scan.kind === 'open') return { rule: 'bash-quotes', message: quoteMessage(scan) }
    if (cfg.gitRepo) {
      const sub = gitNeedingRepo(scan.code)
      if (sub !== undefined) {
        const cwd = await $.session.cwd()
        if (!(await insideRepo($, cwd))) return { rule: 'git-repo', message: gitMessage(sub, cwd) }
      }
    }
  } else if (e.tool === 'PowerShell') {
    if (hasBypass(e.command)) return undefined
    if (cfg.powershell51) {
      const slip = powershell7Syntax(e.command)
      if (slip !== undefined) {
        const h = await hostOf($)
        if (ps51Applies(cfg.powershellEdition, h.ps, h.windows)) return { rule: 'powershell-51', message: powershellMessage(slip) }
      }
    }
    if (cfg.gitRepo) {
      const sub = gitNeedingRepo(e.command.replace(/(["'])(?:(?!\1).)*\1/g, '_'))
      if (sub !== undefined) {
        const cwd = await $.session.cwd()
        if (!(await insideRepo($, cwd))) return { rule: 'git-repo', message: gitMessage(sub, cwd) }
      }
    }
  }
  return undefined
}

/** An Edit the engine could not place: retry once where the file differs only in line endings or whitespace. */
const rescued = async ($: Engine, e: ToolCallInput, ran: Ran): Promise<Ran> => {
  if (e.tool !== 'Edit' || !cfg.editRescue || ran.deny !== undefined || ran.isError !== true) return ran
  if (e.replace_all === true || !/String to replace not found/i.test(ran.text ?? '')) return ran
  const key = `${e.file_path}\0${e.old_string}`
  if (retrying.has(key)) return ran
  retrying.add(key)
  let own: string | undefined
  try {
    const file = await $.fs.read(e.file_path)
    const r = rescueEdit(file, e.old_string, e.new_string, e.file_path)
    if (!r.found) return ran
    own = ownEditKey(e.file_path, r.fix.oldString)
    ownEdits.add(own)
    const retry = await $.tool.call({
      tool: 'Edit',
      file_path: e.file_path,
      old_string: r.fix.oldString,
      new_string: r.fix.newString,
    })
    if (retry.deny !== undefined || retry.isError === true) return ran
    log($, who, `Edit rescued in ${e.file_path} (${r.fix.relaxed})`)
    await emit($, who, { signature: 'papercut:edit-rescue', detail: { relaxed: r.fix.relaxed.replace(/\s+/g, '-') } })
    return { result: retry.result, context: [...(retry.context ?? []), `papercut: ${r.fix.note}`] } as Ran
  } catch {
    return ran
  } finally {
    retrying.delete(key)
    if (own !== undefined) ownEdits.delete(own)
  }
}

/** Counts this call's error; on the limit-th repeat adds a hint or ends the turn. */
const watched = async ($: Engine, e: ToolCallInput, ran: Ran): Promise<Ran> => {
  if (cfg.loop === 'off') return ran
  const text = ran.deny ?? (ran.isError === true ? ran.text : undefined)
  if (text === undefined || text.trim() === '' || isDecision(text)) return ran
  const sig = signature(e.tool, text)
  const n = tally.hit(e.agentId ?? 'main', sig)
  if (!due(n, cfg.loopLimit)) return ran
  log($, who, `loop: ${n} x ${sig}`)
  await emit($, who, { signature: 'papercut:loop-breaker', detail: { repeats: n, stopped: cfg.loop === 'stop' && e.agentId === undefined && mainTurn !== undefined } })
  const hint = `papercut: this same error has come back ${n} times in this turn. Repeating the call will not change it: try a different approach, or stop and tell the user what is blocking.`
  if (cfg.loop === 'stop' && e.agentId === undefined && mainTurn !== undefined) {
    $.ui.toast(`stopped the turn: the same ${e.tool} error ${n} times (${sig.slice(e.tool.length + 2, e.tool.length + 62)}). To allow repeats, set loopBreaker to hint or raise loopLimit.`, { timeoutMs: 20_000 })
    try {
      await $.turn.abort({ turnId: mainTurn })
    } catch {
      // the turn already ended
    }
  }
  if (ran.deny !== undefined) return { deny: `${ran.deny} ${hint}` }
  return { ...ran, context: [...(ran.context ?? []), hint] } as Ran
}

export const register: Feature = (on, options, ctx) => {
  cfg = configOf(options)
  who = ctx
  host = undefined

  // The waste hints: their own switch; the rest of their settings are read only when on.
  if (options.hints !== false) registerHints(on, options, ctx)

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    host = undefined
    try {
      // Windows Python prints with the console's code page (cp1252) and fails on non-ASCII; elsewhere it is UTF-8.
      if (cfg.pythonEncoding && (await hostOf($)).windows && (await $.env.get('PYTHONIOENCODING')) === undefined) {
        await $.env.set('PYTHONIOENCODING', 'utf-8')
      }
    } catch {
      // a convenience only
    }
    return started
  })

  on('turn.start', {}, ($, e, next) => {
    if (e.agentId === undefined) {
      mainTurn = e.turnId
      tally.reset()
    } else {
      tally.reset(e.agentId)
    }
    return next(e)
  })

  on('tool.call', {}, async ($, e, next) => {
    let refusal: { rule: string; message: string } | undefined
    try {
      refusal = await refusalFor($, e)
    } catch {
      refusal = undefined
    }
    if (refusal !== undefined) {
      log($, who, `refused ${e.tool}: ${refusal.message.slice(0, 80)}`)
      await emit($, who, { signature: `papercut:${refusal.rule}` })
      return watched($, e, { deny: `papercut: ${refusal.message}` } as Ran)
    }
    const ran = await rescued($, e, await next(e))
    return watched($, e, ran)
  }).catch(($, e, next) => {
    // Fail open: a broken guard must not stop every tool call. After next ran, its answer stands.
    if (next.called) throw new Error('papercut: tool hook failed after the call')
    log($, who, 'tool hook failed; call passed unguarded')
    return next(e)
  })
}

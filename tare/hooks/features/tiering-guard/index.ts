// tiering-guard: subagent model and effort guard. A dispatch with no model is routed
// by a Haiku classification of its task (or gets its type's default, or is refused); a fan-out at xhigh or max asks
// first with its price; the tiered agent types (tare:<tier>) are registered while the feature is on.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Ctx, Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { modelFamily } from '../../shared/prices'
import { status } from '../../shared/status'
import { AGENTS } from './agents'
import { asksFirst, configOf, counted, decideSpawn, EMPTY_MIX, highEffortOf, lowered, refusedOne, statusText } from './policy'
import type { Config } from './policy'
import { askedTag, classifyText, DEEP, fanOutText, KINDS, launchText, routeFor, routeText, scanScript, scriptAtHigh, Stagger, tag } from './route'
import type { Effort, Kind } from './route'
import type { Mix } from './state'

const mixAtom = atom({ plugin: 'tare', key: 'mix' } as const, EMPTY_MIX)

let cfg: Config
let configError: string | undefined

// Per process, rebuilt on reload: routed efforts by agent id, explicit efforts by Agent call, Agent calls per step.
const efforts = new Map<string, Effort>()
const explicitEffort = new Map<string, string>()
const siblings = new Map<string, number>()
const lastSaid = new Map<string, number>()
const stagger = new Stagger()

const remember = <K, V>(map: Map<K, V>, k: K, v: V): void => {
  map.set(k, v)
  if (map.size > 500) map.delete(map.keys().next().value as K)
}

const LOWER = 'Use high'
const REFUSE = 'Refuse'
const allowLabel = (level: string): string => `Run at ${level}`

// The mix only feeds the status segment: a failure here never blocks a spawn.
async function bump($: EngineInterface, who: Ctx, fn: (m: Mix) => Mix): Promise<void> {
  try {
    await update($, mixAtom, fn)
    status($, who, statusText(await read($, mixAtom)))
  } catch {
    // status only
  }
}

/**
 * The route, said when the agent is launched (its row says it too, but a row is read after the fact). A fan-out
 * says it once for the lot.
 */
async function sayLaunch($: EngineInterface, parent: string, text: string): Promise<void> {
  try {
    const n = siblings.get(parent) ?? 1
    if (n <= 2) {
      $.ui.toast(text, { timeoutMs: 6_000 })
      return
    }
    const now = await $.clock.now()
    if (now - (lastSaid.get(parent) ?? Number.NEGATIVE_INFINITY) < 3_000) return
    remember(lastSaid, parent, now)
    $.ui.toast(`${n} subagents launched on routed models; each row says its route`, { timeoutMs: 6_000 })
  } catch {
    // a notice only
  }
}

/** The effort dialog itself: the pick's label or typed text, undefined when dismissed or nobody could be asked. */
async function effortDialog($: EngineInterface, what: string, level: string, cost: string): Promise<string | undefined> {
  try {
    // The safe pick first: Enter on the dialog lowers the effort rather than spending it.
    return await $.ui.ask(
      `tiering-guard: ${what} asks for effort ${level}, which spends several times the tokens of high (${cost}). Run it at ${level}?`,
      { header: 'Effort', options: [LOWER, allowLabel(level), REFUSE] },
    )
  } catch {
    // dismissed, or nobody to ask (-p)
    return undefined
  }
}

/** The ask for xhigh or max, with the fan-out's price; resolves run, lower, or the deny's reason. */
async function askEffort(
  $: EngineInterface,
  what: string,
  level: string,
  cost: string,
): Promise<{ kind: 'run' } | { kind: 'lower' } | { kind: 'deny'; why: string }> {
  if (cfg.highEffort === 'refuse') return { kind: 'deny', why: 'the highEffort setting is refuse. Dispatch at effort high or lower.' }
  const answer = await effortDialog($, what, level, cost)
  if (answer === allowLabel(level)) return { kind: 'run' }
  if (answer === LOWER) return { kind: 'lower' }
  if (answer === REFUSE) {
    return {
      kind: 'deny',
      why: 'the user chose Refuse. Do not retry it at this effort; go on without it, or at effort high or lower if the task still needs it.',
    }
  }
  if (answer !== undefined) return { kind: 'deny', why: `the user answered instead: "${answer}". Follow that.` }
  return {
    kind: 'deny',
    why: 'nobody answered the question (dismissed, or no one to ask). Dispatch at effort high or lower, or ask the user first.',
  }
}

export const DEMO_IDS = ['dialog'] as const
const demoList = (): string => `demo ids: ${DEMO_IDS.join(', ')}. /tiering demo off clears.`
// Bumped by `demo off`, so a pick on a dialog left open after it is not toasted.
let demoRun = 0

/** What a pick on the demo dialog would have done; nothing is dispatched. */
const demoPick = (pick: string | undefined, level: string): string => {
  if (pick === allowLabel(level)) return `demo: would run it at ${level}`
  if (pick === LOWER) return 'demo: would run it at high'
  if (pick === REFUSE) return 'demo: would refuse it'
  if (pick === undefined) return 'demo: dialog dismissed, it would be refused'
  return `demo: would follow your answer: "${pick}"`
}

/**
 * `/tiering demo dialog`: the real effort dialog with a sample fan-out price. The ask runs after the command
 * returns (a command hook is one the caller waits on), and the pick is toasted; nothing is dispatched.
 */
function demoDialog($: EngineInterface): string {
  const run = demoRun
  $.clock.after(0, () => {
    effortDialog($, 'a demo dispatch (demo)', 'xhigh', fanOutText(3, 'opus'))
      .then(pick => (run === demoRun ? $.ui.toast(demoPick(pick, 'xhigh')) : undefined))
      .catch(() => undefined)
  })
  return 'demo: the xhigh dialog is up, nothing is dispatched (the pick is toasted).'
}

/** The nine tiered types (tare:<tier>), each on its own: one the engine refuses does not keep the rest out. */
async function registerAgents($: EngineInterface, who: Ctx): Promise<void> {
  for (const spec of AGENTS) await guard($, who, `agent type ${spec.name}`, () => $.agent.register(spec))
}

const settingsText = (c: Config): string =>
  [
    `noModel ${c.noModel} · highEffort ${c.highEffort}${c.highEffort === 'ask' ? ` from ${c.fanOutAsk} agents` : ''} · blockFable ${c.blockFable ? 'on' : 'off'}`,
    `router ${c.router ? 'on' : 'off'} · stagger ${c.stagger ? 'on' : 'off'}`,
  ].join('\n')

/** A stream passed through whole, `first` called at its first chunk (the request's prefix is written by then). */
async function* tapFirst<C, R>(src: AsyncGenerator<C, R>, first: () => void): AsyncGenerator<C, R> {
  let seen = false
  for (;;) {
    const s = await src.next()
    if (s.done === true) return s.value
    if (!seen) {
      seen = true
      first()
    }
    yield s.value
  }
}

/** What `/tiering` answers. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerTiering($: EngineInterface, e: { args: string }) {
  const [sub = '', id = ''] = e.args.trim().split(/\s+/)
  if (sub === 'demo') {
    if (id === 'off') {
      demoRun += 1
      return { text: 'demo cleared.' }
    }
    if (id === 'dialog') return { text: demoDialog($) }
    return { text: demoList() }
  }
  const mix = statusText(await read($, mixAtom))

  return { text: `${mix ?? 'no subagents dispatched yet'}\n${settingsText(cfg)}` }
}

export const register: Feature = (on, options, ctx) => {
  const parsed = configOf(options)
  cfg = parsed.cfg
  configError = parsed.error

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    try {
      await $.command.register({
        name: 'tiering',
        description: "tiering-guard: this session's subagent mix and settings; demo dialog",
        argumentHint: '[demo dialog | demo off]',
      })
    } catch {
      // a command only
    }
    await registerAgents($, ctx)
    if (configError !== undefined) log($, ctx, configError)
    status($, ctx, statusText(await read($, mixAtom)))
    return started
  })

  on('command.run', { command: 'tiering' }, async ($, e) => answerTiering($, e))

  on('agent.spawn', {}, async ($, e, next) => {
    const d = decideSpawn(cfg, {
      subagentType: e.subagentType,
      ...(e.model === undefined ? {} : { model: e.model }),
      parentModel: e.parentModel,
      fork: e.fork,
      isResume: e.resume !== undefined,
    })
    if (d.kind === 'deny') {
      await bump($, ctx, refusedOne)
      return { deny: `tiering-guard: ${d.reason}` }
    }

    let out = d.kind === 'default' ? { ...e, model: d.model } : e
    let how: 'given' | 'defaulted' | 'routed' = d.kind === 'default' ? 'defaulted' : 'given'
    let effort: Effort | undefined
    let said = d.kind === 'default' ? launchText(e.description, d.model, 'type default') : undefined
    // The router: a Haiku classification of the task picks model and effort; it fails back to the type default.
    // An effort the caller gave of high or more already says the task is deep: no classification, the judgment model.
    if (d.kind === 'default' && cfg.router && e.workflow === undefined && e.isTeammate === undefined) {
      try {
        const asked = explicitEffort.get(e.tool_use_id)
        const deep = asked !== undefined && DEEP.includes(asked)
        const kind: Kind | undefined = deep
          ? 'judgment'
          : ((await $.model.classify(classifyText(e.description, e.prompt), KINDS, { model: 'haiku' })) as Kind | undefined)
        const r = kind === undefined ? undefined : routeFor(cfg.routes, kind, e.subagentType, cfg.blockFable)
        if (kind !== undefined && r !== undefined) {
          const label = asked !== undefined && deep ? askedTag(asked, r.route, r.capped) : tag(kind, r.route, r.capped)
          out = { ...e, model: r.route.model, description: `${e.description} ${label}` }
          how = 'routed'
          // The caller's own effort always stands; only a dispatch that gave none takes the route's.
          effort = asked !== undefined ? undefined : r.route.effort
          said = launchText(
            e.description,
            asked !== undefined ? `${r.route.model} ${asked}` : routeText(r.route),
            `${deep ? `effort ${asked} asked` : kind}${r.capped ? ', read-only cap' : ''}`,
          )
        }
      } catch {
        log($, ctx, 'classification failed; type default used')
      }
    }
    if (said !== undefined) await sayLaunch($, e.parentAgentId ?? 'main', said)

    // The stagger: a sibling of the same parent, type and model waits for the first one's prefix.
    let lead: ReturnType<Stagger['join']> | undefined
    if (cfg.stagger && !e.fork && e.resume === undefined && e.workflow === undefined) {
      const key = `${e.parentAgentId ?? 'main'}|${out.subagentType}|${out.model ?? `parent:${e.parentModel}`}`
      lead = stagger.join(key, await $.clock.now())
      if (lead.role === 'follow') {
        const stop = new AbortController()
        const quit = (): void => stop.abort()
        next.signal.addEventListener('abort', quit)
        await Promise.race([lead.opened, $.clock.sleep(lead.waitMs, { signal: stop.signal })]).catch(() => {})
        next.signal.removeEventListener('abort', quit)
        stop.abort()
      }
    }

    const spawned = await next(out)
    if (lead?.role === 'lead') stagger.led(lead.group, spawned.deny === undefined ? spawned.agentId : undefined)
    if (spawned.deny === undefined && e.resume === undefined) {
      if (effort !== undefined && spawned.agentId !== undefined) remember(efforts, spawned.agentId, effort)
      const model = spawned.model
      await bump($, ctx, m => counted(m, model, how))
    }
    return spawned
  }).catch(($, e, next) => {
    // Fail open: a broken guard must not stop every subagent. After next ran, its answer stands.
    if (next.called) throw new Error('tiering-guard: spawn hook failed after the spawn')
    log($, ctx, 'spawn hook failed; dispatch passed unguarded')
    return next(e)
  })

  // A routed agent's effort is set on each of its requests; a stagger leader's first chunk releases its followers;
  // each step's Agent calls are counted for the fan-out price.
  on('turn.step', {}, async function* ($, e, next) {
    const effort = e.agentId === undefined ? undefined : efforts.get(e.agentId)
    const step = effort !== undefined && e.effort !== undefined && e.effort !== effort ? { ...e, effort } : e
    const id = e.agentId
    let result
    if (id !== undefined && stagger.isLeader(id)) {
      result = yield* tapFirst(next(step), () => stagger.opened(id))
      stagger.opened(id)
    } else {
      result = yield* next(step)
    }
    remember(siblings, e.agentId ?? 'main', result.toolUses.filter(u => u.name === 'Agent').length)
    return result
  })

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (e.effort !== undefined) remember(explicitEffort, e.tool_use_id, e.effort)
    const level = highEffortOf(e)
    const n = Math.max(1, siblings.get(e.agentId ?? 'main') ?? 1)
    // One deep agent runs as asked. What stops for an answer is a fan-out: this many Agent calls in one step.
    if (level === null || !asksFirst(cfg, n)) return next(e)
    const model = e.model ?? modelFamily(e.subagent_type ?? '') ?? 'sonnet'
    const a = await askEffort($, `subagent "${e.description}" (${e.subagent_type ?? 'general-purpose'})`, level, fanOutText(n, model))
    if (a.kind === 'run') return next(e)
    if (a.kind === 'lower') return next(lowered(e))
    // The deny is what the model reads: it says who refused, so the model does not offer to retry what the user said no to.
    await bump($, ctx, refusedOne)
    return { deny: `tiering-guard: effort ${level} refused for "${e.description}": ${a.why}` }
  }).catch(($, e, next) => {
    if (next.called) throw new Error('tiering-guard: effort hook failed after the call')
    log($, ctx, 'effort hook failed; call passed unguarded')
    return next(e)
  })

  // Workflow launches get the same checks: Fable named in the script, and xhigh or max with the fan-out's price.
  on('tool.call', { tool: 'Workflow' }, async ($, e, next) => {
    const script = e.script ?? (e.scriptPath === undefined ? undefined : await $.fs.read(e.scriptPath))
    if (script === undefined) return next(e) // a named workflow: its script is not ours to read
    const s = scanScript(script)
    if (cfg.blockFable && s.fable) {
      await bump($, ctx, refusedOne)
      return { deny: 'tiering-guard: Fable is blocked for subagents here (blockFable): the workflow script names a Fable model. Use haiku, sonnet or opus.' }
    }
    // A script that loops or maps launches more agents than it has call sites: it counts as a fan-out of any size.
    if (s.level === null || !asksFirst(cfg, s.fans ? Number.POSITIVE_INFINITY : s.sites)) return next(e)
    const model = s.model ?? 'opus'
    const a = await askEffort($, 'a workflow', s.level, fanOutText(Math.max(1, s.sites), model, true))
    if (a.kind === 'run') return next(e)
    if (a.kind === 'lower') {
      const { scriptPath: _, ...rest } = e
      return next({ ...rest, script: scriptAtHigh(script) })
    }
    await bump($, ctx, refusedOne)
    return { deny: `tiering-guard: effort ${s.level} refused for this workflow: ${a.why}` }
  }).catch(($, e, next) => {
    if (next.called) throw new Error('tiering-guard: workflow hook failed after the call')
    log($, ctx, 'workflow hook failed; launch passed unguarded')
    return next(e)
  })
}

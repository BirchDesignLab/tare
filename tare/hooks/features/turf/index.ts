// turf: who else is working in this work tree. Each write this session makes goes into its presence file
// (publish('turf'), carried by sessions); before an Edit, Write, NotebookEdit or a writing shell command, a live peer in
// the same tree that touched the path recently is named, and so is a git command that can take its work. By default
// nothing is refused or asked: the result carries one line, once per path per turn. Needs sessions; inert without it.
// Every path fails open: whatever goes wrong here, the call runs as it would without turf.

import type { EngineInterface, ToolCallInput, ToolCallResult } from 'claude-code'

import type { Ctx, Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { publish, publishNow, readPeers, samePath } from '../../shared/peers'
import { slash } from '../../shared/slash'
import { status } from '../../shared/status'
import { isReadOnlyCommand } from '../shadow-undo/classify'
import { classifyGit } from './git'
import type { GitRisk } from './git'
import * as P from './policy'
import type { Config, Hit } from './policy'

type Engine = EngineInterface
type Decision = { deny: string } | { lines: string[] }

const EDITS = new Set(['Edit', 'Write', 'NotebookEdit'])
const SHELLS = new Set(['Bash', 'PowerShell'])
const ANYWAY = 'Change it anyway'
const SKIP = 'Skip'
const RUN = 'Run'
const DONT = "Don't run"
const OK_MARK = /#\s*turf-ok\b/i
const NONE: Decision = { lines: [] }
const FRESH_MS = 1_000

let cfg: Config = P.configOf({})
let who: Ctx | string = 'turf'
let cwd: string | undefined
/** Work trees by folder: git's top level of each folder a check looked at, read once a session. */
const trees = new Map<string, Promise<string | null>>()
let touched: Record<string, number> = {}
let hits = 0
let saidInert = false
/** Said this turn: a path's note, a git family's note. Cleared at each main turn's start. */
const told = new Set<string>()
/** Let through this turn: the person said go, or nobody could be asked and the edit was refused once. */
const passed = new Set<string>()

const share = (): void => publish('turf', { touched: { ...touched }, hits })

/** git's top level of a folder (its work tree; a worktree nested in another checkout's folder is its own), null when none. */
function treeAt($: Engine, dir: string): Promise<string | null> {
  const key = dir.toLowerCase()
  let t = trees.get(key)
  if (t === undefined) {
    t = (async () => {
      const ran = await $.process.run(['git', '-C', dir, 'rev-parse', '--show-toplevel'], { timeoutMs: 5_000 })
      const top = ran.exitCode === 0 ? (ran.stdout.split(/\r?\n/)[0] ?? '').trim() : ''
      return top === '' ? null : slash(top)
    })().catch(() => null)
    trees.set(key, t)
  }
  return t
}

/** The work tree a file inside `t`'s folder belongs to: its folder's top level (a nested worktree), else `t`. */
async function fileTree($: Engine, t: string, file: string): Promise<string> {
  const dir = slash(file).replace(/\/[^/]*$/, '')
  return (await treeAt($, dir)) ?? t
}

/** The folder the session runs in now (a cd moves it), else the one it started in. */
async function hereDir($: Engine): Promise<string | null> {
  try {
    return slash(await $.session.cwd())
  } catch {
    return cwd ?? null
  }
}

/** This session's work tree: git's top level of the folder it runs in now, else that folder. */
async function treeOf($: Engine): Promise<string | null> {
  const dir = await hereDir($)
  return dir === null ? null : ((await treeAt($, dir)) ?? dir)
}

/** The live peers in a work tree; for the session's own, the status segment follows their count. Read at most a second
 * old: it runs only before a write or a risky git command, and the shared 20 s cache let a peer's edit go unseen (#35). */
async function peersHere($: Engine, t: string, own = true): Promise<ReturnType<typeof P.treePeers>> {
  const here = P.treePeers(await readPeers($, { maxAgeMs: FRESH_MS }), t, await $.clock.now())
  if (own && typeof who !== 'string') status($, who, P.hereText(here.length))
  return here
}

/** The person's pick; options go safe choice first (the desktop app answers an ask unseen with the first one). Undefined when dismissed or nobody can be asked (-p, a background run). */
async function askPerson($: Engine, question: string, options: string[]): Promise<string | undefined> {
  try {
    return await $.ui.ask(question, { header: 'Turf', options })
  } catch {
    return undefined
  }
}

function once(key: string, line: string): Decision {
  if (told.has(key)) return NONE
  told.add(key)
  hits += 1
  share()
  return { lines: [line] }
}

async function decidePath($: Engine, h: Hit, now: number, isShell: boolean): Promise<Decision> {
  const key = `path:${(h.peer.tree ?? '').toLowerCase()}:${h.rel.toLowerCase()}`
  if (cfg.edits === 'note' || passed.has(key)) return once(key, P.pathNote(h, now))
  const pick = await askPerson($, P.pathQuestion(h, now), [SKIP, ANYWAY])
  if (pick === ANYWAY) {
    passed.add(key)
    return once(key, P.pathNote(h, now))
  }
  if (pick === SKIP) return { deny: P.pathSkipped(h, now) }
  if (pick !== undefined) return { deny: P.answered(pick) }
  if (!isShell) passed.add(key)
  return { deny: P.pathNobody(h, now, isShell) }
}

async function decideGit($: Engine, g: GitRisk, here: ReturnType<typeof P.treePeers>): Promise<Decision> {
  const key = `git:${g.kind}`
  const [peer] = here
  if (peer === undefined) return NONE
  const more = here.length - 1
  if (cfg.git === 'note' || passed.has(key)) return once(key, P.gitNote(g, peer, more))
  const pick = await askPerson($, P.gitQuestion(g, peer, more), [DONT, RUN])
  if (pick === RUN) {
    passed.add(key)
    return once(key, P.gitNote(g, peer, more))
  }
  if (pick === DONT) return { deny: P.gitRefused(g, peer, more) }
  return { deny: pick === undefined ? P.gitNobody(g, peer, more) : P.answered(pick) }
}

const pathOf = (e: ToolCallInput): string | undefined => {
  if (e.tool === 'Edit' || e.tool === 'Write') return e.file_path
  if (e.tool === 'NotebookEdit') return e.notebook_path
  return undefined
}

const commandOf = (e: ToolCallInput): string => (e.tool === 'Bash' || e.tool === 'PowerShell' ? String(e.command ?? '') : '')

/** Before the call: pass, pass with a line for the result, or refuse. */
async function check($: Engine, e: ToolCallInput): Promise<Decision> {
  const t = await treeOf($)
  if (t === null) return NONE
  const now = await $.clock.now()
  if (EDITS.has(e.tool)) {
    const file = pathOf(e)
    if (cfg.edits === 'off' || file === undefined || P.relPath(t, file) === undefined) return NONE
    // A file inside this tree's folder may sit in a worktree of its own (nested): its peers are that tree's.
    const at = await fileTree($, t, file)
    const rel = P.relPath(at, file)
    if (rel === undefined) return NONE
    const hit = P.findHit(await peersHere($, at, samePath(at, t)), now, cfg.windowMs, r => r.toLowerCase() === rel.toLowerCase())
    return hit === undefined ? NONE : decidePath($, hit, now, false)
  }
  const command = commandOf(e)
  if (OK_MARK.test(command)) return NONE
  // A command that cds to (or git -C's) a folder outside this tree works on another repository's peers. A folder inside
  // it may be a worktree of its own (nested under the main checkout): its peers are that tree's, never this one's.
  const dir = P.shellDir(command, (await hereDir($)) ?? t)
  if (dir !== null && !P.inTree(t, dir)) return NONE
  const g = cfg.git === 'off' ? null : classifyGit(command)
  if (g === null && (cfg.edits === 'off' || isReadOnlyCommand(command))) return NONE
  const at = dir === null ? t : ((await treeAt($, dir)) ?? t)
  const here = await peersHere($, at, samePath(at, t))
  if (here.length === 0) return NONE
  if (g !== null) return decideGit($, g, here)
  if (cfg.edits === 'off') return NONE
  const hit = P.findHit(here, now, cfg.windowMs, r => P.namesPath(command, r))
  return hit === undefined ? NONE : decidePath($, hit, now, true)
}

/** After a write that went through: the path goes into this session's presence. */
async function record($: Engine, e: ToolCallInput): Promise<void> {
  const file = pathOf(e)
  const t = file === undefined ? null : await treeOf($)
  const rel = t === null || file === undefined ? undefined : P.relPath(t, file)
  if (rel === undefined || t === null || file === undefined) return
  // Presence names one tree: a file in a nested worktree is not this tree's path, and recorded under it would read as one.
  if (!samePath(await fileTree($, t, file), t)) return
  touched = P.touch(touched, rel, await $.clock.now())
  // At once: readers cache 20 s, and with the 15 s write delay on top a peer's edit went unseen for about 35 s.
  await publishNow('turf', { touched: { ...touched }, hits })
}

export const register: Feature = (on, options, ctx) => {
  cfg = P.configOf(options)
  who = ctx
  cwd = undefined
  trees.clear()
  touched = {}
  hits = 0
  told.clear()
  passed.clear()

  if (!ctx.isOn('sessions')) {
    on('session.start', {}, async ($, e, next) => {
      const started = await next(e)
      if (!saidInert) {
        saidInert = true
        await guard($, ctx, 'inert', async () => {
          log($, ctx, 'sessions is off: no presence files, turf does nothing')
          $.ui.toast('turf: sessions is off, so no session can see another; turf does nothing until sessions is on.', { timeoutMs: 8_000 })
        })
      }
      return started
    })
    return
  }

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    cwd = typeof e.cwd === 'string' && e.cwd !== '' ? slash(e.cwd) : undefined
    trees.clear()
    told.clear()
    passed.clear()
    return started
  })

  on('turn.start', {}, async ($, e, next) => {
    if (e.agentId === undefined) {
      told.clear()
      passed.clear()
      $.clock.after(0, () => {
        void guard($, ctx, 'status', async () => {
          const t = await treeOf($)
          if (t !== null) await peersHere($, t)
        })
      })
    }
    return next(e)
  }).catch(($, e, next) => {
    if (next.called) throw new Error('turf: turn hook failed after the turn started')
    return next(e)
  })

  on('tool.call', {}, async ($, e, next) => {
    if (!EDITS.has(e.tool) && !SHELLS.has(e.tool)) return next(e)
    let d: Decision = NONE
    try {
      d = await check($, e)
    } catch (err) {
      await guard($, ctx, 'log', async () => log($, ctx, `check failed, call passed unchecked: ${String(err)}`))
    }
    if ('deny' in d) return { deny: d.deny }
    const ran: ToolCallResult = await next(e)
    if (ran.deny !== undefined) return ran
    if (EDITS.has(e.tool) && ran.isError !== true) await guard($, ctx, 'record', () => record($, e))
    return d.lines.length === 0 ? ran : ({ ...ran, context: [...(ran.context ?? []), ...d.lines] } as ToolCallResult)
  }).catch(($, e, next) => {
    // Fail open. After next ran, its answer stands with the engine.
    if (next.called) throw new Error('turf: tool hook failed after the call')
    return next(e)
  })
}

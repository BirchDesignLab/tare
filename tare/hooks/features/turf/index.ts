// turf: who else is working in this work tree. Each write this session makes goes into its presence file
// (publish('turf'), carried by sessions); before an Edit, Write, NotebookEdit or a writing shell command, a live peer in
// the same tree that touched the path recently is named, and so is a git command that can take its work. By default
// nothing is refused or asked: the result carries one line, once per path per turn. Needs sessions; inert without it.
// Every path fails open: whatever goes wrong here, the call runs as it would without turf.

import type { EngineInterface, ToolCallInput, ToolCallResult } from 'claude-code'

import type { Ctx, Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { publish, publishNow, readPeers } from '../../shared/peers'
import { status } from '../../shared/status'
import { presenceTree } from '../sessions/index'
import { isReadOnlyCommand } from '../shadow-undo/classify'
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
let platform: P.Platform = 'unknown'
const id = (path: string): string => P.canonical(path, platform)
type Tree = { root: string; prefix: string }
const trees = new Map<string, { tree: Tree; at: number }>()
const touches = new Map<string, Record<string, number>>()
let hits = 0
let saidInert = false
/** Said this turn: a path's note, a git family's note. Cleared at each main turn's start. */
const told = new Set<string>()
/** Let through this turn: the person said go, or nobody could be asked and the edit was refused once. */
const passed = new Set<string>()

// sessions refreshes its tree asynchronously. Select the matching bucket when it serializes the presence.
const snapshot = () => ({
  get touched() {
    const tree = presenceTree()
    return tree === null ? {} : touches.get(id(tree)) ?? {}
  },
  hits,
})

/** Git knows the relative prefix even when the folder is reached through a junction. */
async function treeAt($: Engine, dir: string): Promise<Tree | null> {
  const key = id(dir)
  const now = await $.clock.now()
  const cached = trees.get(key)
  if (cached && now >= cached.at && now - cached.at < 60_000) return cached.tree
  trees.delete(key)
  try {
    const ran = await $.process.run(['git', '-C', dir, 'rev-parse', '--show-toplevel', '--show-prefix'], { timeoutMs: 5_000 })
    const [top, prefix = ''] = ran.stdout.split(/\r?\n/)
    if (ran.exitCode !== 0 || !top?.trim()) return null
    const tree = { root: id(top), prefix }
    const oldest = trees.keys().next().value
    if (trees.size >= 256 && oldest !== undefined) trees.delete(oldest)
    trees.set(key, { tree, at: now })
    return tree
  } catch {
    return null
  }
}

async function fileTree($: Engine, file: string): Promise<{ root: string; rel: string } | null> {
  const path = P.normalize(file, platform)
  const split = path.lastIndexOf('/')
  if (split < 0) return null
  const tree = await treeAt($, path.slice(0, split + 1))
  return tree === null ? null : { root: tree.root, rel: tree.prefix + path.slice(split + 1) }
}

/** The folder the session runs in now (a cd moves it), else the one it started in. */
async function hereDir($: Engine): Promise<string | null> {
  try {
    return P.normalize(await $.session.cwd(), platform)
  } catch {
    return cwd ?? null
  }
}

/** The work tree the session runs in now. */
async function treeOf($: Engine): Promise<string | null> {
  const dir = await hereDir($)
  return dir === null ? null : (await treeAt($, dir))?.root ?? null
}

/** The live peers in a work tree; for the session's own, the status segment follows their count. Read at most a second
 * old: it runs only before a write or a risky git command, and the shared 20 s cache let a peer's edit go unseen (#35). */
async function peersHere($: Engine, t: string, own = true): Promise<ReturnType<typeof P.treePeers>> {
  const here = P.treePeers(await readPeers($, { maxAgeMs: FRESH_MS }), t, await $.clock.now(), platform)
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
  publish('turf', snapshot())
  return { lines: [line] }
}

async function decidePath($: Engine, h: Hit, now: number, isShell: boolean): Promise<Decision> {
  const key = JSON.stringify(['path', id(h.peer.tree ?? ''), id(h.rel)])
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
  const [peer] = here
  if (peer === undefined) return NONE
  const key = JSON.stringify(['git', id(peer.tree ?? ''), g.kind])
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
  const dir = await hereDir($)
  if (dir === null) return NONE
  const own = (await treeAt($, dir))?.root
  const now = await $.clock.now()
  if (EDITS.has(e.tool)) {
    const file = pathOf(e)
    if (cfg.edits === 'off' || file === undefined) return NONE
    const at = await fileTree($, file)
    if (at === null) return NONE
    const here = await peersHere($, at.root, at.root === own)
    const rel = id(at.rel)
    const hit = P.findHit(here, now, cfg.windowMs, r => id(r) === rel)
    return hit === undefined ? NONE : decidePath($, hit, now, false)
  }
  const command = commandOf(e)
  if (OK_MARK.test(command)) return NONE
  const lines: string[] = []
  for (const step of P.shellSteps(command, dir, platform)) {
    const g = cfg.git === 'off' ? null : step.git?.risk ?? null
    if (!g && (cfg.edits === 'off' || isReadOnlyCommand(step.piece))) continue
    const at = step.dir === null ? own : (await treeAt($, step.dir))?.root
    if (at === undefined) continue
    const here = await peersHere($, at, at === own)
    let d: Decision
    if (g) d = await decideGit($, g, here)
    else {
      const hit = P.findHit(here, now, cfg.windowMs, r => P.namesPath(step.piece, r, platform))
      if (!hit) continue
      d = await decidePath($, hit, now, true)
    }
    if ('deny' in d) return d
    lines.push(...d.lines)
  }
  return { lines }
}

/** Record only writes to the tree the session is working in. */
async function record($: Engine, e: ToolCallInput): Promise<void> {
  const file = pathOf(e)
  if (file === undefined) return
  const at = await fileTree($, file)
  if (at === null || at.root !== (await treeOf($))) return
  const now = await $.clock.now()
  touches.set(at.root, P.touch(touches.get(at.root) ?? {}, at.rel, now, P.MAX_TOUCHED, platform))
  await publishNow('turf', snapshot())
}

export const register: Feature = (on, options, ctx) => {
  cfg = P.configOf(options)
  who = ctx
  cwd = undefined
  trees.clear()
  touches.clear()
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
    const info = await $.session.info().catch(() => undefined)
    platform = info?.platform && info.platform !== 'unknown' ? info.platform : P.platformOf(e.cwd)
    cwd = e.cwd ? P.normalize(e.cwd, platform) : undefined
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

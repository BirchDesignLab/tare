// shadow-undo: the work tree snapshotted on a hidden git ref before each shell or agent call that can write;
// /snapback shows the diff and restores after you confirm.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { demoHelp, demoWords, parseDemoWords } from '../../shared/demo'
import type { Feature } from '../../shared/feature'
import { log as sharedLog } from '../../shared/guard'
import type { Who } from '../../shared/guard'
import { describeCall, needsSnapshot, parseAgentList } from './classify'
import type { CallFacts } from './classify'
import { DEMO_IDS, samplePane, samplePreview } from './demo'
import { callLabel, changeSummary, median, paneRows, parseArgs, plural, SHOWN, snapRow, STAT_LINES } from './format'
import * as G from './git'
import type { Info, Preview, ShadowUndoDemo, Snap } from './state'

const snapsAtom = atom({ plugin: 'tare', key: 'snaps' } as const, [] as Snap[])
const previewAtom = atom({ plugin: 'tare', key: 'preview' } as const, null as Preview | null)
const infoAtom = atom({ plugin: 'tare', key: 'info' } as const, { root: null, lastError: null } as Info)

const demoAtom = atom({ plugin: 'tare', key: 'shadowUndoDemo' } as const, null as ShadowUndoDemo | null)

const PANE = 'shadow-undo'
const COMMAND = 'snapback'
const RESTORE = 'Snap back'
const CANCEL = 'Cancel'
// Past this many snapshots in a session the oldest ref goes.
const KEEP = 100

type Config = { readOnlyAgents: string[]; maxFiles: number; maxFileBytes: number; timeoutMs: number; keepMs: number }

const MB = 1_048_576
const DEFAULT_MAX_FILE_MB = 5

let cfg: Config = {
  readOnlyAgents: parseAgentList(undefined),
  maxFiles: 20_000,
  maxFileBytes: DEFAULT_MAX_FILE_MB * MB,
  timeoutMs: 20_000,
  keepMs: 3 * 86_400_000,
}
// Who the debug log names: the feature's ctx once register runs.
let who: Who = 'shadow-undo'
let repo: G.Repo | null = null
let sessionId: string | null = null
// Snapshots and restores one at a time: two parallel calls would share the temporary index.
let chain: Promise<unknown> = Promise.resolve()
let failureToasted = false
// Snap backs from the pane, told to the model beside the next prompt (a command's answer tells it already).
let pendingNotes: string[] = []

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback)

const configOf = (options: Record<string, unknown>): Config => ({
  readOnlyAgents: parseAgentList(typeof options.readOnlyAgents === 'string' ? options.readOnlyAgents : undefined),
  maxFiles: num(options.maxFiles, 20_000),
  // 0 turns the cap off; anything else not a positive number is the default.
  maxFileBytes: options.maxFileMB === 0 ? 0 : Math.round(num(options.maxFileMB, DEFAULT_MAX_FILE_MB) * MB),
  timeoutMs: num(options.timeoutSeconds, 20) * 1000,
  keepMs: num(options.keepDays, 3) * 86_400_000,
})

const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
  const p = chain.then(fn, fn)
  chain = p.catch(() => undefined)
  return p
}

function runnerOf($: EngineInterface): G.Run {
  return (argv, init) => $.process.run(argv, init)
}

// A work-tree file's bytes, for the untracked-file cap.
function sizerOf($: EngineInterface, root: string): G.SizeOf {
  return async path => {
    const s = await $.fs.stat(`${root}/${path}`)
    return s.kind === 'file' ? s.size : undefined
  }
}

// Whether a work-tree path is a folder, for submodules.
function dirOf($: EngineInterface, root: string): G.IsDir {
  return async path => (await $.fs.stat(`${root}/${path}`)).kind === 'dir'
}

// What a snapshot holds for the work tree's own files: everything the cap did not leave out.
function treeOf($: EngineInterface, r: G.Repo, session: string) {
  return G.workTree(runnerOf($), r, {
    session,
    timeoutMs: cfg.timeoutMs,
    maxFiles: cfg.maxFiles,
    maxFileBytes: cfg.maxFileBytes,
    sizeOf: sizerOf($, r.root),
    isDir: dirOf($, r.root),
  })
}

function log($: EngineInterface, text: string): void {
  sharedLog($, who, text)
}

async function sessionOf($: EngineInterface): Promise<string> {
  if (sessionId === null) sessionId = await $.session.id()
  return sessionId
}

// The work tree before a write-capable call, on refs/gbt/snap/<session>/<n>. A tree equal to the newest snapshot's
// adds the call to that row instead. Resolves the row that holds the tree now.
async function takeSnapshot($: EngineInterface, tool: string, line: string): Promise<Snap | null> {
  if (repo === null) return null
  const r = repo
  const run = runnerOf($)
  const session = await sessionOf($)
  const started = await $.clock.now()
  const { tree, files, skipped } = await treeOf($, r, session)
  const snaps = await read($, snapsAtom)
  const last = snaps[snaps.length - 1]
  if (last !== undefined && last.tree === tree) {
    await update($, snapsAtom, list => list.map(s => (s.n === last.n ? { ...s, more: s.more + 1 } : s)))
    return { ...last, more: last.more + 1 }
  }
  const n = (last?.n ?? 0) + 1
  const ref = G.refOf(session, n)
  const note = G.skippedNote(skipped, cfg.maxFileBytes)
  const commit = await G.commitTree(run, r, tree, `shadow-undo #${n} before ${tool}: ${line}${note === '' ? '' : `\n\n${note}`}`)
  await G.setRef(run, r, ref, commit)
  const snap: Snap = {
    n,
    ref,
    commit,
    tree,
    at: started,
    tool,
    line,
    more: 0,
    files,
    ms: Math.round((await $.clock.now()) - started),
    ...(note !== '' ? { skipped } : {}),
  }
  if (note !== '') log($, `#${n}: ${note}`)
  const dropped = snaps.length >= KEEP ? snaps.slice(0, snaps.length - KEEP + 1) : []
  await update($, snapsAtom, list => [...list.filter(s => !dropped.some(d => d.n === s.n)), snap])
  if (dropped.length > 0) await G.deleteRefs(run, r, dropped.map(s => s.ref))
  return snap
}

// Before a call: a snapshot when it can write. Never blocks the call; a failure is logged and shown once.
async function beforeCall($: EngineInterface, facts: CallFacts & { description?: string }): Promise<void> {
  if (repo === null || !needsSnapshot(facts, cfg.readOnlyAgents)) return
  try {
    await serial(() => takeSnapshot($, facts.tool, describeCall(facts)))
  } catch (err) {
    const why = err instanceof G.TooManyFiles ? `${err.files} changed paths, over the ${cfg.maxFiles} limit` : String(err instanceof Error ? err.message : err)
    log($, `snapshot failed: ${why}`)
    await update($, infoAtom, info => ({ ...info, lastError: why }))
    if (!failureToasted) {
      failureToasted = true
      $.ui.toast(`no snapshot before that call (${why}); it ran anyway.`, { timeoutMs: 10_000 })
    }
  }
}

async function openPane($: EngineInterface): Promise<void> {
  const demo = await read($, demoAtom)
  const snaps = demo?.snaps ?? (await read($, snapsAtom))
  const preview = demo === null ? await read($, previewAtom) : demo.preview
  await $.ui.open({ id: PANE, title: 'Snapshots', rows: paneRows(snaps.length, preview?.stat.length ?? 0) })
}

// The question: Snap back or Cancel. A failed or dismissed question is Cancel.
async function askSnapBack($: EngineInterface, question: string): Promise<string> {
  try {
    return await $.ui.ask(question, { options: [RESTORE, CANCEL], header: 'Snap back' })
  } catch {
    return CANCEL
  }
}

type Outcome = { text: string; restored: boolean }

// Shows what snapping back to #n changes, asks, then takes a snapshot of now (so the snap back can be undone) and
// restores. The work tree must not move between the question and the restore.
async function snapBack($: EngineInterface, n: number): Promise<Outcome> {
  if (repo === null) return { text: 'No git repository here, so no snapshots.', restored: false }
  const r = repo
  const run = runnerOf($)
  const session = await sessionOf($)
  const target = (await read($, snapsAtom)).find(s => s.n === n)
  if (target === undefined) return { text: `No snapshot #${n} in this session. /snapback list shows them.`, restored: false }

  const now1 = await serial(() => treeOf($, r, session))
  // A path left out of #n, or of the tree now, is never touched: #n has nothing for it, or nothing could undo it.
  const changes = G.untouched(await G.changesBetween(run, r, now1.tree, target.tree), [...G.leftOut(target.skipped), ...G.leftOut(now1.skipped)])
  if (changes.length === 0) return { text: `The work tree already matches #${n}.`, restored: false }
  const summary = changeSummary(changes)
  const stat = (await G.diffStat(run, r, now1.tree, target.tree)).split(/\r?\n/)
  await update($, previewAtom, () => ({ n, line: callLabel(target), summary, stat }))
  await openPane($)

  const answer = await askSnapBack($, `Snap the work tree back to #${n}, before ${callLabel(target)}? ${summary}.`)
  await update($, previewAtom, () => null)
  await openPane($)
  if (answer !== RESTORE) return { text: `Left as it is; nothing restored.`, restored: false }

  return serial(async () => {
    const before = await takeSnapshot($, 'snapback', `before /snapback ${n}`)
    if (before === null || before.tree !== now1.tree) {
      return { text: `The work tree changed while you decided; nothing restored. Run /snapback ${n} again.`, restored: false }
    }
    const targetOut = G.leftOut(target.skipped)
    await G.restore(run, r, { session, current: before.tree, target: target.commit, keep: [...targetOut, ...G.leftOut(before.skipped)] })
    const beforeExtra = G.leftOut(before.skipped).some(p => !targetOut.includes(p))
    return {
      text:
        `Snapped the work tree back to #${n}, before ${callLabel(target)}: ${summary}. ` +
        `Ignored files and the git index were not touched. #${before.n} holds the tree from before; /snapback ${before.n} returns to it.` +
        (target.skipped !== undefined && targetOut.length > 0
          ? ` #${n} had ${G.skippedNote(target.skipped, cfg.maxFileBytes)}; those are left as they are.`
          : '') +
        (before.skipped !== undefined && beforeExtra
          ? ` #${before.n} had ${G.skippedNote(before.skipped, cfg.maxFileBytes)}; those are left as they are too.`
          : ''),
      restored: true,
    }
  })
}

async function pressSnapBack($: EngineInterface, n: number): Promise<void> {
  try {
    const outcome = await snapBack($, n)
    if (outcome.restored) pendingNotes = [...pendingNotes, `shadow-undo: ${outcome.text}`]
    $.ui.toast(outcome.text, { timeoutMs: 10_000 })
  } catch (err) {
    $.ui.toast(`snap back failed: ${String(err instanceof Error ? err.message : err)}`, { timeoutMs: 10_000 })
  }
}

async function clearDemo($: EngineInterface): Promise<boolean> {
  const was = (await read($, demoAtom)) !== null
  if (was) await update($, demoAtom, () => null)
  return was
}

// /snapback demo <id>: the real pane and the real question with sample data. Never snapshots, restores or touches git;
// a button on it only toasts what it would do.
async function runDemo($: EngineInterface, rest: string): Promise<string> {
  const ask = parseDemoWords(rest, DEMO_IDS)
  const help = demoHelp(COMMAND, DEMO_IDS, ask)
  if (help !== undefined) return help
  if (ask.kind === 'off') {
    if (await clearDemo($)) await $.ui.close({ id: PANE })
    return 'demo off.'
  }
  if (ask.kind === 'id' && ask.id === 'pane') {
    await update($, demoAtom, () => samplePane())
    await openPane($)
    return 'pane (demo): three sample snapshots; Snap back only toasts. /snapback demo off clears it.'
  }
  const sample = samplePreview()
  await update($, demoAtom, () => sample)
  await openPane($)
  const answer = await askSnapBack($, `Snap the work tree back to #3, before Bash: npm run gen (+1 more)? ${sample.preview?.summary ?? ''}. (demo)`)
  const would = answer === RESTORE ? 'would snap back to #3' : 'left as it is'
  $.ui.toast(`demo: ${would}`)
  return `ask (demo): answered ${answer}; ${would}, nothing restored.`
}

async function pruneAll($: EngineInterface, own: string | null): Promise<void> {
  if (repo === null) return
  try {
    const removed = await G.prune(runnerOf($), repo, { session: own, now: Date.now(), keepMs: cfg.keepMs })
    if (removed > 0) log($, `pruned ${plural(removed, 'snapshot ref')}`)
  } catch (err) {
    log($, `prune failed: ${String(err)}`)
  }
}

/** What `/snapback` answers. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerSnapback($: EngineInterface, e: { args: string }) {
  // First, before any other reading of the arguments: a demo never reaches the restore.
  const demoRest = demoWords(e.args)
  if (demoRest !== null) {
    try {
      return { text: await runDemo($, demoRest) }
    } catch (err) {
      return { text: `Demo failed: ${String(err instanceof Error ? err.message : err)}` }
    }
  }
  const ask = parseArgs(e.args)
  if (ask.kind === 'bad') return { text: `"${ask.text}" is not a snapshot. /snapback, /snapback <n> or /snapback list.` }
  if (ask.kind === 'list') {
    await clearDemo($)
    await openPane($)
    return { text: 'Snapshots pane opened.' }
  }
  const snaps = await read($, snapsAtom)
  const n = ask.kind === 'n' ? ask.n : snaps[snaps.length - 1]?.n
  if (n === undefined) {
    return { text: repo === null ? 'No git repository here, so no snapshots.' : 'No snapshots yet in this session.' }
  }
  try {
    return { text: (await snapBack($, n)).text }
  } catch (err) {
    return { text: `Snap back failed: ${String(err instanceof Error ? err.message : err)}` }
  }
}

export const register: Feature = (on, options, ctx) => {
  cfg = configOf(options)
  who = ctx

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: COMMAND,
      description: 'Snap the work tree back to before a shell or agent call: /snapback [n], /snapback list for the pane, /snapback demo for sample surfaces',
      argumentHint: '[n | list | demo]',
    })
    try {
      repo = await G.repoOf(runnerOf($), e.cwd)
    } catch {
      repo = null
    }
    await update($, infoAtom, info => ({ ...info, root: repo?.root ?? null }))
    // Refs a crashed session left behind, past keepDays. Off the start's path.
    $.clock.after(0, () => pruneAll($, null))
    return started
  })

  on('session.end', {}, async ($, e, next) => {
    await serial(() => pruneAll($, e.sessionId))
    if (e.reason === 'clear') {
      // The process goes on under a new id, with no session.start: start the numbering over.
      sessionId = null
      await update($, snapsAtom, () => [])
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    await beforeCall($, { tool: 'Bash', command: e.command })
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'PowerShell' }, async ($, e, next) => {
    await beforeCall($, { tool: 'PowerShell', command: e.command })
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    await beforeCall($, {
      tool: 'Agent',
      ...(e.subagent_type === undefined ? {} : { subagentType: e.subagent_type }),
      description: e.description,
    })
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', {}, async ($, e, next) => {
    if (e.command !== undefined || pendingNotes.length === 0) return next(e)
    const notes = pendingNotes
    pendingNotes = []
    return next({ ...e, context: [...(e.context ?? []), ...notes] })
  }).catch(($, e, next) => next(e))

  on('command.run', { command: COMMAND }, async ($, e) => answerSnapback($, e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const demo = await read($, demoAtom)
    const snaps = demo?.snaps ?? (await read($, snapsAtom))
    const preview = demo === null ? await read($, previewAtom) : demo.preview
    const info = await read($, infoAtom)
    const shown = [...snaps].reverse().slice(0, SHOWN)
    const heading =
      demo !== null
        ? `${plural(snaps.length, 'snapshot')} (demo)`
        : info.root === null
        ? 'No git repository here: no snapshots.'
        : `${plural(snaps.length, 'snapshot')} of ${info.root}${snaps.length > 0 ? ` · median ${median(snaps.map(s => s.ms))} ms` : ''}`

    return (
      <Box flexDirection="column">
        <Text weight="bold" wrap="truncate">
          {heading}
        </Text>
        {preview !== null && (
          <Box flexDirection="column">
            <Text weight="bold" wrap="truncate">
              Snapping back to #{preview.n} ({preview.line}) changes {preview.summary}
            </Text>
            {preview.stat.slice(0, STAT_LINES).map(line => (
              <Text wrap="truncate">{line}</Text>
            ))}
          </Box>
        )}
        {info.root !== null && snaps.length === 0 && <Text dimColor>None yet: one is taken before each shell or agent call that can write.</Text>}
        {shown.map(s => (
          <Box key={`row-${s.n}`} flexDirection="row" gap={1}>
            <Text wrap="truncate">{snapRow(s)}</Text>
            <Button key={`back-${s.n}`} label="Snap back" plain onPress={() => (demo !== null ? $.ui.toast(`demo: would snap back to #${s.n}`) : pressSnapBack($, s.n))} />
          </Box>
        ))}
        <Text dimColor wrap="truncate">
          {info.lastError !== null ? `Last failure: ${info.lastError}. ` : ''}Each is the work tree just before that call; pruned at session end.
        </Text>
        <Button
          key="close"
          label="Close"
          role="dismiss"
          onPress={async () => {
            await clearDemo($)
            await $.ui.close({ id: PANE })
          }}
        />
      </Box>
    )
  })
}

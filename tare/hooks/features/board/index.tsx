// board: an append-only board per repository. Each session writes only its own file,
// <config>/tare/board/<repoKey>/<session id>.jsonl, one post per line; readers merge every session's file by time.
// A worktree and its main checkout share the key ($.session.repo().root is the main root). The engine has no append
// in use here, so a post rewrites the session's own file whole. Two deferred tools, /board, and, only when `files` is
// set, a refusal of an Edit or Write to a listed file. Every path fails open except that refusal.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { DEMO_TAG, demoHelp, parseDemo } from '../../shared/demo'
import type { Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import type { Who } from '../../shared/guard'
import { dataDir } from '../../shared/paths'
import { monthOf, parsePeer, peersDir, repoKey } from '../../shared/peers'
import { slash } from '../../shared/slash'
import { readTzOffset } from '../../shared/tz'
import { KINDS, MAX_TEXT, isKind, isListed, markdownOf, merge, paneRows, parsePosts, postLine, readText, sampleView, selectPosts, splitGlobs } from './rows'
import type { BoardPost, BoardView } from './state'

type Engine = EngineInterface

const PANE = 'board'
const FALLBACK = 'tareboard'
const POST = 'mcp__tare__board_post'
const READ = 'mcp__tare__board_read'

const viewAtom = atom({ plugin: 'tare', key: 'boardView' } as const, null as BoardView | null)
const demoAtom = atom({ plugin: 'tare', key: 'boardDemo' } as const, null as BoardView | null)

/** The ids `/board demo <id>` shows (tare's /tare check lists them). */
export const DEMO_IDS = ['pane'] as const

let who: Who = 'board'
let globs: string[] = []
let root: string | undefined
let command = 'board'
let isToolsOn = false
/** This session's own posts, read once from its file; the file is rewritten whole from them. */
let mine: { path: string; posts: BoardPost[] } | undefined
let writing: Promise<unknown> = Promise.resolve()

const folderOf = (path: string): string => slash(path).split('/').pop() || path

/** The board folder of this repository, and its name. */
async function boardDir($: Engine): Promise<{ dir: string; repo: string }> {
  const repo = await $.session.repo().catch(() => null)
  const base = slash(repo?.root ?? root ?? (await $.session.cwd()))
  return { dir: `${await dataDir($, 'tare/board')}/${repoKey(base)}`, repo: folderOf(base) }
}

/** The label sessions keeps for this session (prompt text on), else the work tree's folder; and git's branch. */
async function whoAmI($: Engine, id: string, now: number): Promise<{ label: string; branch?: string }> {
  const cwd = slash(root ?? (await $.session.cwd()))
  let tree = cwd
  let branch: string | undefined
  try {
    const ran = await $.process.run(['git', '-C', cwd, 'rev-parse', '--show-toplevel', '--abbrev-ref', 'HEAD'], { timeoutMs: 5_000 })
    const [t = '', b = ''] = ran.exitCode === 0 ? ran.stdout.split(/\r?\n/).map(s => s.trim()) : []
    if (t !== '') tree = t
    if (b !== '' && b !== 'HEAD') branch = b
  } catch {
    // no git: the folder names it
  }
  const d = new Date(now)
  for (const month of [monthOf(now), monthOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))]) {
    const text = await $.fs.read(`${await peersDir($)}/${month}/${id}.json`).catch(() => undefined)
    const label = typeof text === 'string' ? parsePeer(text)?.label : undefined
    if (label !== undefined && label !== '') return { label, ...(branch === undefined ? {} : { branch }) }
  }
  return { label: folderOf(tree), ...(branch === undefined ? {} : { branch }) }
}

/** Adds one post to this session's own file. Posts queue, so two at once never lose one. */
async function addPost($: Engine, kind: BoardPost['kind'], text: string): Promise<string> {
  const id = await $.session.id()
  const now = await $.clock.now()
  const { dir, repo } = await boardDir($)
  const path = `${dir}/${id}.jsonl`
  const post: BoardPost = { at: now, sessionId: id, ...(await whoAmI($, id, now)), kind, text: text.trim().slice(0, MAX_TEXT) }
  const work = writing.then(async () => {
    if (mine?.path !== path) {
      const had = await $.fs.read(path).catch(() => undefined)
      mine = { path, posts: typeof had === 'string' ? parsePosts(had) : [] }
    }
    const next = [...mine.posts, post]
    await $.fs.write(path, next.map(p => `${JSON.stringify(p)}\n`).join(''))
    mine = { path, posts: next }
  })
  writing = work.catch(() => undefined)
  await work
  return `posted (${kind}) to the board of ${repo}.`
}

/** Every session's posts on this repository's board, merged oldest first; a file that cannot be read is skipped. */
async function readBoard($: Engine): Promise<{ posts: BoardPost[]; repo: string }> {
  const { dir, repo } = await boardDir($)
  const entries = await $.fs.list(dir).catch(() => [])
  const lists = await Promise.all(
    entries
      .filter(e => e.kind === 'file' && e.name.endsWith('.jsonl'))
      .map(async e => {
        const text = await $.fs.read(`${dir}/${e.name}`).catch(() => undefined)
        return typeof text === 'string' ? parsePosts(text) : []
      }),
  )
  return { posts: merge(lists), repo }
}

async function onPost($: Engine, input: { kind?: unknown; text?: unknown }): Promise<string> {
  if (!isKind(input.kind)) return `board_post: kind must be one of ${KINDS.join(', ')}.`
  if (typeof input.text !== 'string' || input.text.trim() === '') return 'board_post: text is empty; nothing posted.'
  return addPost($, input.kind, input.text)
}

async function onRead($: Engine, input: { sinceMinutes?: unknown; kind?: unknown; limit?: unknown }): Promise<string> {
  const now = await $.clock.now()
  const { posts } = await readBoard($)
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  const picked = selectPosts(posts, {
    now,
    ...(num(input.sinceMinutes) === undefined ? {} : { sinceMinutes: num(input.sinceMinutes) }),
    ...(isKind(input.kind) ? { kind: input.kind } : {}),
    limit: num(input.limit) ?? 20,
  })
  return readText(picked, now, await $.session.id(), posts.length)
}

async function registerTools($: Engine): Promise<void> {
  if (isToolsOn) return
  isToolsOn = true
  const kind = { type: 'string', enum: [...KINDS] }
  await $.tool.register({
    name: 'board_post',
    description:
      "Post to this repository's shared board, read by every session on it (manager and lanes). Use for status, asks, rulings and done notes instead of editing a shared status file. Kinds: status, ask, ruling, done, note.",
    inputSchema: { type: 'object', properties: { kind, text: { type: 'string', description: '2,000 characters at most' } }, required: ['kind', 'text'] },
    isDeferred: true,
  })
  await $.tool.register({
    name: 'board_read',
    description: "Read this repository's shared board: every session's posts, oldest first. Check it for rulings and asks before deciding what another session may have settled.",
    inputSchema: {
      type: 'object',
      properties: { sinceMinutes: { type: 'number' }, kind, limit: { type: 'number', description: 'Newest posts to return, 20 when left out' } },
    },
    isDeferred: true,
  })
}

/** `board`, or `tareboard` when something other than tare already lists that name. */
async function freeName($: Engine): Promise<string> {
  const rows = (await $.command.list().catch(() => [])) as { name: string; source?: string; plugin?: string }[]
  const taken = rows.some(r => r.name === 'board' && (r.plugin === undefined ? ['builtin', 'user', 'project'].includes(r.source ?? '') : r.plugin !== 'tare'))
  return taken ? FALLBACK : 'board'
}

async function openPane($: Engine, v: BoardView): Promise<boolean> {
  return (await $.ui.open({ id: PANE, title: `Board · ${v.repo}`, rows: paneRows(v) }).catch(() => ({ isPlaced: false }))).isPlaced
}

async function load($: Engine): Promise<BoardView> {
  const { posts, repo } = await readBoard($)
  const had = await read($, viewAtom)
  const view: BoardView = { at: await $.clock.now(), repo, filter: had?.filter ?? '', posts }
  await update($, viewAtom, () => view)
  return view
}

async function clearDemo($: Engine): Promise<boolean> {
  if ((await read($, demoAtom)) === null) return false
  await update($, demoAtom, () => null)
  await $.ui.close({ id: PANE }).catch(() => undefined)
  return true
}

async function exportTo($: Engine, target: string): Promise<string> {
  const cwd = slash(root ?? (await $.session.cwd()))
  const path = /^([A-Za-z]:)?[\\/]/.test(target) ? slash(target) : `${cwd}/${slash(target)}`
  const now = await $.clock.now()
  const { posts, repo } = await readBoard($)
  await $.fs.write(path, markdownOf(posts, repo, await readTzOffset($, now).catch(() => 0)))
  return `${posts.length} posts written to ${path}.`
}

async function run($: Engine, args: string): Promise<string> {
  const ask = parseDemo(args, DEMO_IDS)
  if (ask !== null) {
    const help = demoHelp(command, DEMO_IDS, ask)
    if (help !== undefined) return help
    if (ask.kind === 'off') return (await clearDemo($)) ? 'demo off: the sample posts are cleared.' : 'demo off: nothing to clear.'
    const sample = sampleView(await $.clock.now())
    await update($, demoAtom, () => sample)
    return (await openPane($, sample)) ? `demo pane: the Board pane shows sample posts (Close or /${command} demo off clears it).` : 'demo pane: no surface placed the pane here.'
  }
  const m = /^\s*(post|export)(?:\s+([\s\S]*))?$/i.exec(args)
  const verb = m?.[1]?.toLowerCase()
  const rest = (m?.[2] ?? '').trim()
  if (verb === 'post') {
    const [first = '', ...words] = rest.split(/\s+/)
    const kind = isKind(first.toLowerCase()) && words.length > 0 ? (first.toLowerCase() as BoardPost['kind']) : 'note'
    const text = kind === 'note' && first.toLowerCase() !== 'note' ? rest : words.join(' ')
    return text === '' ? `/${command} post [kind] <text>: nothing to post.` : addPost($, kind, text)
  }
  if (verb === 'export') return rest === '' ? `/${command} export <path>: name the Markdown file to write.` : exportTo($, rest)
  const view = await load($)
  const now = await $.clock.now()
  if (await openPane($, view)) return `${view.posts.length} posts on the board of ${view.repo}: in the pane.`
  return [`${view.posts.length} posts on the board of ${view.repo}, newest first:`, ...[...view.posts].reverse().slice(0, 20).map(p => `  ${postLine(p, now)}`)].join('\n')
}

/** The refusal for a listed file, or undefined. Never throws: a guard that cannot tell lets the edit run. */
const refusal = (file: unknown): string | undefined => {
  try {
    if (typeof file !== 'string' || root === undefined || !isListed(globs, root, file)) return undefined
    return `board: ${folderOf(file)} is kept on the board, not in a file (boardFiles). Post with ${POST} { kind, text } instead; ${READ} shows the others' posts.`
  } catch {
    return undefined
  }
}

/** What `/board` answers, under whichever name got registered. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerBoard($: Engine, e: { args: string }) {
  return { text: await run($, e.args) }
}

export const register: Feature = (on, options, ctx) => {
  who = ctx
  globs = splitGlobs(options.files)
  root = undefined
  command = 'board'
  isToolsOn = false
  mine = undefined
  writing = Promise.resolve()

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    root = typeof e.cwd === 'string' && e.cwd !== '' ? slash(e.cwd) : undefined
    await guard($, ctx, 'command', async () => {
      command = await freeName($)
      await $.command.register({ name: command, description: "Board: this repository's posts from every session, newest first", argumentHint: '[post [kind] <text> | export <path> | demo <id>]' })
    })
    await guard($, ctx, 'tools', () => registerTools($))
    return started
  })

  // By name, not a tool matcher: the tools are registered at run time.
  on('tool.call', {}, async ($, e, next) => {
    const tool = String(e.tool)
    if (tool !== POST && tool !== READ) return next(e)
    const input = e as unknown as Record<string, unknown>
    try {
      return { result: tool === POST ? await onPost($, input) : await onRead($, input) }
    } catch (err) {
      log($, who, `${tool}: ${String(err)}`)
      return { result: `${tool === POST ? 'board_post' : 'board_read'} failed: the board files could not be ${tool === POST ? 'written' : 'read'}.` }
    }
  }).catch(($, e, next) => (next.called || (String(e.tool) !== POST && String(e.tool) !== READ) ? next(e) : { result: 'the board failed; see the debug log.' }))

  // The deliberate deny: only a file `files` lists, only while it is set.
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const no = globs.length === 0 ? undefined : refusal(e.file_path)
    return no === undefined ? next(e) : { deny: no }
  }).catch(($, e, next) => next(e))
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const no = globs.length === 0 ? undefined : refusal(e.file_path)
    return no === undefined ? next(e) : { deny: no }
  }).catch(($, e, next) => next(e))

  // Both names are hooked; only the one registered answers.
  on('command.run', { command: 'board' }, async ($, e, next) => (command === 'board' ? { text: await run($, e.args) } : next(e))).catch(() => ({ text: 'the command failed; see the debug log.' }))
  on('command.run', { command: FALLBACK }, async ($, e, next) => (command === FALLBACK ? { text: await run($, e.args) } : next(e))).catch(() => ({ text: 'the command failed; see the debug log.' }))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const sample = await read($, demoAtom)
    const v = sample ?? (await read($, viewAtom))
    const tag = sample === null ? '' : DEMO_TAG
    if (v === null) return <Text dimColor>{`Nothing read yet: /${command} reads the board.`}</Text>
    const shown = [...v.posts].reverse().filter(p => v.filter === '' || p.kind === v.filter)
    const now = await $.clock.now()
    const pick = (filter: string) => () => void (sample === null ? update($, viewAtom, x => (x === null ? x : { ...x, filter })) : update($, demoAtom, x => (x === null ? x : { ...x, filter })))
    return (
      <Box flexDirection="column" gap={1}>
        <Text weight="bold">{`${v.repo}: ${shown.length} of ${v.posts.length} posts, newest first${tag}`}</Text>
        <Box flexDirection="row" gap={1}>
          <Button key="kind-all" label={v.filter === '' ? '[all]' : 'all'} onPress={pick('')} />
          {KINDS.map(k => (
            <Button key={`kind-${k}`} label={v.filter === k ? `[${k}]` : k} onPress={pick(k)} />
          ))}
        </Box>
        <Box flexDirection="column">
          {shown.length === 0 && <Text dimColor>No posts.</Text>}
          {shown.map((p, i) => (
            <Text key={`post-${i}`} wrap="wrap">
              {postLine(p, now)}
            </Text>
          ))}
        </Box>
        <Box flexDirection="row" gap={1}>
          <Button key="refresh" label="Refresh" onPress={() => void (sample === null ? guard($, ctx, 'refresh', () => load($)) : undefined)} />
          <Button key="close" label="Close" role="dismiss" onPress={() => void (sample === null ? $.ui.close({ id: PANE }) : clearDemo($))} />
        </Box>
      </Box>
    )
  })
}

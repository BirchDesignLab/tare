// handoff: a fork writes the session's handoff from the prompt cache, a pane reviews it, Start
// fresh clears and fills the box with its resume prompt. Compactions keep the span they drop, searchable by the
// recall tool (mcp__tare__recall).

import { atom, read, update } from 'claude-code'
import type { EngineInterface, ModelUsage } from 'claude-code'

import type { Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import type { Who } from '../../shared/guard'
import { dataDir } from '../../shared/paths'
import { slash } from '../../shared/slash'
import { readTzOffset } from '../../shared/tz'
import { publish } from '../../shared/peers'
import { registerLoop } from './loop'
import { handoffBlock, readRulings, registerRulings, withRulings } from './rulings'
import { costOf, estMark, rebuildOf, tok, usd } from './price'
import type { HandoffDraft as Draft, State } from './state'
import {
  COMPACT_GUIDE,
  TRANSCRIPT_SYSTEM,
  dateOf,
  entriesOf,
  fillPath,
  fit,
  forkPrompt,
  freeName,
  newestOf,
  parseReply,
  resumePromptOf,
  search,
  spanText,
  transcriptPrompt,
} from './text'
import type { Sample } from './text'

type Engine = EngineInterface

const PANE = 'handoff'
const RECALL = 'mcp__tare__recall'
const MINUTE = 60_000
const draftAtom = atom({ plugin: 'tare', key: 'draft' } as const, null as State['draft'])
const busyAtom = atom({ plugin: 'tare', key: 'busy' } as const, null as State['busy'])
// A demo handoff (sample data, never written): the pane shows it in place of the real one until Close, Start fresh or `/handoff demo off`.
const demoAtom = atom({ plugin: 'tare', key: 'handoffDemo' } as const, null as State['handoffDemo'])

type Ttl = '5m' | '1h'
type Config = { dir: string; transcriptModel: string; recall: boolean; coldOfferTokens: number; cacheTtl: string }

const str = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback)
const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
const asTtl = (value: unknown): Ttl | undefined => (value === '5m' || value === '1h' ? value : undefined)

let cfg: Config = { dir: 'docs/handoffs', transcriptModel: '', recall: true, coldOfferTokens: 300_000, cacheTtl: 'auto' }
let ttl: Ttl = '1h'
// The last main-thread turn this process completed: a fork needs one (a snapshot to share), and a warm cache.
let lastMainAt: number | undefined
let isRecallOn = false
// Minutes as Date#getTimezoneOffset gives them, read at start (shared/tz.ts); the file name's date uses it.
let tzOffset: number | undefined
// Who the debug log names: the feature's ctx once registered.
let who: Who = 'handoff'

async function spanDir($: Engine): Promise<string> {
  return `${await dataDir($, 'handoff')}/compactions/${await $.session.id()}`
}

async function readTtl($: Engine): Promise<Ttl> {
  return asTtl(cfg.cacheTtl) ??
    asTtl(await $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL')) ??
    asTtl(await $.settings.read({ key: 'promptCacheTtl' }).catch(() => undefined)) ??
    // What the usage meter learned from an idle gap (one store for the plugin; the shared cacheTtl option's auto).
    asTtl(((await $.store.get('learnedTtl').catch(() => undefined)) as { ttl?: unknown } | undefined)?.ttl) ??
    '1h'
}

async function listed($: Engine, dir: string) {
  return $.fs.list(dir).catch(() => [])
}

async function sampleIn($: Engine, dir: string): Promise<Sample | undefined> {
  const name = newestOf((await listed($, dir)).filter(e => e.kind === 'file'))
  if (name === undefined) return undefined
  const text = await $.fs.read(`${dir}/${name}`).catch(() => undefined)

  return typeof text === 'string' ? { name, text } : undefined
}

/**
 * Registers the recall tool. At session start it goes in front: the first request has no cache to lose. After a
 * compaction mid-session it is deferred (named only, loaded through ToolSearch): a tool added in front changes the
 * tool list, and the cached system and tools prefix would be written again.
 */
async function registerRecall($: Engine, isDeferred: boolean): Promise<void> {
  if (isRecallOn || !cfg.recall) return
  await $.tool.register({
    name: 'recall',
    description:
      "Search what this session's compactions summarized away: the transcript before each compaction is saved whole. Give words or a phrase you remember (a file name, an error, a decision, a number); returns the best matching passages, oldest first.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words or a phrase to find' },
        limit: { type: 'number', description: 'Passages to return, 5 when left out (at most 12)' },
      },
      required: ['query'],
    },
    isDeferred,
  })
  isRecallOn = true
}

async function start($: Engine): Promise<void> {
  ttl = await readTtl($)
  await $.command.register({
    name: 'handoff',
    description: "Write this session's handoff (from the cache), review it, start fresh with its resume prompt",
    argumentHint: '[transcript | open | demo <id>]',
  })
  // A resumed session that compacted before: its saved spans are searchable again.
  if (cfg.recall && (await listed($, await spanDir($))).length > 0) await registerRecall($, false)
  tzOffset = await readTzOffset($, await $.clock.now()).catch(() => undefined)
}

// Opened under the person's command or press it is placed at any width; from a timer only on a wide terminal.
async function openPane($: Engine, rows: number): Promise<boolean> {
  return (await $.ui.open({ id: PANE, title: 'Handoff', rows: Math.min(Math.max(rows, 6), 40) }).catch(() => ({ isPlaced: false }))).isPlaced
}

const isWarm = (now: number): boolean => lastMainAt !== undefined && now - lastMainAt < (ttl === '1h' ? 60 : 5) * MINUTE - MINUTE

type Written = { reply: string; usage: ModelUsage; via: Draft['via']; model: string }

async function viaFork($: Engine, prompt: string): Promise<Written | 'no-snapshot' | string> {
  const r = await $.model.fork({ prompt })
  if (r.isAnswered) return { reply: r.text, usage: r.usage, via: 'fork', model: await $.session.model() }
  if (r.reason === 'nothing-to-fork') return 'no-snapshot'

  return r.reason === 'api-error' ? `the fork failed (${r.error}${r.status === null ? '' : ` ${r.status}`})` : `the fork came back with no text (${r.reason})`
}

async function viaTranscript($: Engine, o: { dir: string; today: string; sample?: Sample }): Promise<Written | string> {
  const messages = await $.session.messages()
  if (messages.length === 0) return 'nothing to hand off yet'
  const model = cfg.transcriptModel !== '' ? cfg.transcriptModel : await $.session.model()
  const transcript = fit(entriesOf(messages, 600), 360_000)
  const r = await $.model.complete({ model, system: TRANSCRIPT_SYSTEM, prompt: transcriptPrompt({ ...o, transcript }), maxTokens: 12_000 })
  if (r.isAnswered) return { reply: r.text, usage: r.usage, via: 'transcript', model }

  return r.reason === 'api-error' ? `the completion failed (${r.error}${r.status === null ? '' : ` ${r.status}`})` : `the completion came back with no text (${r.reason})`
}

/** Writes the handoff, saves it under the handoff folder, and opens it for review. */
async function writeHandoff($: Engine, mode: 'auto' | 'transcript', over?: string): Promise<void> {
  if ((await read($, busyAtom)) !== null) return
  const t0 = await $.clock.now()
  const root = slash(await $.session.root())
  const dirRel = slash(cfg.dir)
  const dir = /^([a-zA-Z]:)?\//.test(dirRel) ? dirRel : `${root}/${dirRel}`
  const useFork = mode === 'auto' && isWarm(t0)
  await update($, busyAtom, () => (useFork ? 'Writing the handoff from the cache...' : 'Writing the handoff from the transcript...'))
  await openPane($, 6)
  try {
    const sample = await sampleIn($, dir)
    const offset = tzOffset ?? (await readTzOffset($, t0).catch(() => 0))
    tzOffset = offset
    const today = dateOf(t0, offset)
    const rules = await readRulings($)
    const o = { dir: dirRel, today, rulings: handoffBlock(rules), ...(sample === undefined ? {} : { sample }) }
    let written: Written | 'no-snapshot' | string = useFork ? await viaFork($, forkPrompt(o)) : 'no-snapshot'
    if (written === 'no-snapshot') {
      await update($, busyAtom, () => 'Writing the handoff from the transcript...')
      written = await viaTranscript($, o)
    }
    if (typeof written === 'string') {
      $.ui.toast(`no handoff: ${written}.`, { timeoutMs: 8000 })
      await $.ui.close({ id: PANE }).catch(() => undefined)

      return
    }
    const { name = `${today}-session`, body } = parseReply(written.reply)
    // Write again keeps the file it replaces; a new handoff takes a free name.
    const path = over ?? `${dir}/${freeName(name, (await listed($, dir)).map(e => e.name))}`
    const rel = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path
    const text = fillPath(withRulings(body, rules), rel)
    await $.fs.write(path, text)
    const now = await $.clock.now()
    publish('handoff', { path, at: now })
    const u = written.usage
    const cost = costOf(written.model, u, ttl)
    const draft: Draft = {
      path,
      rel,
      text,
      resume: resumePromptOf(text),
      via: written.via,
      model: written.model,
      input: u.input_tokens,
      read: u.cache_read_input_tokens,
      written: u.cache_creation_input_tokens,
      output: u.output_tokens,
      cost: cost.usd,
      ...(cost.isEstimate ? { isEstimate: true } : {}),
      ms: now - t0,
      at: now,
    }
    await update($, draftAtom, () => draft)
    const isShown = await openPane($, text.split('\n').length + 5)
    $.ui.toast(savedToast(rel, isShown), { timeoutMs: 8000 })
  } finally {
    await update($, busyAtom, () => null)
  }
}

/**
 * Starts a handoff as `/handoff` (or `/handoff transcript`) does: opens the pane, writes in the background, and
 * resolves to the line the command answers. Another feature (usage-meter's Hand off button) calls it directly; it
 * is a function declaration because the engine follows `$` across files only into one.
 */
export async function startHandoff($: Engine, mode: 'auto' | 'transcript' = 'auto'): Promise<string> {
  if ((await read($, busyAtom)) !== null) return 'a handoff is being written already.'
  const now = await $.clock.now()
  // Opened here, under the person's command, so a narrow terminal places it too; the write fills it.
  await openPane($, 6)
  $.clock.after(0, () => {
    void writeHandoff($, mode).catch(err => {
      log($, who, `handoff write: ${String(err)}`)
      $.ui.toast(`no handoff: ${String(err)}`, { timeoutMs: 8000 })
    })
  })

  return mode === 'auto' && isWarm(now)
    ? 'writing the handoff from the cache (about a minute); it opens here for review.'
    : 'writing the handoff from the transcript (the cache is cold or this process has no turn to fork); it opens here for review.'
}

/** A Start fresh whose `/clear` has been asked and not yet seen to run: the box is filled when the session starts again from a clear. */
type Fresh = { resume: string; rel: string }
let waitingFresh: Fresh | undefined
const FRESH_EXPIRES_MS = 10 * 60_000

/**
 * /clear, then the resume prompt in the box: the person reads it and presses Enter (#79).
 *
 * The engine holds a queued command until the session's next submit, so `$.command.run` may not settle at idle (the same
 * queue as #29's Compact). This does not wait on it: it says `Queued: ...` and returns. A refusal is toasted when it comes.
 * The box is filled by `fillAfterClear`, from the `classic.SessionStart` with `source: 'clear'` that a /clear raises:
 * a fill made before the clear would not survive it. A wait no clear answers within ten minutes is dropped.
 */
async function startFresh($: Engine): Promise<void> {
  const d = await read($, draftAtom)
  if (d?.resume == null) return
  await $.ui.close({ id: PANE }).catch(() => undefined)
  const mine: Fresh = { resume: d.resume, rel: d.rel }
  waitingFresh = mine
  void $.command.run({ command: 'clear', args: '' }).then(
    () => undefined,
    err => {
      if (waitingFresh !== mine) return
      waitingFresh = undefined
      log($, who, `start fresh: ${String(err)}`)
      $.ui.toast(`Start fresh refused: ${String(err)}`, { timeoutMs: 8000 })
    },
  )
  // A refusal the engine gives at once, and a clear that ran inline, come before the word "Queued": it is said from the clock's next turn.
  $.clock.after(0, () => {
    if (waitingFresh !== mine) return
    $.ui.toast('Queued: /clear runs with your next message; the handoff prompt fills after.', { timeoutMs: 10_000 })
    $.clock.after(FRESH_EXPIRES_MS, () => {
      if (waitingFresh === mine) waitingFresh = undefined
    })
  })
}

/** The session started again from a /clear: the resume prompt of a waiting Start fresh goes in the box, once. */
async function fillAfterClear($: Engine): Promise<void> {
  const fresh = waitingFresh
  if (fresh === undefined) return
  waitingFresh = undefined
  const filled = await $.prompt.fill({ text: fresh.resume }).catch(() => ({ isFilled: false }))
  if (!filled.isFilled) $.ui.toast(`cleared; the resume prompt is in ${fresh.rel} under "Resume prompt".`, { timeoutMs: 10_000 })
}

const savedToast = (rel: string, isShown: boolean): string =>
  `saved ${rel}: ${isShown ? 'review it in the pane' : '/handoff open reviews it'}.`

const coldToast = (tokens: number, rebuild: number, isEstimate = false): string =>
  `resumed cold at ${tok(tokens)}: the first prompt writes it again, about ${usd(rebuild)}${estMark(isEstimate)}. /handoff writes a handoff from the transcript instead, no rebuild, and starts fresh from it.`

/** The ids `/handoff demo <id>` shows (tare's /tare check lists them). */
export const DEMO_IDS = ['pane', 'toast-saved', 'toast-cold'] as const
const DEMO_REL = 'docs/handoffs/10-23-26-demo.md'
const DEMO_BODY = [
  '# Handoff 10-23-26: demo',
  '',
  '## State',
  '',
  '- This is sample data: nothing was written and no model was called.',
  '- The cache pack is built; tests green.',
  '',
  '## Resume prompt',
  '',
  '```',
  'Continue the demo. Read {{HANDOFF}} first.',
  '```',
  '',
].join('\n')

/** The sample draft the demo pane shows: what a fork-written handoff looks like after the save. */
const demoDraft = (at: number): Draft => {
  const text = fillPath(DEMO_BODY, DEMO_REL)

  return {
    path: DEMO_REL,
    rel: DEMO_REL,
    text,
    resume: resumePromptOf(text),
    via: 'fork',
    model: 'claude-opus-5-5',
    input: 354,
    read: 288_808,
    written: 13_261,
    output: 4_551,
    cost: 0.26,
    ms: 41_000,
    at,
  }
}

/** Closes the demo pane and forgets the sample; true when there was one. */
async function clearDemo($: Engine): Promise<boolean> {
  if ((await read($, demoAtom)) === null) return false
  await update($, demoAtom, () => null)
  await $.ui.close({ id: PANE }).catch(() => undefined)

  return true
}

/** The pane's Start fresh on the sample: the resume prompt goes in the box, /clear is skipped. */
async function startFreshDemo($: Engine, d: Draft): Promise<void> {
  await clearDemo($)
  const filled = d.resume === null ? { isFilled: false } : await $.prompt.fill({ text: d.resume }).catch(() => ({ isFilled: false }))
  $.ui.toast(
    `demo: Start fresh would run /clear (skipped) and ${filled.isFilled ? 'put the resume prompt in the box (done)' : 'put the resume prompt in the box'}.`,
    { timeoutMs: 8000 },
  )
}

/** /handoff demo <id>: a surface through the real drawing code with sample data; nothing is written, forked or cleared. */
async function demo($: Engine, id: string): Promise<string> {
  if (id === 'off') return (await clearDemo($)) ? 'demo off: the sample handoff is cleared.' : 'demo off: nothing to clear.'
  if (id === 'toast-saved') {
    $.ui.toast(`${savedToast(DEMO_REL, true)} (demo)`, { timeoutMs: 8000 })

    return 'demo toast-saved: the saved toast is up.'
  }
  if (id === 'toast-cold') {
    $.ui.toast(`${coldToast(300_000, 2.4)} (demo)`, { timeoutMs: 15_000 })

    return 'demo toast-cold: the cold-resume toast is up.'
  }
  if (id === 'pane') {
    if ((await read($, busyAtom)) !== null) return 'a handoff is being written for real: try the demo after it.'
    const sample = demoDraft(await $.clock.now())
    await update($, demoAtom, () => sample)
    const isShown = await openPane($, DEMO_BODY.split('\n').length + 5)

    return isShown ? 'demo pane: the Handoff pane shows a sample handoff (Close or /handoff demo off clears it).' : 'demo pane: no surface placed the pane here.'
  }

  return `demo ids: ${[...DEMO_IDS, 'off'].join(', ')}`
}

const viaLine = (d: Draft): string =>
  [
    d.via === 'fork' ? `written from the cache (read ${tok(d.read)}, wrote ${tok(d.written)})` : `written from the transcript (${tok(d.input + d.read + d.written)} in)`,
    `${tok(d.output)} out`,
    `about ${usd(d.cost)}${estMark(d.isEstimate)}`,
    `${Math.round(d.ms / 1000)} s`,
    d.model,
  ].join(' · ')

/** What `/handoff` answers. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerHandoff($: Engine, e: { args: string }) {
  const arg = e.args.trim().toLowerCase()
  if (arg === 'demo' || arg.startsWith('demo ')) return { text: await demo($, arg.slice(4).trim()) }
  if (arg === 'open') {
    const d = await read($, draftAtom)
    if (d === null) return { text: 'no handoff yet in this session: /handoff writes one.' }
    await openPane($, d.text.split('\n').length + 5)

    return { text: `${d.rel} opened.` }
  }

  return { text: await startHandoff($, arg === 'transcript' ? 'transcript' : 'auto') }
}

export const register: Feature = (on, options, ctx) => {
  who = ctx
  cfg = {
    dir: str(options.dir, 'docs/handoffs').trim() || 'docs/handoffs',
    transcriptModel: str(options.transcriptModel, '').trim(),
    recall: options.recall !== false,
    coldOfferTokens: num(options.coldOfferTokens, 300_000),
    cacheTtl: str(options.cacheTtl, 'auto'),
  }

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, ctx, 'handoff start', () => start($))

    return started
  })

  on('turn.complete', {}, async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) lastMainAt = await $.clock.now()

    return done
  }).catch(($, e, next) => next(e))

  // After a /clear there is nothing to fork until the next turn ends.
  on('session.end', {}, async ($, e, next) => {
    if (e.reason === 'clear') lastMainAt = undefined

    return next(e)
  }).catch(($, e, next) => next(e))

  // A resume past the cache's TTL: the first prompt writes the whole context again. Say what a handoff costs instead.
  on('classic.SessionStart', {}, async ($, e, next) => {
    const answered = await next(e)
    if (e.source === 'clear') await guard($, ctx, 'handoff fill after clear', () => fillAfterClear($))
    const tokens = e.context_tokens ?? 0
    if (e.source === 'resume' && e.prompt_cache_likely_expired === true && cfg.coldOfferTokens > 0 && tokens >= cfg.coldOfferTokens) {
      const rebuild = e.estimated_cache_write_usd === undefined ? rebuildOf(e.model ?? '', tokens, ttl) : { usd: e.estimated_cache_write_usd, isEstimate: false }
      $.ui.toast(coldToast(tokens, rebuild.usd, rebuild.isEstimate), { timeoutMs: 15_000 })
    }

    return answered
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'handoff' }, async ($, e) => answerHandoff($, e))

  // File-backed compaction: the summarizer writes a handoff-shaped summary, and the span it replaces is saved whole.
  on('session.compact', {}, async ($, e, next) => {
    if (e.agentId !== undefined || !cfg.recall || !Array.isArray(e.messages)) return next(e)
    const compacted = await next({ ...e, instructions: [e.instructions, COMPACT_GUIDE].filter(Boolean).join('\n\n') })
    if (e.trigger === 'precompute' || compacted.skip !== undefined) return compacted
    await guard($, ctx, 'handoff compaction save', async () => {
      const dir = await spanDir($)
      const now = await $.clock.now()
      const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
      await $.fs.write(
        `${dir}/${stamp}.md`,
        spanText({ at: new Date(now).toISOString(), trigger: e.trigger, summary: compacted.messages[0]?.text ?? '', messages: e.messages }),
      )
      await registerRecall($, true)
    })

    return compacted
  }).catch(($, e, next) => next(e))

  // By name, not a tool matcher: the tool is registered at run time, so the declared MCP tools do not type it.
  on('tool.call', {}, async ($, e, next) => {
    if (String(e.tool) !== RECALL) return next(e)
    const input = e as unknown as { query?: unknown; limit?: unknown }
    const query = typeof input.query === 'string' ? input.query : ''
    const limit = Math.min(Math.max(Math.round(num(input.limit, 5)), 1), 12)
    const dir = await spanDir($)
    const names = (await listed($, dir)).filter(f => f.name.endsWith('.md')).map(f => f.name).sort()
    const files = (
      await Promise.all(names.map(async file => ({ file, text: await $.fs.read(`${dir}/${file}`).catch(() => '') })))
    ).map(f => ({ file: f.file, text: typeof f.text === 'string' ? f.text : '' }))
    if (files.length === 0) return { result: 'Nothing saved yet: this session has not compacted.' }
    const found = search(files, query, limit)
    if (found.length === 0) return { result: `No passage matches "${query}" in ${files.length} saved compaction${files.length === 1 ? '' : 's'}. Try other words.` }

    return {
      result: found
        .map(p => `[${p.file.replace(/\.md$/, '')} · entry ${p.index}]\n${p.text}`)
        .join('\n\n---\n\n'),
    }
  }).catch(($, e, next) =>
    next.called || String(e.tool) !== RECALL ? next(e) : { result: 'recall failed: the saved compactions could not be read.' },
  )

  registerLoop(on, { compactions: num(options.loopCompactions, 0), calls: num(options.loopCalls, 10) }, ctx)
  registerRulings(on, ctx)

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Markdown, Text } = $.ui.resolve(e)
    const busy = await read($, busyAtom)
    const sample = await read($, demoAtom)
    const isDemo = sample !== null
    const d = sample ?? (await read($, draftAtom))
    if (busy !== null) return <Text dimColor>{busy}</Text>
    if (d === null) return <Text dimColor>No handoff yet in this session: /handoff writes one.</Text>

    return (
      <Box flexDirection="column">
        <Text bold>{isDemo ? `${d.rel} (demo)` : d.rel}</Text>
        <Text dimColor wrap="wrap">
          {viaLine(d)}
        </Text>
        <Box flexDirection="row" gap={1}>
          {d.resume !== null && (
            <Button key="fresh" label="Start fresh" variant="primary" onPress={() => void (isDemo ? startFreshDemo($, d) : startFresh($))} />
          )}
          <Button
            key="again"
            label="Write again"
            onPress={() => {
              if (isDemo) {
                $.ui.toast('demo: Write again would rewrite the same file from the cache.', { timeoutMs: 6000 })

                return
              }
              void writeHandoff($, 'auto', d.path).catch(err => log($, ctx, `handoff write: ${String(err)}`))
            }}
          />
          <Button key="close" label="Close" role="dismiss" onPress={() => void (isDemo ? clearDemo($) : $.ui.close({ id: PANE }))} />
        </Box>
        {d.resume === null ? (
          <Text color="warning">No resume prompt found (a fenced block under "Resume prompt"): Start fresh needs one.</Text>
        ) : (
          <Text dimColor wrap="wrap">
            Start fresh runs /clear (this transcript stays on disk: /resume brings it back) and puts the resume prompt in the box.
          </Text>
        )}
        <Markdown text={d.text} />
      </Box>
    )
  })
}

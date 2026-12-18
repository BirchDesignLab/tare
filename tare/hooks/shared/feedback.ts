// The writer side of docs/feedback-format.md (format v1): one JSON line per signal, appended as it happens to
// <config>/tare/feedback/YYYY-MM/<emitter>-<session>.jsonl. `emit` never throws into its caller: a failure is
// logged and the record is lost. Every emitter honours the `feedback` feature: with it off, nothing is written.
//
// `$` goes only into function declarations here (see features/README.md, 3c), and `$.fs` has no append, so each file
// is read once per process, kept in memory and rewritten whole under a per-file promise chain. One process writes a
// file (its name holds the session), so nothing else races it.

import type { EngineInterface } from 'claude-code'

import { VERSION } from '../catalog'
import type { Ctx } from './feature'
import { log } from './guard'
import { dataDir } from './paths'

type Engine = EngineInterface

/** What an emitter hands over; the rest of the record is filled in. */
export type Signal = {
  /** The emitting part, `tare/<feature>`; default is the calling feature's. */
  source?: string
  /** `<area>:<what>`, lowercase, [a-z0-9:-] only. */
  signature: string
  /** One public-safe sentence, cut at 200 characters. */
  text?: string
  /** Flat facts: numbers, booleans, short enums. Anything else is dropped key by key. */
  detail?: Record<string, unknown>
  /** The record stands for this many events. */
  count?: number
}

export const MAX_TEXT = 200
const MAX_ENUM = 40

/** Text cut to the cap. */
export const cleanText = (text: string): string => text.slice(0, MAX_TEXT)

/** A flat object of numbers, booleans and short enum strings; a key with any other value is dropped. */
export const cleanDetail = (detail: Record<string, unknown>): Record<string, number | boolean | string> => {
  const out: Record<string, number | boolean | string> = {}
  for (const [key, value] of Object.entries(detail)) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key)) continue
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
    else if (typeof value === 'boolean') out[key] = value
    else if (typeof value === 'string' && value !== '' && value.length <= MAX_ENUM && !/[/\\\s]/.test(value)) out[key] = value
  }
  return out
}

/** `owner/name` from an origin URL (https, ssh or scp-like), or undefined. */
export const projectFrom = (url: string): string | undefined => {
  const m = /[:/]([^/:\s]+)\/([^/\s]+?)(?:\.git)?\/*$/.exec(url.trim())
  return m === null ? undefined : `${m[1]}/${m[2]}`
}

/** The last folder of a path, or undefined. */
const folderOf = (path: string): string | undefined => {
  const last = path.trim().replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop()
  return last === undefined || last === '' ? undefined : last
}

type Held = { text: string | undefined; chain: Promise<void> }

/** Per path: the file's text as this process wrote it, and the chain that serialises its writes. */
const held = new Map<string, Held>()
/** Per `<session> <emitter>`: the path opened first, so a long session keeps its month. */
const opened = new Map<string, string>()
/** Per session: the next sequence number. */
const seqs = new Map<string, number>()
/** Per cwd: its project, asked once. */
const projects = new Map<string, Promise<string | null>>()
/** Makes ids unique across processes that write the same session (a resume): the ids of an earlier process differ. */
const BOOT = Date.now().toString(36)

/** The origin remote's `owner/name`, else the repo root's folder name, else null. */
export async function projectOf($: Engine, cwd: string): Promise<string | null> {
  const known = projects.get(cwd)
  if (known !== undefined) return known
  const asked = (async (): Promise<string | null> => {
    try {
      const r = await $.process.run(['git', 'remote', 'get-url', 'origin'], { cwd, timeoutMs: 5000 })
      const named = r.exitCode === 0 ? projectFrom(r.stdout ?? '') : undefined
      if (named !== undefined) return named
    } catch {
      // no git, or no remote: the folder names it
    }
    try {
      const r = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { cwd, timeoutMs: 5000 })
      const folder = r.exitCode === 0 ? folderOf(r.stdout ?? '') : undefined
      if (folder !== undefined) return folder
    } catch {
      // not a repository
    }
    return null
  })()
  projects.set(cwd, asked)
  return asked
}

async function load($: Engine, path: string): Promise<string> {
  try {
    return String(await $.fs.read(path))
  } catch (err) {
    // Missing is fine; a file that is there and cannot be read must not be overwritten.
    const at = path.lastIndexOf('/')
    const names = await $.fs.list(path.slice(0, at)).catch(() => [])
    if (names.some(n => n.name === path.slice(at + 1))) throw err
    return ''
  }
}

async function append($: Engine, path: string, line: string): Promise<void> {
  let f = held.get(path)
  if (f === undefined) {
    f = { text: undefined, chain: Promise.resolve() }
    held.set(path, f)
  }
  const file = f
  const work = file.chain.then(async () => {
    if (file.text === undefined) file.text = await load($, path)
    const base = file.text === '' || file.text.endsWith('\n') ? file.text : `${file.text}\n`
    await $.fs.write(path, `${base}${line}\n`)
    file.text = `${base}${line}\n`
  })
  file.chain = work.catch(() => undefined)
  await work
}

const month = (ms: number): string => new Date(ms).toISOString().slice(0, 7)

/** Writes one signal record. Resolves once it is written or has failed; never rejects. */
export async function emit($: Engine, ctx: Ctx, rec: Signal): Promise<void> {
  try {
    if (!ctx.isOn('feedback')) return
    if (!/^[a-z0-9:-]+$/.test(rec.signature)) {
      log($, ctx, `feedback: not written, bad signature ${rec.signature.slice(0, 40)}`)
      return
    }
    const source = rec.source ?? `tare/${ctx.feature}`
    const session = await $.session.id()
    const now = await $.clock.now()
    const cwd = await $.session.cwd().catch(() => '')
    const project = cwd === '' ? null : await projectOf($, cwd)
    const detail = rec.detail === undefined ? {} : cleanDetail(rec.detail)
    const n = (seqs.get(session) ?? 0) + 1
    seqs.set(session, n)
    const record = {
      v: 1,
      id: `${session}:${BOOT}.${n}`,
      at: new Date(now).toISOString(),
      source,
      version: VERSION,
      session,
      signature: rec.signature,
      project,
      tool: 'tare',
      vendor: 'claude',
      ...(rec.count !== undefined && Number.isInteger(rec.count) && rec.count >= 1 ? { count: rec.count } : {}),
      ...(rec.text === undefined || rec.text === '' ? {} : { text: cleanText(rec.text) }),
      ...(Object.keys(detail).length === 0 ? {} : { detail }),
    }
    const emitter = source.replace(/\//g, '-')
    const key = `${session} ${emitter}`
    let path = opened.get(key)
    if (path === undefined) {
      path = `${await dataDir($, 'tare/feedback')}/${month(now)}/${emitter}-${session}.jsonl`
      opened.set(key, path)
    }
    await append($, path, JSON.stringify(record))
  } catch (err) {
    try {
      log($, ctx, `feedback: not written: ${String(err)}`)
    } catch {
      // the log itself failed: nothing more to do
    }
  }
}

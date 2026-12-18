// condense: a passing test, lint or build run with a long output reaches the model as its first and last lines, the
// whole output saved to a file under the config folder and named in one context line. Off until condenseMode is on.
// A failing run, an unrecognised command and a command ending "# condense-off" pass untouched; so does every result
// whenever anything here goes wrong.

import type { EngineInterface, ToolCallInput, ToolCallResult } from 'claude-code'

import type { Ctx, Feature } from '../../shared/feature'
import { log } from '../../shared/guard'
import { dataDir } from '../../shared/paths'
import { configOf, contextLine, cutStream, fullText, lineCount, plainRun } from './cut'
import type { Config } from './cut'
import { hasOptOut, isRunner, troubled } from './patterns'

type Ran = ToolCallResult

let cfg: Config
let who: Ctx
/** The next file number for this session's folder, seeded once from the files already there. */
let seq: { sid: string; n: number; ready: Promise<void> } | undefined

async function highest($: EngineInterface, dir: string): Promise<number> {
  let n = 0
  try {
    for (const f of await $.fs.list(dir)) {
      const m = /^(\d+)\.txt$/.exec(f.name)
      if (m !== null) n = Math.max(n, Number(m[1]))
    }
  } catch {
    // no folder yet
  }
  return n
}

async function nextPath($: EngineInterface): Promise<string> {
  const sid = (await $.session.id()).replace(/[^\w.-]/g, '_')
  const dir = `${await dataDir($, 'tare/condense')}/${sid}`
  if (seq === undefined || seq.sid !== sid) {
    const s = { sid, n: 0, ready: Promise.resolve() }
    s.ready = highest($, dir).then(h => {
      s.n = Math.max(s.n, h)
    })
    seq = s
  }
  const s = seq
  await s.ready
  s.n += 1
  return `${dir}/${s.n}.txt`
}

/** next's answer, condensed when it is a long passing run of a recognised runner; else the very same object. */
async function condensed($: EngineInterface, e: ToolCallInput, ran: Ran): Promise<Ran> {
  if (e.tool !== 'Bash' && e.tool !== 'PowerShell') return ran
  if (ran.deny !== undefined || ran.isError === true) return ran
  const command = typeof e.command === 'string' ? e.command : ''
  if (hasOptOut(command) || !isRunner(command, e.tool)) return ran
  const r = plainRun(ran.result)
  if (r === undefined) return ran
  const total = lineCount(r.stdout) + lineCount(r.stderr)
  if (total <= cfg.minLines || troubled(r.stdout) || troubled(r.stderr)) return ran
  const path = await nextPath($)
  const stdout = cutStream(r.stdout, path)
  const stderr = cutStream(r.stderr, path)
  if (stdout === undefined && stderr === undefined) return ran
  await $.fs.write(path, fullText(e.tool, command, r))
  log($, who, `${e.tool} run of ${total} lines condensed; full output in ${path}`)
  return {
    result: { ...r, stdout: stdout ?? r.stdout, stderr: stderr ?? r.stderr },
    // Core's read-only flag rides along (a hook's own answer carries none): radar, outside this hook, counts a call
    // without it as a write. Core's other markers (ref, text) name the record it made and do not.
    ...(ran.isReadOnly === undefined ? {} : { isReadOnly: ran.isReadOnly }),
    context: [...(ran.context ?? []), contextLine({ tool: e.tool, total, both: stdout !== undefined && stderr !== undefined, path })],
  } as Ran
}

export const register: Feature = (on, options, ctx) => {
  cfg = configOf(options)
  who = ctx
  seq = undefined
  if (!cfg.on) return

  on('tool.call', {}, async ($, e, next) => {
    const ran = await next(e)
    try {
      return await condensed($, e, ran)
    } catch (err) {
      try {
        log($, who, `left a result whole: ${String(err)}`)
      } catch {
        // the log itself failed: the result still goes back whole
      }
      return ran
    }
  }).catch(($, e, next) => {
    // Fail open. Nothing here throws after next; a throw from beneath it stands as it was.
    if (next.called) throw new Error('condense: tool hook failed after the call')
    log($, who, 'tool hook failed; call passed untouched')
    return next(e)
  })
}

// The command runner: one check, argv only, with a time limit, and what came of it. Shared by the edit check and the
// done gate (done.ts), so it knows nothing of either.

import type { EngineInterface } from 'claude-code'

import { launchArgv } from './winshell'

export type Outcome =
  | { kind: 'pass' }
  | { kind: 'fail'; exitCode: number; tail: string }
  | { kind: 'timeout' }
  | { kind: 'nostart'; why: string }

/** Longest line kept in a tail: a minified bundle's one line must not flood the context. */
const LINE_CHARS = 500
/** The rejection's slack: a run that rejected this close to its limit timed out, whatever the message says. */
const SLACK_MS = 250

/** The last `lines` lines of stdout then stderr, blank edges dropped, each line cut at 500 characters. */
export const tailOf = (stdout: string, stderr: string, lines: number): string => {
  const all = [stdout, stderr]
    .map(s => s.replace(/\s+$/, ''))
    .filter(s => s !== '')
    .join('\n')
    .split(/\r?\n/)
  while (all.length > 0 && (all[0] ?? '').trim() === '') all.shift()
  return all
    .slice(-lines)
    .map(l => (l.length > LINE_CHARS ? `${l.slice(0, LINE_CHARS - 1)}…` : l))
    .join('\n')
}

type Probe = Pick<EngineInterface, 'process' | 'clock' | 'env'>

/** Windows sets OS=Windows_NT for every process; an engine that cannot say is taken as not Windows. */
async function isWindows($: Probe): Promise<boolean> {
  try {
    return (await $.env.get('OS')) === 'Windows_NT'
  } catch {
    return false
  }
}

/** The engine's clock (a test's fake one), else the host's. */
async function nowOf($: Probe): Promise<number> {
  try {
    return await $.clock.now()
  } catch {
    return Date.now()
  }
}

/**
 * Runs `argv` in `cwd` with no shell, except that on Windows a .cmd or .bat program is started through `cmd /d /s /c`
 * (winshell.ts), which Node cannot start itself. Never rejects: a command that cannot start or outlasts `timeoutMs` is an outcome.
 * A non-zero exit keeps the last `lines` lines of its output.
 */
export async function runCheck($: Probe, argv: readonly string[], cwd: string, timeoutMs: number, lines: number): Promise<Outcome> {
  const started = await nowOf($)
  try {
    const launch = launchArgv(argv, await isWindows($))
    if ('refused' in launch) return { kind: 'nostart', why: launch.refused }
    const r = await $.process.run(launch.argv, { cwd, timeoutMs })
    if (r.exitCode === 0) return { kind: 'pass' }
    return { kind: 'fail', exitCode: r.exitCode, tail: tailOf(r.stdout ?? '', r.stderr ?? '', lines) }
  } catch (err) {
    const why = String(err instanceof Error ? err.message : err)
    if (/tim(ed|e)[ -]?out|ETIMEDOUT/i.test(why) || (await nowOf($)) - started >= timeoutMs - SLACK_MS) return { kind: 'timeout' }
    return { kind: 'nostart', why: why.slice(0, 80) }
  }
}

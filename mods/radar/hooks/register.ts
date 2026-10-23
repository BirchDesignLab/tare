import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { UiNotifyResult } from 'claude-code'

import type { Told } from '../types'
import { DEMO_NOTIFY_TEXT, DEMO_STATUS_MS, demoIds, demoStatusText, parseDemo } from './demo'
import {
  GIT_ARGV,
  PR_ARGV,
  USER_ARGV,
  answerGit,
  duration,
  eventsBetween,
  ghFailure,
  gitKey,
  isPending,
  matchAsk,
  movesCwd,
  noteText1,
  parseGit,
  parsePr,
  parseRuns,
  remoteKey,
  renderChecks,
  runsArgv,
  statusText,
} from './watch'
import type { Ask, Git, RadarEvent, Remote } from './watch'

type Config = { gitSeconds: number; ghSeconds: number; wake: boolean; answer: boolean; awayMinutes: number }

const num = (v: unknown, def: number, min: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : def)

const configOf = (o: Record<string, unknown>): Config => ({
  gitSeconds: num(o.gitSeconds, 30, 5),
  ghSeconds: num(o.ghSeconds, 60, 20),
  wake: o.wake !== false,
  answer: o.answerInPlace !== false,
  awayMinutes: num(o.awayMinutes, 5, 1),
})

const toldAtom = atom({ plugin: 'radar', key: 'told' } as const, { noted: false, remoteKey: '' } as Told)

const TICK_MS = 5_000
const SLEEPY_MS = 30 * 60_000
const NOT_REPO_MS = 5 * 60_000
/** Events wait this long for company before a wake-up, so checks and a review that land together make one turn. */
const GATHER_MS = 10_000
const MIN_WAKE_GAP_MS = 2 * 60_000
/** A git read younger than this answers the model's `git status` as it stands. */
const GIT_FRESH_MS = 3_000
const GH_FRESH_MS = 60_000

let cfg: Config = configOf({})
let ended = false

let git: Git | null = null
let gitRaw = ''
let gitAt = 0
let gitBusy = false
let nextGit = 0

let remote: Remote | null = null
let remoteAt = 0
let ghBusy = false
let nextGh = 0
let gh: 'unknown' | 'on' | 'off' = 'unknown'
let ghWhy = ''
let notGithub = false
let self = ''
/** How gh is started: `gh`, or what RADAR_GH says (a gh outside PATH, or a stand-in for a live test). */
let ghCmd: string[] = ['gh']

let busy = false
let lastActivity = 0
/** gitKey as a main turn ended: a change from it by the next prompt was made by someone else. */
let baselineGit = ''
let lastWriteAt = 0
let cwdUnsure = false
/** While a status demo is on: when it ends (clock ms). The watched state is never touched by a demo. */
let demoStatusUntil = 0

let queue: RadarEvent[] = []
let queuedAt = 0
let lastWake = 0
let noteDue = false

const log = ($: EngineInterface, text: string): void => $.ui.log(`radar: ${text}`, { to: 'debug' })

const guard = async ($: EngineInterface, what: string, fn: () => Promise<void>): Promise<void> => {
  try {
    await fn()
  } catch (err) {
    log($, `${what}: ${String(err)}`)
  }
}

const showStatus = async ($: EngineInterface): Promise<void> => {
  const now = await $.clock.now()
  $.ui.status(demoStatusUntil > now ? demoStatusText(now) : statusText(git, remote, now))
}

/** A native notification; where none is sent (the desktop has no surface for it), a toast with the same news. */
const notifyNews = async ($: EngineInterface, text: string): Promise<UiNotifyResult | null> => {
  const sent = await $.ui.notify(text, { title: 'radar' }).catch(() => null)
  if (sent === null || !sent.isSent) $.ui.toast(text, { timeoutMs: 15_000 })
  return sent
}

const pollGit = async ($: EngineInterface): Promise<void> => {
  if (gitBusy) return
  gitBusy = true
  try {
    const ran = await $.process.run([...GIT_ARGV], { timeoutMs: 10_000 })
    const now = await $.clock.now()
    if (ran.exitCode !== 0) {
      git = null
      nextGit = now + NOT_REPO_MS
    } else {
      const was = git
      git = parseGit(ran.stdout)
      gitRaw = ran.stdout
      gitAt = now
      if (baselineGit === '') baselineGit = gitKey(git)
      // A new head or branch: read the remote side soon, it is another PR or run set.
      if (was !== null && (was.oid !== git.oid || was.branch !== git.branch || was.upstream !== git.upstream)) nextGh = now
    }
    await showStatus($)
  } finally {
    gitBusy = false
  }
}

const viaGh = (argv: readonly string[]): string[] => [...ghCmd, ...argv.slice(1)]

const ghReady = (): boolean =>
  gh !== 'off' && !notGithub && git !== null && git.upstream !== null && git.branch !== null && git.oid !== null

const turnOffGh = ($: EngineInterface, why: string): void => {
  gh = 'off'
  ghWhy = why
  remote = null
  log($, `gh off: ${why}; git only`)
}

const isAway = (now: number): boolean => !busy && lastActivity > 0 && now - lastActivity > cfg.awayMinutes * 60_000

const pollGh = async ($: EngineInterface): Promise<void> => {
  if (ghBusy || !ghReady() || git === null) return
  ghBusy = true
  try {
    const branch = git.branch ?? ''
    const oid = git.oid ?? ''
    if (gh === 'unknown') {
      const who = await $.process.run(viaGh(USER_ARGV), { timeoutMs: 20_000 }).catch(() => null)
      if (who === null) return turnOffGh($, 'gh not found')
      if (who.exitCode !== 0) return turnOffGh($, 'gh not signed in')
      self = who.stdout.trim()
      gh = 'on'
    }
    const ran = await $.process.run(viaGh(PR_ARGV), { timeoutMs: 30_000 })
    let pr = null
    if (ran.exitCode === 0) pr = parsePr(ran.stdout)
    else {
      const why = ghFailure(ran.stderr)
      if (why === 'not-github') {
        notGithub = true
        remote = null
        log($, 'not a GitHub repo; git only')
        return
      }
      if (why === 'auth') return turnOffGh($, 'gh not signed in')
      if (why === 'other') {
        log($, `gh pr view: ${ran.stderr.trim().slice(0, 200)}`)
        return
      }
    }
    let runs: Remote['runs'] = []
    if (pr === null) {
      const r = await $.process.run(viaGh(runsArgv(branch, oid)), { timeoutMs: 30_000 })
      if (r.exitCode === 0) runs = parseRuns(r.stdout).filter(x => x.headSha === oid)
      else log($, `gh run list: ${r.stderr.trim().slice(0, 200)}`)
    }
    const next: Remote = { branch, oid, pr, runs }
    const found = eventsBetween(remote, next, self)
    const now = await $.clock.now()
    const first = remote === null
    remote = next
    remoteAt = now
    if (first && !(await read($, toldAtom)).noted) noteDue = true
    if (found.length > 0) {
      if (queue.length === 0) queuedAt = now
      queue = [...queue, ...found]
      if (isAway(now)) {
        await notifyNews($, found.map(f => f.text).join(' '))
      }
    }
    await showStatus($)
  } finally {
    ghBusy = false
  }
}

const wake = async ($: EngineInterface, now: number): Promise<void> => {
  if (queue.length === 0 || busy || !cfg.wake || ended) return
  if (now - queuedAt < GATHER_MS || now - lastWake < MIN_WAKE_GAP_MS) return
  if ((await $.session.turns()) === 0) return
  const lines = await takeLines($)
  lastWake = now
  await $.prompt.submit({
    text:
      `${lines.join('\n\n')}\n\n(radar starts a turn only when CI, a review or the PR it watches changes. ` +
      'If the work here was waiting on this, carry on; otherwise tell the user in a line and stop.)',
  })
}

const tick = async ($: EngineInterface): Promise<void> => {
  if (ended) return
  const now = await $.clock.now()
  const sleepy = !busy && now - lastActivity > SLEEPY_MS && !isPending(remote)
  if (now >= nextGit) {
    nextGit = now + (busy ? cfg.gitSeconds : sleepy ? 300 : cfg.gitSeconds * 2) * 1000
    await pollGit($)
  }
  if (ghReady() && now >= nextGh) {
    nextGh = now + cfg.ghSeconds * 1000
    await pollGh($)
    // The next read follows what this one found: soon while something runs, slower when all is quiet.
    if (!isPending(remote)) nextGh = now + (sleepy ? 600 : cfg.ghSeconds * 3) * 1000
  }
  await wake($, now)
}

/** Everything due to the model: the one-time note, then what finished. Taking them marks them told. */
const takeLines = async ($: EngineInterface): Promise<string[]> => {
  const lines: string[] = []
  if (noteDue) {
    noteDue = false
    await update($, toldAtom, t => ({ ...t, noted: true }))
    lines.push(noteText1(remote, cfg.gitSeconds, cfg.ghSeconds, cfg.wake))
  }
  if (queue.length > 0) {
    lines.push(`radar: ${queue.map(q => q.text).join(' ')}`)
    queue = []
  }
  if (lines.length > 0) await update($, toldAtom, t => ({ ...t, remoteKey: remoteKey(remote) }))
  return lines
}

/** The line beside a prompt: what finished, and the repo as it stands if it changed since the model last heard. */
const promptLines = async ($: EngineInterface): Promise<string[]> => {
  const now = await $.clock.now()
  if (now - gitAt > 10_000) await pollGit($)
  const told = await read($, toldAtom)
  const remoteMoved = remoteKey(remote) !== told.remoteKey
  const lines = await takeLines($)
  if (git === null) return lines
  const gitMoved = baselineGit !== '' && gitKey(git) !== baselineGit
  if (gitMoved || remoteMoved || lines.length > 0) {
    const why = [gitMoved ? 'the work tree changed since your last turn' : '', remoteMoved ? 'the PR or CI changed' : '']
      .filter(Boolean)
      .join('; ')
    lines.push(`radar, repo now: ${statusText(git, remote, now) ?? ''}${why === '' ? '' : ` (${why})`}.`)
    await update($, toldAtom, t => ({ ...t, remoteKey: remoteKey(remote) }))
  }
  baselineGit = gitKey(git)
  return lines
}

const age = (fromMs: number, now: number): string => (now - fromMs < 1000 ? 'just now' : `${duration(fromMs, now)} ago`)

const answerAsk = async ($: EngineInterface, ask: Ask) => {
  let now = await $.clock.now()
  if (ask.kind === 'git') {
    if (now - gitAt > GIT_FRESH_MS || gitAt <= lastWriteAt) await pollGit($)
    if (git === null) return null
    now = await $.clock.now()
    const how = ask.format === 'long' ? ' in short form (`git status --long` runs git itself)' : ''
    return {
      result: { stdout: answerGit(ask, git, gitRaw), stderr: '', interrupted: false },
      context: [
        `This output is from radar (a plugin), not the shell: the command did not run. radar read git itself ${age(gitAt, now)} and answered${how}; paths are from the repo root.`,
      ],
    }
  }
  if (gh !== 'on' || git === null || remote === null) return null
  if (now - remoteAt > GH_FRESH_MS) await pollGh($)
  const pr = remote?.pr ?? null
  if (pr === null || remote?.branch !== git.branch || (ask.pr !== null && ask.pr !== pr.number)) return null
  now = await $.clock.now()
  const running = pr.checks.some(c => c.bucket === 'pending')
  const tell = running
    ? ` Checks are still running: radar reads them every ${cfg.ghSeconds}s and tells you when they finish${cfg.wake ? ' (with a turn of its own if the session is idle)' : ''}, so end your turn rather than poll again.`
    : ''
  return {
    result: { stdout: renderChecks(pr, now), stderr: '', interrupted: false },
    context: [`This output is from radar (a plugin), not gh: the command did not run. radar read PR #${pr.number} ${age(remoteAt, now)}.${tell}`],
  }
}

const start = async ($: EngineInterface): Promise<void> => {
  ended = false
  lastActivity = await $.clock.now()
  const override = (await $.env.get('RADAR_GH'))?.trim() ?? ''
  ghCmd = override === '' ? ['gh'] : override.split(/\s+/)
  await $.command.register({
    name: 'radar',
    description: 'What radar sees: repo, PR, CI, and whether gh is on; /radar demo <notify|status|off> shows a surface with sample data',
    argumentHint: '[demo <id>]',
  })
  if ((await $.store.get('welcomed')) !== true) {
    await $.store.set('welcomed', true)
    // The engine puts the plugin's name in front of a toast.
    $.ui.toast('on: repo, PR and CI in the status entry; CI and reviews wake the session when they finish.', { timeoutMs: 15_000 })
  }
  $.clock.every(TICK_MS, () => void guard($, 'tick', () => tick($)))
  $.clock.after(0, () => void guard($, 'first read', () => tick($)))
}

// /radar demo <id>: the real notify path and the real status text with sample facts. Changes nothing radar watches.
const runDemo = async ($: EngineInterface, ask: NonNullable<ReturnType<typeof parseDemo>>): Promise<string> => {
  if (ask.kind === 'list') return `demo ids: ${demoIds()}`
  if (ask.kind === 'unknown') return `"${ask.text}" is not a demo id. ${demoIds()}`
  if (ask.kind === 'off') {
    demoStatusUntil = 0
    await showStatus($)
    return 'demo off.'
  }
  if (ask.id === 'notify') {
    const sent = await notifyNews($, DEMO_NOTIFY_TEXT)
    if (sent === null) return 'notify: not sent (failed)'
    return sent.isSent ? `notify: sent via ${sent.channel}` : `notify: not sent (${sent.reason})`
  }
  demoStatusUntil = (await $.clock.now()) + DEMO_STATUS_MS
  await showStatus($)
  // Back to the real entry when it ends (a poll in between would do the same).
  $.clock.after(DEMO_STATUS_MS + 100, () => void guard($, 'demo end', () => showStatus($)))
  return 'status (demo): sample status entry for 2 minutes; /radar demo off clears it.'
}

const report = async ($: EngineInterface): Promise<string> => {
  const now = await $.clock.now()
  const ghLine =
    gh === 'off' ? `gh off (${ghWhy}): git only` : notGithub ? 'not a GitHub repo: git only' : gh === 'on' ? `gh on as ${self}` : 'gh not checked yet'
  return [
    git === null ? 'Not in a git repo (checked every 5 minutes).' : `${statusText(git, remote, now) ?? ''}`,
    git === null ? '' : `git read ${age(gitAt, now)}${remote === null ? '' : `, PR/CI read ${age(remoteAt, now)}`}${git.upstream === null ? '' : `; ${ghLine}`}.`,
    git !== null && git.upstream === null ? 'No upstream: nothing remote to watch until the branch is pushed.' : '',
    queue.length > 0 ? `Waiting to tell the model: ${queue.map(q => q.text).join(' ')}` : '',
    `Wake-ups ${cfg.wake ? 'on' : 'off'}; in-place answers ${cfg.answer ? 'on' : 'off'}.`,
  ]
    .filter(Boolean)
    .join('\n')
}

// A load (and a reload) starts the watch over: the first reads after it are baselines, not news.
const reset = (): void => {
  ended = false
  git = null
  gitRaw = ''
  gitAt = 0
  nextGit = 0
  remote = null
  remoteAt = 0
  nextGh = 0
  gh = 'unknown'
  ghWhy = ''
  notGithub = false
  self = ''
  busy = false
  baselineGit = ''
  lastWriteAt = 0
  cwdUnsure = false
  demoStatusUntil = 0
  queue = []
  lastWake = 0
  noteDue = false
}

export const register: Register = (on, options) => {
  cfg = configOf(options)
  reset()

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await guard($, 'start', () => start($))
    return started
  })

  on('session.end', async ($, e, next) => {
    ended = true
    return next(e)
  })

  on('command.run', { command: 'radar' }, async ($, e) => {
    const demo = parseDemo(e.args)
    return { text: demo === null ? await report($) : await runDemo($, demo) }
  }).catch(() => ({ text: 'The report failed.' }))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) busy = true
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      busy = false
      lastActivity = await $.clock.now()
      // The baseline for "changed while idle": the tree as this turn left it.
      $.clock.after(0, () =>
        void guard($, 'baseline', async () => {
          await pollGit($)
          if (git !== null) baselineGit = gitKey(git)
        }),
      )
    }
    return done
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command !== undefined) return next(e)
    if (e.origin.kind === 'composer' || e.origin.kind === 'bridge') lastActivity = await $.clock.now()
    let lines: string[] = []
    try {
      lines = await promptLines($)
    } catch (err) {
      log($, `prompt: ${String(err)}`)
    }
    return next(lines.length === 0 ? e : { ...e, context: [...(e.context ?? []), ...lines] })
  }).catch(($, e, next) => {
    // A failure here must never drop the user's prompt.
    if (next.called) throw new Error('radar: prompt hook failed after the prompt entered')
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    if (e.tool === 'Bash' || e.tool === 'PowerShell') {
      const ask = cfg.answer && !cwdUnsure && e.run_in_background !== true ? matchAsk(e.command) : null
      if (ask !== null) {
        try {
          const answered = await answerAsk($, ask)
          if (answered !== null) {
            const lines = e.agentId === undefined ? await takeLines($) : []
            return { ...answered, context: [...answered.context, ...lines] }
          }
        } catch (err) {
          log($, `answer: ${String(err)}`)
        }
      }
      if (movesCwd(e.command)) cwdUnsure = true
    }
    const r = await next(e)
    try {
      const now = await $.clock.now()
      if (r.deny !== undefined) return r
      if (r.isReadOnly !== true) lastWriteAt = now
      if (r.text?.includes('Shell cwd was reset') === true) cwdUnsure = false
      const op = (r.result as { gitOperation?: { push?: unknown; pr?: unknown; commit?: unknown } } | undefined)?.gitOperation
      if (op?.push !== undefined || op?.pr !== undefined) nextGh = now + 5_000
      if (op !== undefined) nextGit = now
      // News that came mid-turn rides on the main thread's next tool result.
      if (e.agentId !== undefined) return r
      const lines = await takeLines($)
      return lines.length === 0 ? r : { ...r, context: [...(r.context ?? []), ...lines] }
    } catch (err) {
      log($, `after call: ${String(err)}`)
      return r
    }
  }).catch(($, e, next) => {
    if (next.called) throw new Error('radar: tool hook failed after the call')
    return next(e)
  })
}

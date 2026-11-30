// radar: zero-token watcher for git, the branch's PR and CI. Ported from mods/radar/hooks/register.ts: the status
// entry is tare's `radar` segment, log and guard are shared, the welcome toast is the entry module's.
// The hosted side has two providers (provider.ts): GitHub through gh, as radar always read it, and Azure DevOps
// through az and its azure-devops extension (azure.ts).

import { atom, read, update } from 'claude-code'
import type { EngineInterface, UiNotifyResult } from 'claude-code'

import { makeCtx } from '../../shared/feature'
import type { Ctx, Feature } from '../../shared/feature'
import { guard, log } from '../../shared/guard'
import { status } from '../../shared/status'
import {
  AZ_EXT_ARGV,
  azFailure,
  azJson,
  azOffReason,
  azPrRaw,
  azPrShowArgv,
  azPrToPr,
  azRunRaw,
  azSignInArgv,
  azWhoArgv,
  detectAzure,
  flagsMatch,
  matchAzAsk,
  parseAzPolicies,
  parseAzPrList,
  parseAzPrShow,
  parseAzRuns,
  parseAzThreads,
  parseAzWho,
  remoteArgv,
  remoteNameOf,
} from './azure'
import type { AzAsk, AzPr, AzRepo, AzSelf } from './azure'
import { DEMO_NOTIFY_TEXT, DEMO_STATUS_MS, demoHelp, demoStatusText, parseDemo } from './demo'
import type { DemoAsk } from './demo'
import { AZURE, GITHUB, hostedSeconds, providerOf } from './provider'
import type { ProviderChoice, ProviderId } from './provider'
import type { Told } from './state'
import {
  GIT_ARGV,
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
  statusText,
} from './watch'
import type { Ask, Git, Note, Pr, RadarEvent, Remote, Run } from './watch'

type Config = { gitSeconds: number; ghSeconds: number; wake: boolean; answer: boolean; awayMinutes: number; provider: ProviderChoice }

const num = (v: unknown, def: number, min: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : def)

const CHOICES: readonly ProviderChoice[] = ['auto', 'github', 'azure', 'off']

const configOf = (o: Record<string, unknown>): Config => ({
  gitSeconds: num(o.gitSeconds, 30, 5),
  ghSeconds: num(o.ghSeconds, 60, 20),
  wake: o.wake !== false,
  answer: o.answerInPlace !== false,
  awayMinutes: num(o.awayMinutes, 5, 1),
  provider: CHOICES.includes(o.provider as ProviderChoice) ? (o.provider as ProviderChoice) : 'auto',
})

const toldAtom = atom({ plugin: 'tare', key: 'told' } as const, { noted: false, remoteKey: '' } as Told)

const TICK_MS = 5_000
const SLEEPY_MS = 30 * 60_000
const NOT_REPO_MS = 5 * 60_000
/** Events wait this long for company before a wake-up, so checks and a review that land together make one turn. */
const GATHER_MS = 10_000
const MIN_WAKE_GAP_MS = 2 * 60_000
/** A git read younger than this answers the model's `git status` as it stands. */
const GIT_FRESH_MS = 3_000
const GH_FRESH_MS = 60_000

/** This load's ctx (set by register): what status, log and guard key on. */
let me: Ctx = makeCtx({ name: 'radar' }, 'flow', () => false)
let cfg: Config = configOf({})
let ended = false

let git: Git | null = null
let gitRaw = ''
let gitAt = 0
let gitBusy = false
let nextGit = 0

let remote: Remote | null = null
let remoteAt = 0
let hostBusy = false
let nextHost = 0
/** The hosted side (gh or az, per `prov`): not checked yet, on, or off for this load with `hostWhy`. */
let host: 'unknown' | 'on' | 'off' = 'unknown'
let hostWhy = ''
let notGithub = false
/** The signed-in name: gh's login, or az's display name (connectionData), `''` when unknown. */
let self = ''
/** How gh is started: `gh`, or what RADAR_GH says (a gh outside PATH, or a stand-in for a live test). */
let ghCmd: string[] = ['gh']

/** Which provider the hosted side reads. `auto` starts on GitHub and moves to Azure DevOps when the remote is there. */
let prov: ProviderId = 'github'
/** auto: the remote was looked at for Azure DevOps (once per load). */
let remoteLooked = false
let azRepo: AzRepo | null = null
let azSelf: AzSelf | null = null
/** How az is started: `az`, or what RADAR_AZ says. Without RADAR_AZ, a failed start tries `az.cmd` once (Windows). */
let azCmd: string[] = ['az']
let azTryCmd = true
/** The PR radar last saw on a branch: when it drops out of the active list, `az repos pr show` says merged or abandoned. */
let azLastPr: { branch: string; id: number } | null = null
/** az's last outputs, as printed: what answers the model's own `az ...` poll in place. */
let azPrListRaw = ''
let azPolicyRaw = ''
let azRunsRaw = ''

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

const showStatus = async ($: EngineInterface): Promise<void> => {
  const now = await $.clock.now()
  status($, me, demoStatusUntil > now ? demoStatusText(now) : statusText(git, remote, now))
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
      if (was !== null && (was.oid !== git.oid || was.branch !== git.branch || was.upstream !== git.upstream)) nextHost = now
    }
    await showStatus($)
  } finally {
    gitBusy = false
  }
}

const viaGh = (argv: readonly string[]): string[] => [...ghCmd, ...argv.slice(1)]

const hostReady = (): boolean =>
  cfg.provider !== 'off' && host !== 'off' && !notGithub && git !== null && git.upstream !== null && git.branch !== null && git.oid !== null

/** Seconds between hosted reads while something runs: the option, at the provider's floor (az starts slowly). */
const hostSeconds = (): number => hostedSeconds(prov, cfg.ghSeconds)

const turnOffHost = ($: EngineInterface, why: string): void => {
  host = 'off'
  hostWhy = why
  remote = null
  log($, me, `${providerOf(prov).tool} off: ${why}; git only`)
}

const isAway = (now: number): boolean => !busy && lastActivity > 0 && now - lastActivity > cfg.awayMinutes * 60_000

/** A hosted read's result: what finished since the last one goes in the queue (and a notification when away). */
const absorb = async ($: EngineInterface, next: Remote): Promise<void> => {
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
}

/** The Azure DevOps coordinates of the remote the branch tracks, null when it is not there (or git cannot say). */
const azureRemote = async ($: EngineInterface, g: Git): Promise<AzRepo | null> => {
  const ran = await $.process.run(remoteArgv(remoteNameOf(g.upstream)), { timeoutMs: 10_000 }).catch(() => null)
  return ran === null || ran.exitCode !== 0 ? null : detectAzure(ran.stdout)
}

/** auto, where gh cannot serve (missing, signed out, not a GitHub repo): is the remote on Azure DevOps? */
const toAzure = async ($: EngineInterface, g: Git): Promise<boolean> => {
  if (cfg.provider !== 'auto' || remoteLooked) return false
  remoteLooked = true
  const found = await azureRemote($, g)
  if (found === null) return false
  prov = 'azure'
  azRepo = found
  host = 'unknown'
  self = ''
  log($, me, `the remote is Azure DevOps (${found.org}/${found.project}/${found.repo}): watching with az`)
  return true
}

const pollGithub = async ($: EngineInterface, g: Git): Promise<void> => {
  const branch = g.branch ?? ''
  const oid = g.oid ?? ''
  if (host === 'unknown') {
    const who = await $.process.run(viaGh(GITHUB.whoArgv(null)), { timeoutMs: 20_000 }).catch(() => null)
    if (who === null) return (await toAzure($, g)) ? pollAzure($, g) : turnOffHost($, 'gh not found')
    if (who.exitCode !== 0) return (await toAzure($, g)) ? pollAzure($, g) : turnOffHost($, 'gh not signed in')
    self = who.stdout.trim()
    host = 'on'
  }
  const ran = await $.process.run(viaGh(GITHUB.prArgv(null, branch)), { timeoutMs: 30_000 })
  let pr = null
  if (ran.exitCode === 0) pr = parsePr(ran.stdout)
  else {
    const why = ghFailure(ran.stderr)
    if (why === 'not-github') {
      if (await toAzure($, g)) return pollAzure($, g)
      notGithub = true
      remote = null
      log($, me, 'not a GitHub repo; git only')
      return
    }
    if (why === 'auth') return turnOffHost($, 'gh not signed in')
    if (why === 'other') {
      log($, me, `gh pr view: ${ran.stderr.trim().slice(0, 200)}`)
      return
    }
  }
  let runs: Remote['runs'] = []
  if (pr === null) {
    const r = await $.process.run(viaGh(GITHUB.runsArgv(null, branch, oid)), { timeoutMs: 30_000 })
    if (r.exitCode === 0) runs = parseRuns(r.stdout).filter(x => x.headSha === oid)
    else log($, me, `gh run list: ${r.stderr.trim().slice(0, 200)}`)
  }
  await absorb($, { branch, oid, pr, runs })
}

type Ran = { exitCode: number; stdout: string; stderr: string }

/** One az call; null when it could not start (or timed out). Without RADAR_AZ, a first failed start retries as az.cmd. */
const runAz = async ($: EngineInterface, argv: readonly string[]): Promise<Ran | null> => {
  const rest = argv.slice(1)
  try {
    return await $.process.run([...azCmd, ...rest], { timeoutMs: AZURE.timeoutMs })
  } catch {
    if (!azTryCmd) return null
    azTryCmd = false
    try {
      const ran = await $.process.run(['az.cmd', ...rest], { timeoutMs: AZURE.timeoutMs })
      azCmd = ['az.cmd']
      return ran
    } catch {
      return null
    }
  }
}

/** A failed az read after the checks: signed out or the extension gone turn az off; anything else waits for the next read. */
const azFailed = ($: EngineInterface, what: string, stderr: string, r: AzRepo): void => {
  const why = azFailure(stderr)
  if (why === 'auth') return turnOffHost($, `az not signed in to ${r.org}`)
  if (why === 'extension') return turnOffHost($, 'azure-devops extension missing')
  log($, me, `${what}: ${stderr.trim().slice(0, 200)}`)
}

/** The PR's notes as last read, kept when a threads read fails, so a failed read is not news. */
const notesBefore = (id: number): Note[] => (remote?.pr?.number === id ? remote.pr.notes : [])

const pollAzure = async ($: EngineInterface, g: Git): Promise<void> => {
  const r = azRepo
  if (r === null) return
  const branch = g.branch ?? ''
  const oid = g.oid ?? ''
  if (host === 'unknown') {
    // Three checks, once per load, so the off-reason says which: no az, no extension, not signed in.
    const ext = await runAz($, AZ_EXT_ARGV)
    if (ext === null) return turnOffHost($, 'az not found')
    if (ext.exitCode !== 0) return turnOffHost($, 'azure-devops extension missing')
    const signIn = await runAz($, azSignInArgv(r))
    if (signIn === null) return turnOffHost($, 'az not found')
    if (signIn.exitCode !== 0) return turnOffHost($, azOffReason(signIn.stderr, r))
    const who = await runAz($, azWhoArgv(r))
    azSelf = who !== null && who.exitCode === 0 ? parseAzWho(who.stdout) : null
    self = azSelf?.name ?? ''
    if (azSelf === null) log($, me, 'az: could not read who is signed in (connectionData); own comments may count as news')
    host = 'on'
  }
  const ran = await runAz($, AZURE.prArgv(r, branch))
  if (ran === null) return log($, me, 'az repos pr list did not start or timed out')
  if (ran.exitCode !== 0) return azFailed($, 'az repos pr list', ran.stderr, r)
  azPrListRaw = ran.stdout
  let base: AzPr | null = parseAzPrList(ran.stdout, r)
  if (base === null && azLastPr !== null && azLastPr.branch === branch) {
    // The PR radar watched left the active list: completed (merged) or abandoned.
    const shown = await runAz($, azPrShowArgv(r, azLastPr.id))
    const p = shown !== null && shown.exitCode === 0 ? parseAzPrShow(shown.stdout, r) : null
    if (p !== null && p.status !== 'active') base = p
  }
  if (base !== null) azLastPr = { branch, id: base.id }
  let pr: Pr | null = null
  let runs: Run[] = []
  if (base !== null && base.status === 'active') {
    const ids = { number: base.id, projectId: base.projectId, repositoryId: base.repositoryId }
    // The policies and the threads are independent: read them side by side (az starts slowly).
    const [pol, thr] = await Promise.all([runAz($, AZURE.checksArgv(r, ids)), runAz($, AZURE.notesArgv(r, ids))])
    if (pol === null) return log($, me, 'az repos pr policy list did not start or timed out')
    if (pol.exitCode !== 0) return azFailed($, 'az repos pr policy list', pol.stderr, r)
    azPolicyRaw = pol.stdout
    let notes = notesBefore(base.id)
    if (thr !== null && thr.exitCode === 0) {
      try {
        notes = parseAzThreads(thr.stdout, azSelf)
      } catch (err) {
        log($, me, `az devops invoke (threads): ${String(err)}`)
      }
    } else log($, me, `az devops invoke (threads): ${thr === null ? 'did not start' : thr.stderr.trim().slice(0, 200)}`)
    pr = azPrToPr(base, parseAzPolicies(pol.stdout, r), notes)
  } else if (base !== null) {
    pr = azPrToPr(base, { checks: [], review: 'none' }, [])
  } else {
    const rr = await runAz($, AZURE.runsArgv(r, branch, oid))
    if (rr !== null && rr.exitCode === 0) {
      azRunsRaw = rr.stdout
      runs = parseAzRuns(rr.stdout, r).filter(x => x.headSha === oid)
    } else log($, me, `az pipelines runs list: ${rr === null ? 'did not start' : rr.stderr.trim().slice(0, 200)}`)
  }
  await absorb($, { branch, oid, pr, runs })
}

const pollHosted = async ($: EngineInterface): Promise<void> => {
  if (hostBusy || !hostReady() || git === null) return
  hostBusy = true
  try {
    const g = git
    if (prov === 'azure') {
      if (azRepo === null) {
        azRepo = await azureRemote($, g)
        if (azRepo === null) return turnOffHost($, 'the remote is not Azure DevOps')
      }
      return await pollAzure($, g)
    }
    return await pollGithub($, g)
  } finally {
    hostBusy = false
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
  if (hostReady() && now >= nextHost) {
    nextHost = now + hostSeconds() * 1000
    await pollHosted($)
    // The next read follows what this one found: soon while something runs, slower when all is quiet.
    if (!isPending(remote)) nextHost = now + (sleepy ? 600 : hostSeconds() * 3) * 1000
  }
  await wake($, now)
}

/** Everything due to the model: the one-time note, then what finished. Taking them marks them told. */
const takeLines = async ($: EngineInterface): Promise<string[]> => {
  const lines: string[] = []
  if (noteDue) {
    noteDue = false
    await update($, toldAtom, t => ({ ...t, noted: true }))
    lines.push(noteText1(remote, cfg.gitSeconds, hostSeconds(), cfg.wake, providerOf(prov)))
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

/** The model's own `az ...` poll, answered from az's output as radar last read it (fresh within AZURE.freshMs). */
const answerAz = async ($: EngineInterface, ask: AzAsk) => {
  if (prov !== 'azure' || host !== 'on' || git === null || remote === null || azRepo === null) return null
  if (!flagsMatch(ask.flags, azRepo)) return null
  let now = await $.clock.now()
  if (now - remoteAt > AZURE.freshMs) await pollHosted($)
  if (remote === null || git === null || remote.branch !== git.branch) return null
  const pr = remote.pr
  let stdout: string | null = null
  let what = ''
  if (ask.what === 'policy' && pr !== null && pr.state === 'OPEN' && ask.id === pr.number && azPolicyRaw !== '') {
    stdout = azPolicyRaw
    what = `PR #${pr.number}'s policies`
  } else if (ask.what === 'pr-show' && pr !== null && ask.id === pr.number && azPrListRaw !== '') {
    const raw = azPrRaw(azPrListRaw, pr.number)
    if (raw !== undefined) stdout = azJson(raw)
    what = `PR #${pr.number} (from its \`az repos pr list\` read)`
  } else if (ask.what === 'pr-list' && ask.branch === git.branch && azPrListRaw !== '') {
    stdout = azPrListRaw
    what = `the active PRs from ${git.branch}`
  } else if (ask.what === 'runs-list' && pr === null && ask.branch === git.branch && azRunsRaw !== '') {
    stdout = ask.top === null ? azRunsRaw : azJson((JSON.parse(azRunsRaw) as unknown[]).slice(0, ask.top))
    what = `the 10 newest pipeline runs on ${git.branch}`
  } else if (ask.what === 'runs-show' && pr === null && azRunsRaw !== '') {
    const raw = azRunRaw(azRunsRaw, ask.id)
    if (raw !== undefined) stdout = azJson(raw)
    what = `run ${ask.id}`
  }
  if (stdout === null) return null
  now = await $.clock.now()
  const tell = isPending(remote)
    ? ` ${pr !== null ? 'Checks are' : 'Pipeline runs are'} still running: radar reads them every ${hostSeconds()}s and tells you when they finish${cfg.wake ? ' (with a turn of its own if the session is idle)' : ''}, so end your turn rather than poll again.`
    : ''
  return {
    result: { stdout, stderr: '', interrupted: false },
    context: [`This output is from radar (a plugin), not az: the command did not run. radar read ${what} ${age(remoteAt, now)}.${tell}`],
  }
}

const answerAsk = async ($: EngineInterface, ask: Ask | AzAsk) => {
  if (ask.kind === 'az') return answerAz($, ask)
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
  if (prov !== 'github' || host !== 'on' || git === null || remote === null) return null
  if (now - remoteAt > GH_FRESH_MS) await pollHosted($)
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
  const azOverride = (await $.env.get('RADAR_AZ'))?.trim() ?? ''
  azCmd = azOverride === '' ? ['az'] : azOverride.split(/\s+/)
  azTryCmd = azOverride === ''
  await $.command.register({
    name: 'radar',
    description: 'What radar sees: repo, PR, CI, and whether gh is on; /radar demo <notify|status|off> shows a surface with sample data',
    argumentHint: '[demo <id>]',
  })
  $.clock.every(TICK_MS, () => void guard($, me, 'tick', () => tick($)))
  $.clock.after(0, () => void guard($, me, 'first read', () => tick($)))
}

// /radar demo <id>: the real notify path and the real status text with sample facts. Changes nothing radar watches.
const runDemo = async ($: EngineInterface, ask: DemoAsk): Promise<string> => {
  const help = demoHelp(ask)
  if (help !== undefined) return help
  if (ask.kind === 'off') {
    demoStatusUntil = 0
    await showStatus($)
    return 'demo off.'
  }
  if (ask.kind !== 'id') return ''
  if (ask.id === 'notify') {
    const sent = await notifyNews($, DEMO_NOTIFY_TEXT)
    if (sent === null) return 'notify: not sent (failed)'
    return sent.isSent ? `notify: sent via ${sent.channel}` : `notify: not sent (${sent.reason})`
  }
  demoStatusUntil = (await $.clock.now()) + DEMO_STATUS_MS
  await showStatus($)
  // Back to the real entry when it ends (a poll in between would do the same).
  $.clock.after(DEMO_STATUS_MS + 100, () => void guard($, me, 'demo end', () => showStatus($)))
  return 'status (demo): sample status entry for 2 minutes; /radar demo off clears it.'
}

/** `/radar`'s word on the hosted side: GitHub's lines as they always read, Azure DevOps' with the org and project. */
const hostLine = (): string => {
  if (cfg.provider === 'off') return 'PR and CI watch off (provider off): git only'
  if (prov === 'azure') {
    const where = azRepo === null ? '' : ` (Azure DevOps ${azRepo.org}/${azRepo.project})`
    if (host === 'off') return `az off (${hostWhy}): git only`
    return host === 'on' ? `az on${self === '' ? '' : ` as ${self}`}${where}` : `az not checked yet${where}`
  }
  return host === 'off' ? `gh off (${hostWhy}): git only` : notGithub ? 'not a GitHub repo: git only' : host === 'on' ? `gh on as ${self}` : 'gh not checked yet'
}

const report = async ($: EngineInterface): Promise<string> => {
  const now = await $.clock.now()
  const ghLine = hostLine()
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
  nextHost = 0
  host = 'unknown'
  hostWhy = ''
  notGithub = false
  self = ''
  prov = cfg.provider === 'azure' ? 'azure' : 'github'
  remoteLooked = false
  azRepo = null
  azSelf = null
  azLastPr = null
  azPrListRaw = ''
  azPolicyRaw = ''
  azRunsRaw = ''
  busy = false
  baselineGit = ''
  lastWriteAt = 0
  cwdUnsure = false
  demoStatusUntil = 0
  queue = []
  lastWake = 0
  noteDue = false
}

export const register: Feature = (on, options, ctx) => {
  me = ctx
  cfg = configOf(options)
  reset()

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, me, 'start', () => start($))
    return started
  })

  on('session.end', {}, async ($, e, next) => {
    ended = true
    return next(e)
  })

  on('command.run', { command: 'radar' }, async ($, e) => {
    const demo = parseDemo(e.args)
    return { text: demo === null ? await report($) : await runDemo($, demo) }
  }).catch(() => ({ text: 'The report failed.' }))

  on('turn.start', {}, async ($, e, next) => {
    if (e.agentId === undefined) busy = true
    return next(e)
  })

  on('turn.complete', {}, async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      busy = false
      lastActivity = await $.clock.now()
      // The baseline for "changed while idle": the tree as this turn left it.
      $.clock.after(0, () =>
        void guard($, me, 'baseline', async () => {
          await pollGit($)
          if (git !== null) baselineGit = gitKey(git)
        }),
      )
    }
    return done
  })

  on('prompt.submit', {}, async ($, e, next) => {
    if (e.command !== undefined) return next(e)
    if (e.origin.kind === 'composer' || e.origin.kind === 'bridge') lastActivity = await $.clock.now()
    let lines: string[] = []
    try {
      lines = await promptLines($)
    } catch (err) {
      log($, me, `prompt: ${String(err)}`)
    }
    return next(lines.length === 0 ? e : { ...e, context: [...(e.context ?? []), ...lines] })
  }).catch(($, e, next) => {
    // A failure here must never drop the user's prompt.
    if (next.called) throw new Error('radar: prompt hook failed after the prompt entered')
    return next(e)
  })

  on('tool.call', {}, async ($, e, next) => {
    if (e.tool === 'Bash' || e.tool === 'PowerShell') {
      const ask = cfg.answer && !cwdUnsure && e.run_in_background !== true ? (matchAsk(e.command) ?? (prov === 'azure' ? matchAzAsk(e.command) : null)) : null
      if (ask !== null) {
        try {
          const answered = await answerAsk($, ask)
          if (answered !== null) {
            const lines = e.agentId === undefined ? await takeLines($) : []
            return { ...answered, context: [...answered.context, ...lines] }
          }
        } catch (err) {
          log($, me, `answer: ${String(err)}`)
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
      const azCreate = (e.tool === 'Bash' || e.tool === 'PowerShell') && /(^|[\s;&|(])az\s+repos\s+pr\s+create\b/.test(e.command)
      if (op?.push !== undefined || op?.pr !== undefined || azCreate) nextHost = now + 5_000
      if (op !== undefined) nextGit = now
      // News that came mid-turn rides on the main thread's next tool result.
      if (e.agentId !== undefined) return r
      const lines = await takeLines($)
      return lines.length === 0 ? r : { ...r, context: [...(r.context ?? []), ...lines] }
    } catch (err) {
      log($, me, `after call: ${String(err)}`)
      return r
    }
  }).catch(($, e, next) => {
    if (next.called) throw new Error('radar: tool hook failed after the call')
    return next(e)
  })
}

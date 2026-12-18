// radar: zero-token watcher for git, the branch's PR and CI. The status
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
import { OVERLAP_FIRST_MS, forgetOverlapTold, overlapDue, overlapLine, overlapReport, refreshOverlap, resetOverlap } from './overlap'
import { AZURE, GITHUB, hostedSeconds, providerOf } from './provider'
import { publishRemote, resetPub } from './pub'
import type { ProviderChoice, ProviderId } from './provider'
import type { Seen, Told } from './state'
import {
  GIT_ARGV,
  NO_STAKE,
  answerGit,
  duration,
  endStake,
  eventsBetween,
  gainStake,
  ghFailure,
  gitKey,
  githubRepo,
  headOwner,
  headsArgv,
  lanesOf,
  parseBranchPr,
  parseHeads,
  pushTarget,
  validBranch,
  isPending,
  matchAsk,
  movesCwd,
  noteText1,
  parseGit,
  botsArgv,
  markBots,
  parseBots,
  parsePr,
  parseRuns,
  prArgvFor,
  prHeadBranch,
  remoteKey,
  remoteText,
  renderChecks,
  stakeLive,
  stakeMatches,
  isForeignDefaultNews,
  statusParts,
  statusText,
} from './watch'
import type { Ask, Git, Lane, Note, Pr, RadarEvent, Remote, Run, Stake } from './watch'

type Config = {
  gitSeconds: number
  ghSeconds: number
  wake: boolean
  answer: boolean
  awayMinutes: number
  provider: ProviderChoice
  stakeHours: number
  wakeIdleMinutes: number
  wakeContextK: number
  overlap: boolean
  overlapBase: string
}

const num = (v: unknown, def: number, min: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : def)

const CHOICES: readonly ProviderChoice[] = ['auto', 'github', 'azure', 'off']

const configOf = (o: Record<string, unknown>): Config => ({
  gitSeconds: num(o.gitSeconds, 30, 5),
  ghSeconds: num(o.ghSeconds, 60, 20),
  wake: o.wake !== false,
  answer: o.answerInPlace !== false,
  awayMinutes: num(o.awayMinutes, 5, 1),
  provider: CHOICES.includes(o.provider as ProviderChoice) ? (o.provider as ProviderChoice) : 'auto',
  stakeHours: num(o.stakeHours, 4, 0.25),
  wakeIdleMinutes: num(o.wakeIdleMinutes, 60, 5),
  wakeContextK: num(o.wakeContextK, 150, 20),
  overlap: o.overlap !== false,
  overlapBase: typeof o.overlapBase === 'string' ? o.overlapBase.trim() : '',
})

const toldAtom = atom({ plugin: 'tare', key: 'told' } as const, { noted: false, remoteKey: '' } as Told)
/** What this session has a stake in: only news on it starts a turn of its own (state.d.ts Stake). */
const stakeAtom = atom({ plugin: 'tare', key: 'stake' } as const, NO_STAKE as Stake)

/**
 * What was read and not yet told, kept across a reload (state.d.ts Seen): the load that follows compares its first read
 * with it (CI finishing in between is news, not a baseline) and tells what was still waiting for its wake-up.
 */
const seenAtom = atom({ plugin: 'tare', key: 'seen' } as const, { remote: null, lanes: [], queue: [], queuedAt: 0, lastWake: 0 } as Seen)

const TICK_MS = 5_000
const SLEEPY_MS = 30 * 60_000
const SLEEPY_HOST_MS = 600_000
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
/** The git read under way, if any. */
let gitRun: Promise<void> | null = null
let nextGit = 0

let remote: Remote | null = null
let remoteAt = 0
/** `prior`: what the load before read of this lane, until this load has read it once. */
type Watch = { lane: Lane; remote?: string; snapshot: Remote | null; prior: Remote | null; at: number; failures: number; retryAt: number }
const watches = new Map<string, Watch>()
let stake: Stake = NO_STAKE
/** What the load before read of the checked-out branch, until this load has read it once (a read of another branch drops it). */
let priorRemote: Remote | null = null
/** What the load before read of each staked lane (by its key), taken by the lane's watch when it starts. */
const priorLanes = new Map<string, Remote>()
/** What was last written to the seen atom, so an unchanged state is not written again. */
let seenJson = ''

/** A reset also retires any reads still in flight. */
function invalidate(): void {
  watches.clear()
  stake = NO_STAKE
}

const folderReady = (g: Git): boolean => g.upstream !== null && g.branch !== null && validBranch(g.branch) && g.oid !== null

function syncWatches(s: Stake, now: number): void {
  stake = s
  const live = new Set<string>()
  if (stakeLive(s, now) && git !== null && cfg.provider !== 'off') {
    for (const lane of lanesOf(s)) {
      if (lane.branch && (!validBranch(lane.branch) || (lane.branch === git.branch && folderReady(git)))) continue
      const key = JSON.stringify(lane)
      live.add(key)
      if (!watches.has(key)) {
        watches.set(key, { lane, snapshot: null, prior: priorLanes.get(key) ?? null, at: 0, failures: 0, retryAt: 0 })
        priorLanes.delete(key)
      }
    }
  }
  for (const key of watches.keys()) if (!live.has(key)) watches.delete(key)
}

/**
 * Writes what was read and not yet told to the seen atom, when it changed: a reload at any point after this loses
 * neither a finish that lands before the new load's first read nor news still gathering for its wake-up.
 */
async function keepSeen($: EngineInterface): Promise<void> {
  const seen: Seen = {
    remote: remote ?? priorRemote,
    lanes: [...watches.values()].flatMap(w => {
      const snapshot = w.snapshot ?? w.prior
      return snapshot === null ? [] : [{ lane: w.lane, snapshot }]
    }),
    queue,
    queuedAt: stakeQueuedAt,
    lastWake,
  }
  const json = JSON.stringify(seen)
  if (json === seenJson) return
  seenJson = json
  try {
    await update($, seenAtom, () => seen)
  } catch (err) {
    seenJson = ''
    log($, me, `seen: ${String(err)}`)
  }
}

async function changeStake($: EngineInterface, change: (s: Stake) => Stake, now: number): Promise<Stake> {
  const s = await update($, stakeAtom, change)
  syncWatches(s, now)
  return s
}

const snapshots = (now: number) => stakeLive(stake, now)
  ? [...watches.values()].flatMap(w => w.snapshot ? [{ r: w.snapshot, at: w.at }] : [])
  : []
const pending = (now: number): boolean => isPending(remote) || snapshots(now).some(x => isPending(x.r))
const newsKey = (now: number): string => [remoteKey(remote), ...snapshots(now).map(({ r }) => `${r.branch} ${remoteKey(r)}`)].join('|')
/** The status entry in its two parts: the state (with the other watched branches' news) and the branch. */
const summaryParts = (now: number): { branch: string; state: string } | undefined => {
  const parts = statusParts(git, remote, now)
  if (!parts) return undefined
  return { branch: parts.branch, state: [parts.state, ...snapshots(now).map(({ r }) => `${r.branch} ${remoteText(r, now)}`.trim())].join(' · ') }
}
const summary = (now: number): string | undefined => {
  const parts = summaryParts(now)
  return parts === undefined ? undefined : `${parts.branch} · ${parts.state}`
}

let hostBusy = false
let nextHost = 0
/** The hosted side (gh or az, per `prov`): not checked yet, on, or off for this load with `hostWhy`. */
let host: 'unknown' | 'on' | 'off' = 'unknown'
let hostWhy = ''
/** First checks that failed for a passing reason (offline, a timeout) in a row, and when to try again. */
let hostFails = 0
let hostRetryAt = 0
let notGithub = false
/** The signed-in name: gh's login, or az's display name (connectionData), `''` when unknown. */
let self = ''
let ghSelf = ''
/** How gh is started: `gh`, or what RADAR_GH says (a gh outside PATH, or a stand-in for a live test). */
let ghCmd: string[] = ['gh']
/** Whether a login is a bot account, by GitHub's own word (see `botsArgv`); asked once per login. */
const botByLogin = new Map<string, boolean>()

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
/**
 * The user's last activity: a prompt typed (or sent through the bridge), or the end of a turn radar did not start.
 * A wake-up turn is not the user, so it moves neither the away nor the idle clock.
 */
let userActivity = 0
/** A wake-up was submitted: the next main turn is radar's own, unless the user's prompt starts it first. */
let nextTurnIsRadar = false
/** The main turn under way is radar's own wake-up. */
let radarTurn = false
/** gitKey as a main turn ended: a change from it by the next prompt was made by someone else. */
let baselineGit = ''
let lastWriteAt = 0
let cwdUnsure = false
/** While a status demo is on: when it ends (clock ms). The watched state is never touched by a demo. */
let demoStatusUntil = 0

let queue: RadarEvent[] = []
/**
 * The most news kept for a session nobody is prompting: without a stake nothing drains the queue, and a session left
 * open for days must not greet the next prompt with every CI run since. The newest stay.
 */
const MAX_QUEUE = 6
/** When the first queued event that matched the stake came in (0: none): the gather window counts from it. */
let stakeQueuedAt = 0
let lastWake = 0
let noteDue = false
/** PRs this session merged or closed itself: their "was merged/closed" news is not news to it. */
let selfEnded: number[] = []

async function showStatus($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  // The state (dirty, CI) and the branch are two segments, so the footer puts the state first (shared/status.ts).
  if (demoStatusUntil > now) {
    status($, me, demoStatusText(now))
    status($, me, undefined, 'state')
  } else {
    const parts = summaryParts(now)
    status($, me, parts?.branch)
    status($, me, parts?.state, 'state')
  }
  publishRemote(remote, now)
}

/** A native notification; where none is sent (the desktop has no surface for it), a toast with the same news. */
async function notifyNews($: EngineInterface, text: string): Promise<UiNotifyResult | null> {
  const sent = await $.ui.notify(text, { title: 'radar' }).catch(() => null)
  if (sent === null || !sent.isSent) $.ui.toast(text, { timeoutMs: 15_000 })
  return sent
}

/** A git read; one already running is waited for, not skipped, so a caller never goes on with the copy before it. */
async function pollGit($: EngineInterface): Promise<void> {
  if (gitRun !== null) return gitRun
  gitRun = readGit($)
  try {
    await gitRun
  } finally {
    gitRun = null
  }
}

async function readGit($: EngineInterface): Promise<void> {
  // gitAt is when the read started: a write after that may be missing from it.
  const started = await $.clock.now()
  const ran = await $.process.run([...GIT_ARGV], { timeoutMs: 10_000 })
  const now = await $.clock.now()
  if (ran.exitCode !== 0) {
    git = null
    nextGit = now + NOT_REPO_MS
  } else {
    const was = git
    git = parseGit(ran.stdout)
    gitRaw = ran.stdout
    gitAt = started
    if (baselineGit === '') baselineGit = gitKey(git)
    // A new head or branch: read the remote side soon, it is another PR or run set.
    if (was !== null && (was.oid !== git.oid || was.branch !== git.branch || was.upstream !== git.upstream)) nextHost = now
  }
  if (git === null || !folderReady(git) || remote?.branch !== git.branch) remote = null
  syncWatches(stake, now)
  await showStatus($)
}

const viaGh = (argv: readonly string[]): string[] => [...ghCmd, ...argv.slice(1)]

const hostReady = (): boolean => {
  if (cfg.provider === 'off' || !git) return false
  // An Azure checkout may still have lanes pushed to GitHub.
  if (host === 'off' || notGithub) return prov === 'azure' && cfg.provider === 'auto' && watches.size > 0
  return folderReady(git) || watches.size > 0
}

/** Seconds between hosted reads while something runs: the option, at the provider's floor (az starts slowly). */
const hostSeconds = (): number => hostedSeconds(prov, cfg.ghSeconds)

function turnOffHost($: EngineInterface, why: string): void {
  host = 'off'
  hostWhy = why
  invalidate()
  remote = null
  log($, me, `${providerOf(prov).tool} off: ${why}; git only`)
}

/** A first check that failed for a passing reason: the host stays unchecked and is tried again, 1 minute on, doubling to 30. */
async function retryHost($: EngineInterface, why: string): Promise<void> {
  hostFails++
  hostWhy = why
  hostRetryAt = (await $.clock.now()) + Math.min(60_000 * 2 ** (hostFails - 1), 30 * 60_000)
  log($, me, `${providerOf(prov).tool} not reached (${why}); trying again later`)
}

const hostChecked = (): void => {
  host = 'on'
  hostWhy = ''
  hostFails = 0
}

const WHO_TIMEOUT_MS = 20_000

const firstLine = (s: string): string => (s.trim().split(/\r?\n/)[0] ?? '').slice(0, 120)

const isAway = (now: number): boolean => !busy && userActivity > 0 && now - userActivity > cfg.awayMinutes * 60_000

const stakeMs = (): number => cfg.stakeHours * 3_600_000

/**
 * A hosted read's result: what finished since the last one goes in the queue. A PR merged or closed ends the stake for
 * it (and is dropped when this session did it). News on the stake raises a notification when the user is away.
 */
async function absorb($: EngineInterface, next: Remote): Promise<void> {
  // A first read of this load is compared with the last one the load before made, when there was one.
  const found = eventsBetween(remote ?? priorRemote, next, self)
  const now = await $.clock.now()
  const first = remote === null
  remote = next
  priorRemote = null
  remoteAt = now
  if (first && !(await read($, toldAtom)).noted) noteDue = true
  await queueNews($, found, now)
  await keepSeen($)
  await showStatus($)
}

/** What finished goes in the queue; a PR merged or closed ends the stake for it; news on the stake notifies when away. */
async function queueNews($: EngineInterface, found: RadarEvent[], now: number): Promise<void> {
  if (found.length === 0) return
  for (const f of found.filter(x => x.kind === 'pr')) await changeStake($, s => endStake(s, f.pr, f.branch), now)
  const stake = await read($, stakeAtom)
  found = found.filter(f => !(f.kind === 'pr' && f.pr !== null && selfEnded.includes(f.pr)) && !isForeignDefaultNews(f, stake, now))
  queue = [...queue, ...found].slice(-MAX_QUEUE)
  const news = found.filter(f => stakeMatches(f, stake, now))
  if (news.length > 0) {
    if (stakeQueuedAt === 0) stakeQueuedAt = now
    if (isAway(now)) await notifyNews($, news.map(f => f.text).join(' '))
  }
}

type Repo = { github?: string; azure: AzRepo | null }
const repos = new Map<string, Repo>()

async function repoFor($: EngineInterface, name: string, push = false): Promise<Repo | undefined> {
  const key = push ? `push:${name}` : name
  const known = repos.get(key)
  if (known) return known
  if (!validBranch(name)) return
  const ran = await $.process.run(remoteArgv(name, push), { timeoutMs: 10_000 }).catch(() => null)
  if (!ran || ran.exitCode !== 0) return
  const repo = { github: githubRepo(ran.stdout), azure: detectAzure(ran.stdout) }
  repos.set(key, repo)
  return repo
}

function laneFailure($: EngineInterface, what: string, stderr: string): void {
  if (prov === 'github' && ghFailure(stderr) === 'auth') return turnOffHost($, 'gh not signed in')
  log($, me, `${what}: ${firstLine(stderr)}`)
}

/** undefined: failed read, null: the branch is gone and there's no PR. */
async function readLaneGithub($: EngineInterface, lane: Lane, repo: string, oid: string, local: boolean): Promise<Remote | null | void> {
  const branch = lane.branch
  const ran = await $.process.run(viaGh([...prArgvFor(branch), '-R', repo]), { timeoutMs: 30_000 })
  if (ran.exitCode !== 0) return laneFailure($, `gh pr list ${branch}`, ran.stderr)
  const pr = parseBranchPr(ran.stdout, lane, oid)
  if (pr) return { branch, oid: pr.headOid, pr: await withBots($, pr, repo), runs: [] }
  if (!local) return null
  const r = await $.process.run(viaGh([...GITHUB.runsArgv(null, branch, oid), '-R', repo]), { timeoutMs: 30_000 })
  if (r.exitCode !== 0) return laneFailure($, `gh run list ${branch}`, r.stderr)
  return { branch, oid, pr: null, runs: parseRuns(r.stdout).filter(x => x.headSha === oid) }
}

const current = (w: Watch, now: number): boolean =>
  !ended && stakeLive(stake, now) && watches.get(JSON.stringify(w.lane)) === w

function failedRead(w: Watch, now: number): void {
  w.failures++
  w.retryAt = now + Math.min(SLEEPY_HOST_MS, hostSeconds() * 1000 * 2 ** w.failures)
}

async function resolveHead($: EngineInterface, w: Watch, repo: string): Promise<void> {
  const lane = w.lane
  const ran = await $.process.run(viaGh(['gh', 'pr', 'view', '-R', repo, '--json', 'headRefName,headRepositoryOwner', '--', String(lane.pr)]), { timeoutMs: 30_000 })
  const now = await $.clock.now()
  if (!current(w, now)) return
  if (ran.exitCode !== 0) {
    laneFailure($, `gh pr view ${lane.pr}`, ran.stderr)
    return failedRead(w, now)
  }
  const p = JSON.parse(ran.stdout) as { headRefName: string; headRepositoryOwner?: { login: string } }
  const branch = prHeadBranch('', null, p.headRefName)
  if (!branch || !validBranch(branch)) return failedRead(w, now)
  await changeStake($, s => gainStake(s, { ...lane, branch, owner: p.headRepositoryOwner?.login }, s.until, s.why, now), now)
  nextHost = now + TICK_MS
}

async function pollLane($: EngineInterface, w: Watch, heads: ReturnType<typeof parseHeads>): Promise<void> {
  const { lane } = w
  const { branch } = lane
  const local = heads.get(`refs/heads/${branch}`)
  const name = lane.remote ?? local?.remote ?? w.remote ?? 'origin'
  w.remote = name
  const direct = lane.repo && !lane.pr
  const repo = lane.repo ? undefined : await repoFor($, name, true)
  const github = lane.repo ?? repo?.github
  const tracking = direct ? undefined : heads.get(`refs/remotes/${name}/${branch}`)
  const oid = tracking?.oid ?? local?.oid ?? ''
  let next: Remote | null | void = undefined
  let login = self
  if (github && cfg.provider !== 'azure') {
    if (prov === 'github' && host !== 'on') return
    if (prov === 'azure') {
      // A GitHub push alongside an Azure checkout has its own signed-in identity.
      if (!ghSelf) {
        const who = await $.process.run(viaGh(GITHUB.whoArgv(null)), { timeoutMs: WHO_TIMEOUT_MS })
        if (who.exitCode !== 0) return failedRead(w, await $.clock.now())
        ghSelf = who.stdout.trim()
      }
      login = ghSelf
    }
    if (!branch) return resolveHead($, w, github)
    next = await readLaneGithub($, lane, github, oid, !!local)
  } else if (branch && repo?.azure && prov === 'azure' && host === 'on' && JSON.stringify(repo.azure) === JSON.stringify(azRepo)) {
    next = await readAzure($, repo.azure, branch, oid, w)
  }
  const now = await $.clock.now()
  if (!current(w, now)) return
  if (next === undefined) return failedRead(w, now)
  if (next === null || (next.pr && next.pr.state !== 'OPEN')) {
    const found = next ? eventsBetween(w.snapshot ?? w.prior, next, login) : []
    if (found.some(f => f.kind === 'pr')) return queueNews($, found, now)
    await changeStake($, s => endStake(s, lane.pr ?? null, branch), now)
    return
  }
  const found = eventsBetween(w.snapshot ?? w.prior, next, login)
  w.snapshot = next
  w.prior = null
  w.at = now
  w.failures = w.retryAt = 0
  await queueNews($, found, now)
  await keepSeen($)
}

async function pollLanes($: EngineInterface, now: number): Promise<void> {
  const due = [...watches.values()].filter(w => now >= w.retryAt)
  if (!due.length) return
  const names = due.map(w => w.lane.branch).filter(Boolean)
  const ran = names.length ? await $.process.run(headsArgv(names), { timeoutMs: 10_000 }).catch(() => null) : null
  const heads = parseHeads(ran?.stdout ?? '')
  for (const w of due) {
    if (w.lane.branch && ran?.exitCode !== 0) {
      failedRead(w, now)
      continue
    }
    try {
      await pollLane($, w, heads)
    } catch (err) {
      failedRead(w, now)
      log($, me, `stake: ${String(err)}`)
    }
  }
  await showStatus($)
}

/**
 * The PR with its bots' notes marked. An author not asked about yet costs one GraphQL call for the PR; the answer is
 * kept by login for the life of the module. A call that fails leaves the authors unasked (a person, until it works).
 */
async function withBots($: EngineInterface, pr: Pr, repo?: string): Promise<Pr> {
  const unasked = [...new Set(pr.notes.map(n => n.author))].filter(a => a !== '' && !botByLogin.has(a))
  if (unasked.length > 0) {
    const ran = await $.process.run(viaGh(botsArgv(pr.number, repo)), { timeoutMs: 30_000 }).catch(() => null)
    if (ran !== null && ran.exitCode === 0) {
      const bots = new Set(parseBots(ran.stdout))
      for (const a of unasked) botByLogin.set(a, bots.has(a))
    } else log($, me, `gh api graphql (bots): ${ran === null ? 'did not run' : ran.stderr.trim().slice(0, 200)}`)
  }
  return markBots(pr, new Set([...botByLogin].filter(([, isOne]) => isOne).map(([login]) => login)))
}

async function pollGithub($: EngineInterface, g: Git): Promise<void> {
  const branch = g.branch ?? ''
  const oid = g.oid ?? ''
  if (host === 'unknown') {
    // Only gh missing or gh saying it is signed out is final; offline or a timeout is tried again later. A run
    // rejects when gh cannot start (at once) or is still running at the timeout: the time taken tells them apart.
    const asked = await $.clock.now()
    const who = await $.process.run(viaGh(GITHUB.whoArgv(null)), { timeoutMs: WHO_TIMEOUT_MS }).catch(() => null)
    if (who === null && (await $.clock.now()) - asked >= WHO_TIMEOUT_MS / 2) return retryHost($, 'gh did not answer in time')
    if (who === null) return turnOffHost($, 'gh not found')
    if (who.exitCode !== 0 && ghFailure(who.stderr) !== 'auth') return retryHost($, `gh api user: ${firstLine(who.stderr)}`)
    if (who.exitCode !== 0) return turnOffHost($, 'gh not signed in')
    self = who.stdout.trim()
    hostChecked()
  }
  if (!folderReady(g)) return
  const ran = await $.process.run(viaGh(GITHUB.prArgv(null, branch)), { timeoutMs: 30_000 })
  let pr: Pr | null = null
  if (ran.exitCode === 0) pr = parsePr(ran.stdout)
  else {
    const why = ghFailure(ran.stderr)
    if (why === 'not-github') {
      invalidate()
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
  if (pr !== null) pr = await withBots($, pr)
  let runs: Remote['runs'] = []
  if (pr === null) {
    const r = await $.process.run(viaGh(GITHUB.runsArgv(null, branch, oid)), { timeoutMs: 30_000 })
    if (r.exitCode === 0) runs = parseRuns(r.stdout).filter(x => x.headSha === oid)
    else return log($, me, `gh run list: ${r.stderr.trim().slice(0, 200)}`)
  }
  await absorb($, { branch, oid, pr, runs })
}

type Ran = { exitCode: number; stdout: string; stderr: string }

/** One az call; null when it could not start (or timed out). Without RADAR_AZ, a first failed start retries as az.cmd. */
async function runAz($: EngineInterface, argv: readonly string[]): Promise<Ran | null> {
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
function azFailed($: EngineInterface, what: string, stderr: string, r: AzRepo): void {
  const why = azFailure(stderr)
  if (why === 'auth') return turnOffHost($, `az not signed in to ${r.org}`)
  if (why === 'extension') return turnOffHost($, 'azure-devops extension missing')
  log($, me, `${what}: ${stderr.trim().slice(0, 200)}`)
}

/** The PR's notes as last read, kept when a threads read fails, so a failed read is not news. */
const notesBefore = (id: number): Note[] => (remote?.pr?.number === id ? remote.pr.notes : [])

async function pollAzure($: EngineInterface, g: Git): Promise<void> {
  const r = azRepo
  if (r === null) return
  const branch = g.branch ?? ''
  const oid = g.oid ?? ''
  if (host === 'unknown') {
    // Three checks, once per load, so the off-reason says which: no az, no extension, not signed in.
    const ext = await runAz($, AZ_EXT_ARGV)
    if (ext === null) return turnOffHost($, 'az not found')
    if (ext.exitCode !== 0) return turnOffHost($, 'azure-devops extension missing')
    // az is there by now: the sign-in call not answering, or failing for no reason az names, is tried again later.
    const signIn = await runAz($, azSignInArgv(r))
    if (signIn === null) return retryHost($, 'az did not answer')
    if (signIn.exitCode !== 0 && azFailure(signIn.stderr) === 'other') return retryHost($, azOffReason(signIn.stderr, r))
    if (signIn.exitCode !== 0) return turnOffHost($, azOffReason(signIn.stderr, r))
    const who = await runAz($, azWhoArgv(r))
    azSelf = who !== null && who.exitCode === 0 ? parseAzWho(who.stdout) : null
    self = azSelf?.name ?? ''
    if (azSelf === null) log($, me, 'az: could not read who is signed in (connectionData); own comments may count as news')
    hostChecked()
  }
  if (!folderReady(g)) return
  const next = await readAzure($, r, branch, oid)
  if (next) await absorb($, next)
}

async function readAzure($: EngineInterface, r: AzRepo, branch: string, oid: string, w?: Watch): Promise<Remote | null | void> {
  const ran = await runAz($, AZURE.prArgv(r, branch))
  if (ran === null) return log($, me, 'az repos pr list did not start or timed out')
  if (ran.exitCode !== 0) return azFailed($, 'az repos pr list', ran.stderr, r)
  if (!w) azPrListRaw = ran.stdout
  let base: AzPr | null = parseAzPrList(ran.stdout, r)
  const last = w ? (w.snapshot ?? w.prior)?.pr?.number : azLastPr?.branch === branch ? azLastPr.id : undefined
  if (base === null && last !== undefined) {
    // The PR radar watched left the active list: completed (merged) or abandoned.
    const shown = await runAz($, azPrShowArgv(r, last))
    const p = shown !== null && shown.exitCode === 0 ? parseAzPrShow(shown.stdout, r) : null
    if (p !== null && p.status !== 'active') base = p
  }
  if (!w && base !== null) azLastPr = { branch, id: base.id }
  let pr: Pr | null = null
  let runs: Run[] = []
  if (base !== null && base.status === 'active') {
    const ids = { number: base.id, projectId: base.projectId, repositoryId: base.repositoryId }
    // The policies and the threads are independent: read them side by side (az starts slowly).
    const [pol, thr] = await Promise.all([runAz($, AZURE.checksArgv(r, ids)), runAz($, AZURE.notesArgv(r, ids))])
    if (pol === null) return log($, me, 'az repos pr policy list did not start or timed out')
    if (pol.exitCode !== 0) return azFailed($, 'az repos pr policy list', pol.stderr, r)
    if (!w) azPolicyRaw = pol.stdout
    const before = w ? (w.snapshot ?? w.prior) : null
    let notes = w ? (before?.pr?.number === base.id ? before.pr.notes : []) : notesBefore(base.id)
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
    if (w && !oid) return null
    const rr = await runAz($, AZURE.runsArgv(r, branch, oid))
    if (rr !== null && rr.exitCode === 0) {
      if (!w) azRunsRaw = rr.stdout
      runs = parseAzRuns(rr.stdout, r).filter(x => x.headSha === oid)
    } else return log($, me, `az pipelines runs list: ${rr === null ? 'did not start' : rr.stderr.trim().slice(0, 200)}`)
  }
  return { branch, oid, pr, runs }
}

async function pollHosted($: EngineInterface): Promise<void> {
  if (hostBusy || !hostReady() || git === null) return
  hostBusy = true
  try {
    const g = git
    const now = await $.clock.now()
    if (!remoteLooked) {
      const repo = await repoFor($, remoteNameOf(g.upstream))
      remoteLooked = true
      if (cfg.provider !== 'github' && repo?.azure) {
        azRepo = repo.azure
        prov = 'azure'
      }
    }
    if (host !== 'off' && !notGithub) {
      if (prov === 'azure') {
        if (azRepo === null) turnOffHost($, 'the remote is not Azure DevOps')
        else await pollAzure($, g)
      } else await pollGithub($, g)
    }
    if (host === 'on' || prov === 'azure') await pollLanes($, now)
    if (!hostReady()) await showStatus($)
  } finally {
    hostBusy = false
  }
}

/** True when the session's context is over the wake-up ceiling. Unknown (no figure, or the call fails): within it. */
async function overContext($: EngineInterface): Promise<boolean> {
  try {
    const tokens = (await $.session.usage()).context.tokens
    return tokens !== undefined && tokens > cfg.wakeContextK * 1000
  } catch {
    return false
  }
}

/**
 * A turn of its own, only for news on this session's stake, while it is idle, the user was here within
 * `wakeIdleMinutes` and the context is under `wakeContextK`. Anything else waits for the next prompt or tool result.
 */
async function wake($: EngineInterface, now: number): Promise<void> {
  if (queue.length === 0 || stakeQueuedAt === 0 || busy || !cfg.wake || ended) return
  if (now - stakeQueuedAt < GATHER_MS || now - lastWake < MIN_WAKE_GAP_MS) return
  if (userActivity > 0 && now - userActivity > cfg.wakeIdleMinutes * 60_000) return
  const stake = await read($, stakeAtom)
  if (!queue.some(q => stakeMatches(q, stake, now))) return
  if ((await $.session.turns()) === 0) return
  if (await overContext($)) return
  const lines = await takeLines($)
  lastWake = now
  await keepSeen($)
  nextTurnIsRadar = true
  await $.prompt.submit({
    text:
      `${lines.join('\n\n')}\n\n(radar starts a turn only when CI or a review changes on the branch or PR this session pushed, opened or watches. ` +
      'If the work here was waiting on this, carry on; otherwise tell the user in a line and stop.)',
  })
}

async function tick($: EngineInterface): Promise<void> {
  if (ended) return
  const now = await $.clock.now()
  if (watches.size && !stakeLive(stake, now)) {
    invalidate()
    await showStatus($)
  }
  const sleepy = !busy && now - userActivity > SLEEPY_MS && !pending(now)
  if (now >= nextGit) {
    nextGit = now + (busy ? cfg.gitSeconds : sleepy ? 300 : cfg.gitSeconds * 2) * 1000
    await pollGit($)
  }
  if (hostReady() && now >= nextHost && now >= hostRetryAt) {
    const scheduled = now + hostSeconds() * 1000
    nextHost = scheduled
    await pollHosted($)
    // The next read follows what this one found: soon while something runs, slower when all is quiet.
    if (!pending(now) && nextHost === scheduled) nextHost = now + (sleepy ? SLEEPY_HOST_MS : hostSeconds() * 3 * 1000)
  }
  // The other worktrees, read in the background: a slow git never holds the tick.
  if (cfg.overlap && git !== null && overlapDue(now)) void guard($, me, 'overlap', () => refreshOverlap($, cfg.overlapBase))
  await wake($, now)
}

/**
 * Everything due to the model: the one-time note (held until the session has a stake), then what finished. Taking
 * them marks them told.
 */
async function takeLines($: EngineInterface): Promise<string[]> {
  const lines: string[] = []
  const now = await $.clock.now()
  if (noteDue && stakeLive(stake, now)) {
    noteDue = false
    await update($, toldAtom, t => ({ ...t, noted: true }))
    lines.push(noteText1(remote, cfg.gitSeconds, hostSeconds(), cfg.wake, providerOf(prov)))
  }
  if (queue.length > 0) {
    lines.push(`radar: ${queue.map(q => q.text).join(' ')}`)
    queue = []
    stakeQueuedAt = 0
  }
  if (lines.length > 0) await update($, toldAtom, t => ({ ...t, remoteKey: newsKey(now) }))
  await keepSeen($)
  return lines
}

/**
 * The lines beside a prompt: what finished, and the repo as it stands if it changed since the model last heard. When
 * an event line goes out it already says what changed remotely, so the repo line comes only for git moving.
 */
async function promptLines($: EngineInterface): Promise<string[]> {
  const now = await $.clock.now()
  if (now - gitAt > 10_000) await pollGit($)
  const told = await read($, toldAtom)
  const hadEvents = queue.length > 0
  // The default branch moving under a stake-less session (a merge pulled in) is not news to the model either.
  const foreign = remote !== null && isForeignDefaultNews({ kind: 'checks', text: '', branch: remote.branch, oid: remote.oid, pr: remote.pr?.number ?? null }, await read($, stakeAtom), now)
  const remoteMoved = newsKey(now) !== told.remoteKey && !hadEvents && !foreign
  const lines = await takeLines($)
  if (git === null) return lines
  const gitMoved = baselineGit !== '' && gitKey(git) !== baselineGit
  // The one-time note alone still brings the repo line, as it always did.
  if (gitMoved || remoteMoved || (lines.length > 0 && !hadEvents)) {
    const why = [gitMoved ? 'the work tree changed since your last turn' : '', remoteMoved ? 'the PR or CI changed' : '']
      .filter(Boolean)
      .join('; ')
    lines.push(`radar, repo now: ${summary(now) ?? ''}${why === '' ? '' : ` (${why})`}.`)
    await update($, toldAtom, t => ({ ...t, remoteKey: newsKey(now) }))
  }
  baselineGit = gitKey(git)
  return lines
}

const age = (fromMs: number, now: number): string => (now - fromMs < 1000 ? 'just now' : `${duration(fromMs, now)} ago`)

/** The model's own `az ...` poll, answered from az's output as radar last read it (fresh within AZURE.freshMs). */
async function answerAz($: EngineInterface, ask: AzAsk) {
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
  const wakes = cfg.wake && stakeLive(await read($, stakeAtom), now)
  const tell = isPending(remote)
    ? ` ${pr !== null ? 'Checks are' : 'Pipeline runs are'} still running: radar reads them every ${hostSeconds()}s and tells you when they finish${wakes ? ' (with a turn of its own if the session is idle)' : ''}, so end your turn rather than poll again.`
    : ''
  return {
    result: { stdout, stderr: '', interrupted: false },
    context: [`This output is from radar (a plugin), not az: the command did not run. radar read ${what} ${age(remoteAt, now)}.${tell}`],
  }
}

async function answerAsk($: EngineInterface, ask: Ask | AzAsk) {
  if (ask.kind === 'az') return answerAz($, ask)
  let now = await $.clock.now()
  if (ask.kind === 'git') {
    if (now - gitAt > GIT_FRESH_MS || gitAt <= lastWriteAt) await pollGit($)
    // A read that started before the session's last write may miss it: the real command runs.
    if (git === null || gitAt <= lastWriteAt) return null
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
  const wakes = cfg.wake && stakeLive(await read($, stakeAtom), now)
  const tell = running
    ? ` Checks are still running: radar reads them every ${cfg.ghSeconds}s and tells you when they finish${wakes ? ' (with a turn of its own if the session is idle)' : ''}, so end your turn rather than poll again.`
    : ''
  return {
    result: { stdout: renderChecks(pr, now), stderr: '', interrupted: false },
    context: [`This output is from radar (a plugin), not gh: the command did not run. radar read PR #${pr.number} ${age(remoteAt, now)}.${tell}`],
  }
}

async function start($: EngineInterface): Promise<void> {
  ended = false
  userActivity = await $.clock.now()
  stake = await read($, stakeAtom)
  // A reload: what the load before had read and not yet told.
  const seen = await read($, seenAtom)
  priorRemote = seen.remote as Remote | null
  priorLanes.clear()
  for (const { lane, snapshot } of seen.lanes) priorLanes.set(JSON.stringify(lane), snapshot as Remote)
  queue = seen.queue as RadarEvent[]
  stakeQueuedAt = seen.queuedAt
  lastWake = seen.lastWake
  resetOverlap(userActivity + OVERLAP_FIRST_MS)
  const override = (await $.env.get('RADAR_GH'))?.trim() ?? ''
  ghCmd = override === '' ? ['gh'] : override.split(/\s+/)
  const azOverride = (await $.env.get('RADAR_AZ'))?.trim() ?? ''
  azCmd = azOverride === '' ? ['az'] : azOverride.split(/\s+/)
  azTryCmd = azOverride === ''
  await $.command.register({
    name: 'radar',
    description:
      'What radar sees: repo, PR, CI, gh, and the stake; /radar watch stakes the current branch (wake-ups here), /radar watch off drops it; /radar demo <notify|status|off> shows a surface with sample data',
    argumentHint: '[watch [off] | demo <id>]',
  })
  $.clock.every(TICK_MS, () => void guard($, me, 'tick', () => tick($)))
  $.clock.after(0, () => void guard($, me, 'first read', () => tick($)))
}

// /radar demo <id>: the real notify path and the real status text with sample facts. Changes nothing radar watches.
async function runDemo($: EngineInterface, ask: DemoAsk): Promise<string> {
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
    return host === 'on' ? `az on${self === '' ? '' : ` as ${self}`}${where}` : `az ${notYet()}${where}`
  }
  return host === 'off' ? `gh off (${hostWhy}): git only` : notGithub ? 'not a GitHub repo: git only' : host === 'on' ? `gh on as ${self}` : `gh ${notYet()}`
}

/** An unchecked host: not tried yet, or its first check failed for a passing reason and is tried again. */
const notYet = (): string => (hostWhy === '' ? 'not checked yet' : `not reached yet (${hostWhy}); retrying`)

/** `/radar`'s word on the stake: what it holds and when it lapses, or that there is none and what that means. */
const stakeLine = (s: Stake, now: number): string => {
  if (!stakeLive(s, now)) return 'No stake: radar starts no turn here and sends no notification; news waits for the next prompt. /radar watch stakes the current branch.'
  const what = [...lanesOf(s).flatMap(l => [l.branch, l.pr ? `PR #${l.pr}` : '']), s.oids.length === 0 ? '' : `${s.oids.length} commit${s.oids.length === 1 ? '' : 's'}`]
    .filter(Boolean)
    .join(', ')
  return `Stake: ${what} (${s.why}); lapses in ${duration(now, s.until)}.`
}

/** `/radar watch`: an explicit stake on the current branch. `/radar watch off`: none. */
async function runWatch($: EngineInterface, off: boolean): Promise<string> {
  const now = await $.clock.now()
  if (off) {
    invalidate()
    await update($, stakeAtom, () => NO_STAKE)
    await showStatus($)
    return 'Stake dropped: radar starts no turn here; news waits for the next prompt.'
  }
  const branch = git?.branch ?? null
  if (branch === null) return 'No branch to watch (not a git repo, or HEAD is detached).'
  const s = await changeStake($, x => gainStake(x, { branch }, now + stakeMs(), '/radar watch', now), now)
  return `Watching ${branch}: CI and reviews on it start a turn here while the session is idle; lapses in ${duration(now, s.until)}.`
}

const watchWords = (args: string): { off: boolean } | null => {
  const words = args.trim().toLowerCase().split(/\s+/)
  if (words[0] !== 'watch') return null
  return { off: words[1] === 'off' }
}

async function report($: EngineInterface): Promise<string> {
  const now = await $.clock.now()
  const ghLine = hostLine()
  const stake = await read($, stakeAtom)
  return [
    git === null ? 'Not in a git repo (checked every 5 minutes).' : `${statusText(git, remote, now) ?? ''}`,
    git === null ? '' : `git read ${age(gitAt, now)}${remote === null ? '' : `, PR/CI read ${age(remoteAt, now)}`}${git.upstream === null && !watches.size ? '' : `; ${ghLine}`}.`,
    git !== null && git.upstream === null ? 'No upstream for this checkout.' : '',
    queue.length > 0 ? `Waiting to tell the model: ${queue.map(q => q.text).join(' ')}` : '',
    stakeLine(stake, now),
    ...snapshots(now).map(({ r, at }) => `Staked branch ${r.branch} (not checked out here): ${remoteText(r, now) || 'no PR or CI run on it yet'}; read ${age(at, now)}.`),
    `Wake-ups ${cfg.wake ? 'on' : 'off'}; in-place answers ${cfg.answer ? 'on' : 'off'}.`,
    cfg.overlap ? overlapReport(from => age(from, now)) : '',
  ]
    .filter(Boolean)
    .join('\n')
}

/** The engine's classification of what a shell command did in git and gh (a Bash result's `gitOperation`). */
type GitOp = {
  commit?: { sha: string; kind: string; branch?: string }
  push?: { branch: string; remote?: string }
  pr?: { number: number; url?: string; action: string }
}

const STAKING_PR = ['created', 'ready', 'reopened']
const ENDING_PR = ['merged', 'closed']

/**
 * What a tool call did to the stake: a push stakes the pushed branch, a PR created, marked ready or reopened (or
 * `az repos pr create`) the PR and the current branch, a commit its sha. A PR this session merged or closed ends the
 * stake for it, and its "was merged/closed" news is dropped as this session's own.
 */
async function stakeFrom($: EngineInterface, op: GitOp | undefined, azCreate: boolean, now: number, command: string): Promise<void> {
  const until = now + stakeMs()
  const here = git?.branch ?? null
  if (op?.push !== undefined) {
    const branch = op.push.branch !== '' ? op.push.branch : here
    const target = pushTarget(command, op.push.remote)
    if (branch && validBranch(branch) && target) {
      await changeStake($, s => gainStake(s, { branch, ...target }, until, `pushed ${branch}`, now), now)
    }
  }
  const pr = op?.pr
  if (pr !== undefined && STAKING_PR.includes(pr.action)) {
    const branch = prHeadBranch(command, op?.push?.branch ?? null, null)
    const owner = headOwner(command)
    const repo = githubRepo(pr.url?.split('/pull/')[0] ?? '')
    const why = `${pr.action === 'created' ? 'opened' : pr.action === 'ready' ? 'marked ready' : 'reopened'} PR #${pr.number}`
    await changeStake($, s => gainStake(s, { branch, pr: pr.number, owner, repo }, until, why, now), now)
  }
  if (azCreate) await changeStake($, s => gainStake(s, { branch: here }, until, `opened a PR from ${here ?? 'HEAD'}`, now), now)
  if (op?.commit !== undefined && op.commit.sha !== '') {
    const sha = op.commit.sha
    const oidBranch = op.commit.branch || op.push?.branch || here
    await changeStake($, s => gainStake(s, { oid: sha, oidBranch }, until, `committed ${sha.slice(0, 7)}`, now), now)
  }
  if (pr !== undefined && ENDING_PR.includes(pr.action)) {
    if (!selfEnded.includes(pr.number)) selfEnded = [...selfEnded, pr.number]
    const branch = remote?.pr?.number === pr.number ? remote.branch : snapshots(now).find(x => x.r.pr?.number === pr.number)?.r.branch ?? null
    await changeStake($, s => endStake(s, pr.number, branch), now)
    await showStatus($)
    queue = queue.filter(q => !(q.kind === 'pr' && q.pr === pr.number))
    if (queue.length === 0) stakeQueuedAt = 0
    await keepSeen($)
  }
}

/**
 * A `/clear`: the process goes on under a new session id with no session.start, so the watch goes on. What belonged
 * to the old conversation goes with it: the stake (the new one pushed nothing), the news queued for it, and what it
 * was told, so the new one gets the repo line beside its first prompt (and the note once it gains a stake).
 */
async function cleared($: EngineInterface): Promise<void> {
  invalidate()
  await showStatus($)
  await update($, stakeAtom, () => NO_STAKE)
  await update($, toldAtom, () => ({ noted: false, remoteKey: '' }))
  if (cfg.overlap) await forgetOverlapTold($)
  queue = []
  stakeQueuedAt = 0
  selfEnded = []
  noteDue = remote !== null
  nextTurnIsRadar = false
  radarTurn = false
  userActivity = await $.clock.now()
  await keepSeen($)
}

// A load (and a reload) starts the watch over: the first reads after it are baselines, not news.
const reset = (): void => {
  invalidate()
  repos.clear()
  ghSelf = ''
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
  hostFails = 0
  hostRetryAt = 0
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
  nextTurnIsRadar = false
  radarTurn = false
  baselineGit = ''
  lastWriteAt = 0
  cwdUnsure = false
  demoStatusUntil = 0
  queue = []
  stakeQueuedAt = 0
  lastWake = 0
  noteDue = false
  selfEnded = []
  priorRemote = null
  priorLanes.clear()
  seenJson = ''
  resetOverlap()
  resetPub()
}

/** What `/radar` answers. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerRadar($: EngineInterface, e: { args: string }) {
  const watch = watchWords(e.args)
  if (watch !== null) return { text: await runWatch($, watch.off) }
  const demo = parseDemo(e.args)
  return { text: demo === null ? await report($) : await runDemo($, demo) }
}

export const register: Feature = (on, options, ctx) => {
  botByLogin.clear()
  me = ctx
  cfg = configOf(options)
  reset()

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, me, 'start', () => start($))
    return started
  })

  on('session.end', {}, async ($, e, next) => {
    if (e.reason === 'clear') await guard($, me, 'clear', () => cleared($))
    else {
      ended = true
      invalidate()
    }
    return next(e)
  })

  on('command.run', { command: 'radar' }, async ($, e) => answerRadar($, e)).catch(() => ({ text: 'The report failed.' }))

  on('turn.start', {}, async ($, e, next) => {
    if (e.agentId === undefined) {
      busy = true
      radarTurn = nextTurnIsRadar
      nextTurnIsRadar = false
    }
    return next(e)
  })

  on('turn.complete', {}, async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      busy = false
      // A wake-up turn is radar's, not the user's: it moves neither the away nor the idle clock.
      if (!radarTurn) userActivity = await $.clock.now()
      radarTurn = false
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
    if (e.origin.kind === 'composer' || e.origin.kind === 'bridge') {
      userActivity = await $.clock.now()
      nextTurnIsRadar = false
    }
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
      // A subagent's call runs: it may sit in a worktree of its own, which radar's copy does not describe.
      const ask =
        cfg.answer && !cwdUnsure && e.run_in_background !== true && e.agentId === undefined
          ? (matchAsk(e.command) ?? (prov === 'azure' ? matchAzAsk(e.command) : null))
          : null
      if (ask !== null) {
        try {
          const answered = await answerAsk($, ask)
          if (answered !== null) {
            const lines = await takeLines($)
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
      const op = (r.result as { gitOperation?: GitOp } | undefined)?.gitOperation
      const azCreate = (e.tool === 'Bash' || e.tool === 'PowerShell') && /(^|[\s;&|(])az\s+repos\s+pr\s+create\b/.test(e.command)
      if (op?.push !== undefined || op?.pr !== undefined || azCreate) nextHost = now + 5_000
      if (op !== undefined) nextGit = now
      await stakeFrom($, op, azCreate, now, e.tool === 'Bash' || e.tool === 'PowerShell' ? e.command : '')
      // Another worktree's branch changed this file: one line, to whoever made the edit (a subagent too).
      const ov = cfg.overlap && r.isError !== true && (e.tool === 'Edit' || e.tool === 'Write') ? await overlapLine($, e.file_path).catch(() => null) : null
      const mine = ov === null ? [] : [ov]
      // News that came mid-turn rides on the main thread's next tool result.
      const lines = e.agentId !== undefined ? mine : [...(await takeLines($)), ...mine]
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

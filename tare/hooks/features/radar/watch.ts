// radar's pure side: parse what git and gh print, sum it up, find what finished, and answer a model's own poll.
// Nothing here touches `$`; index.ts runs the commands and feeds the text in.

import type { Stake as SavedStake } from './state'

export type Lane = { branch: string; remote?: string; pr?: number; owner?: string; repo?: string }
type Commit = { oid: string; branch: string }
export type Stake = SavedStake & { lanes?: Lane[]; commits?: Commit[] }

export type Git = {
  /** HEAD's commit, null before the first commit. */
  oid: string | null
  /** The branch, null when HEAD is detached. */
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  staged: number
  unstaged: number
  untracked: number
  conflicts: number
  /** The entry lines of `git status --porcelain=v2`, headers left out. */
  entries: string[]
}

export type Bucket = 'pass' | 'fail' | 'pending' | 'skipping' | 'cancel'

export type Check = { name: string; workflow: string; bucket: Bucket; startedAt: string; completedAt: string; link: string }

/** A comment or review on the PR: who, when, and its kind (`comment`, or a review's state). */
export type Note = { author: string; at: string; kind: string }

export type Pr = {
  number: number
  title: string
  url: string
  state: string
  isDraft: boolean
  headOid: string
  reviewDecision: string
  checks: Check[]
  notes: Note[]
}

export type Run = { id: number; name: string; status: string; conclusion: string; headSha: string; url: string; createdAt: string }

/** What radar knows of the remote side for one branch head. `pr` null: no PR; `runs` only read while there is none. */
export type Remote = { branch: string; oid: string; pr: Pr | null; runs: Run[] }

/**
 * Something a session may be waiting on that just finished: what, in words, and where (the branch, the head it was
 * about, the PR's number or null), which is what a stake is matched against. `bots`: new notes from bot accounts only.
 */
export type RadarEvent = { kind: 'checks' | 'runs' | 'notes' | 'bots' | 'pr'; text: string; branch: string; oid: string; pr: number | null }

// ---- git ----

export const GIT_ARGV = ['git', '--no-optional-locks', 'status', '--porcelain=v2', '--branch'] as const

export const parseGit = (out: string): Git => {
  const g: Git = {
    oid: null,
    branch: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    staged: 0,
    unstaged: 0,
    untracked: 0,
    conflicts: 0,
    entries: [],
  }
  for (const line of out.split(/\r?\n/)) {
    if (line === '') continue
    if (line.startsWith('# ')) {
      const [, key, ...rest] = line.split(' ')
      const value = rest.join(' ')
      if (key === 'branch.oid') g.oid = value === '(initial)' ? null : value
      else if (key === 'branch.head') g.branch = value === '(detached)' ? null : value
      else if (key === 'branch.upstream') g.upstream = value
      else if (key === 'branch.ab') {
        const m = /^\+(\d+) -(\d+)$/.exec(value)
        if (m) {
          g.ahead = Number(m[1])
          g.behind = Number(m[2])
        }
      }
      continue
    }
    g.entries.push(line)
    const kind = line[0]
    if (kind === '?') g.untracked++
    else if (kind === 'u') g.conflicts++
    else if (kind === '1' || kind === '2') {
      if (line[2] !== '.') g.staged++
      if (line[3] !== '.') g.unstaged++
    }
  }
  return g
}

export const dirtyOf = (g: Git): number => g.entries.filter(l => l[0] !== '!').length

/** The git part the model is told about when it changed while no turn ran (someone else's edits, a checkout). */
export const gitKey = (g: Git): string =>
  `${g.branch ?? 'detached'}@${g.oid ?? 'none'} +${g.ahead}-${g.behind} ${g.staged}/${g.unstaged}/${g.untracked}/${g.conflicts}`

/** The branch (`feat/x +2 -1`) and the working tree's state (`4 dirty · 1 conflicted`, or `clean`), apart. */
export const gitParts = (g: Git): { branch: string; state: string } => {
  const head = g.branch ?? `detached ${g.oid?.slice(0, 7) ?? ''}`.trim()
  const ab = `${g.ahead > 0 ? ` +${g.ahead}` : ''}${g.behind > 0 ? ` -${g.behind}` : ''}`
  const dirty = dirtyOf(g)
  const conflicts = g.conflicts > 0 ? ` · ${g.conflicts} conflicted` : ''
  return { branch: `${head}${ab}`, state: `${dirty === 0 ? 'clean' : `${dirty} dirty`}${conflicts}` }
}

export const gitText = (g: Git): string => {
  const { branch, state } = gitParts(g)
  return `${branch} · ${state}`
}

// One porcelain v2 entry as `git status --short` prints it. Paths stay as porcelain gives them: from the repo root.
const shortLine = (line: string): string => {
  const parts = line.split(' ')
  const xy = (parts[1] ?? '..').replace(/\./g, ' ')
  if (line[0] === '?') return `?? ${line.slice(2)}`
  if (line[0] === '!') return `!! ${line.slice(2)}`
  if (line[0] === '1') return `${xy} ${parts.slice(8).join(' ')}`
  if (line[0] === '2') {
    const [path, orig] = parts.slice(9).join(' ').split('\t')
    return `${xy} ${orig ?? ''} -> ${path ?? ''}`
  }
  return `${xy} ${parts.slice(10).join(' ')}`
}

const branchHeader = (g: Git): string => {
  if (g.branch === null) return '## HEAD (no branch)'
  if (g.oid === null) return `## No commits yet on ${g.branch}`
  const ab = [g.ahead > 0 ? `ahead ${g.ahead}` : '', g.behind > 0 ? `behind ${g.behind}` : ''].filter(Boolean).join(', ')
  return `## ${g.branch}${g.upstream === null ? '' : `...${g.upstream}`}${ab === '' ? '' : ` [${ab}]`}`
}

/** `git status` as `-s`/`--porcelain` prints it, `-b` adding the branch line. */
export const renderShort = (g: Git, withBranch: boolean): string => {
  const lines = [...(withBranch ? [branchHeader(g)] : []), ...g.entries.filter(l => l[0] !== '!').map(shortLine)]
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

/** `git status --porcelain=v2`, with the `# branch.*` headers only under `--branch`. */
export const renderV2 = (raw: string, withBranch: boolean): string =>
  withBranch
    ? raw
    : raw
        .split(/\r?\n/)
        .filter(l => l !== '' && !l.startsWith('# '))
        .map(l => `${l}\n`)
        .join('')

// ---- gh ----

const PR_FIELDS = 'number,title,url,state,isDraft,headRefOid,reviewDecision,statusCheckRollup,comments,reviews'
const prJq = (extra = ''): string =>
  `{${extra}number,title,url,state,isDraft,headRefOid,reviewDecision,` +
  'checks:[.statusCheckRollup[]|{n:(.name // .context // ""),w:(.workflowName // ""),s:(.status // ""),' +
  'c:(.conclusion // .state // ""),a:(.startedAt // ""),z:(.completedAt // ""),l:(.detailsUrl // .targetUrl // "")}],' +
  'notes:([.comments[]|{a:(.author.login // ""),t:.createdAt,k:"comment"}]+[.reviews[]|{a:(.author.login // ""),t:(.submittedAt // ""),k:.state}])}'

export const validBranch = (b: string): boolean =>
  b !== '' && !/^-|[\s\x00-\x1f\x7f~^:?*\[\\]|\.\.|@\{|\/\/|(^|\/)\.|\.lock(\/|$)|[./]$/.test(b)

/** One read for all the lanes, including their push destinations and last pushed commits. */
export const headsArgv = (branches: string[]): string[] => [
  'git', '--no-optional-locks', 'for-each-ref', '--format=%(refname) %(objectname) %(push:remotename) %(upstream:remotename)',
  ...branches.flatMap(b => [`refs/heads/${b}`, `refs/remotes/*/${b}`]),
]

export const parseHeads = (out: string) => {
  const refs = new Map<string, { oid: string; remote: string }>()
  for (const line of out.split(/\r?\n/)) {
    const [name, oid, push, upstream] = line.split(' ')
    if (name && oid) refs.set(name, { oid, remote: push || upstream || 'origin' })
  }
  return refs
}

/** Keep only a name or GitHub coordinates, never credentials from a URL. Skip unknown explicit destinations. */
export const pushTarget = (command: string, remote?: string): Pick<Lane, 'remote' | 'repo'> | null => {
  const name = remote || /(?:^|\s)push\s+(?:(?!--repo[=\s])-\S+\s+)*(?:--repo[=\s])?["']?((?!-)[^\s"';&|]+)/.exec(command)?.[1]
  if (!name) return {}
  if (validBranch(name)) return { remote: name }
  const repo = githubRepo(name)
  return repo ? { repo } : null
}

export const githubRepo = (url: string): string | undefined =>
  /^(?:(?:https?|ssh|git):\/\/)?(?:[^@/]+@)?github\.com(?::\d+)?[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url.trim())?.[1]

export const PR_ARGV = [
  'gh',
  'pr',
  'view',
  '--json',
  PR_FIELDS,
  '--jq',
  prJq(),
] as const

/** --head accepts a branch only. Match the fork owner separately, and never interpret a numeric ref as a PR id. */
export const prArgvFor = (branch: string): string[] => [
  'gh', 'pr', 'list', '--head', branch, '--state', 'all', '--limit', '5',
  '--json', `${PR_FIELDS},headRefName,headRepositoryOwner`,
  '--jq', `map(${prJq('headRefName,headRepositoryOwner,')})`,
]

export const parseBranchPr = (out: string, lane: Lane, oid: string): Pr | null => {
  const rows = JSON.parse(out) as { headRefName: string; headRepositoryOwner?: { login: string }; number: number; state: string; headRefOid: string }[]
  const matches = rows.filter(p => p.headRefName === lane.branch && (!lane.owner || p.headRepositoryOwner?.login.toLowerCase() === lane.owner.toLowerCase())
    && (lane.pr === undefined || p.number === lane.pr))
  const pr = matches.find(p => p.state === 'OPEN') ??
    matches.find(p => (p.state === 'CLOSED' || p.state === 'MERGED') && oid !== '' && p.headRefOid === oid)
  return pr ? prFrom(pr) : null
}

export const runsArgv = (branch: string, oid: string): string[] => [
  'gh',
  'run',
  'list',
  '--branch',
  branch,
  '--commit',
  oid,
  '--limit',
  '20',
  '--json',
  'databaseId,name,status,conclusion,headSha,url,createdAt',
]

export const USER_ARGV = ['gh', 'api', 'user', '--jq', '.login'] as const

/** A check's state and conclusion (a check run's, or a commit status's) in `gh pr checks`' words. */
export const bucketOf = (status: string, conclusion: string): Bucket => {
  const s = status.toUpperCase()
  const c = conclusion.toUpperCase()
  if (s !== '' && s !== 'COMPLETED') return 'pending'
  if (c === 'SUCCESS') return 'pass'
  if (['FAILURE', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(c)) return 'fail'
  if (c === 'CANCELLED') return 'cancel'
  if (['SKIPPED', 'NEUTRAL', 'STALE'].includes(c)) return 'skipping'
  return 'pending'
}

type RawCheck = { n?: string; w?: string; s?: string; c?: string; a?: string; z?: string; l?: string }
type RawNote = { a?: string; t?: string; k?: string }

export const parsePr = (out: string): Pr => prFrom(JSON.parse(out))

const prFrom = (j: Record<string, unknown>): Pr => {
  const checks = (Array.isArray(j.checks) ? (j.checks as RawCheck[]) : []).map(c => ({
    name: c.n ?? '',
    workflow: c.w ?? '',
    bucket: bucketOf(c.s ?? '', c.c ?? ''),
    startedAt: c.a ?? '',
    completedAt: c.z ?? '',
    link: c.l ?? '',
  }))
  const notes = (Array.isArray(j.notes) ? (j.notes as RawNote[]) : [])
    .filter(n => n.t !== undefined && n.t !== '' && n.k !== 'PENDING')
    .map(n => ({ author: n.a ?? '', at: n.t ?? '', kind: n.k ?? 'comment' }))
  return {
    number: Number(j.number),
    title: String(j.title ?? ''),
    url: String(j.url ?? ''),
    state: String(j.state ?? 'OPEN'),
    isDraft: j.isDraft === true,
    headOid: String(j.headRefOid ?? ''),
    reviewDecision: String(j.reviewDecision ?? ''),
    checks,
    notes,
  }
}

type RawRun = { databaseId?: number; name?: string; status?: string; conclusion?: string; headSha?: string; url?: string; createdAt?: string }

export const parseRuns = (out: string): Run[] =>
  (JSON.parse(out) as RawRun[]).map(r => ({
    id: r.databaseId ?? 0,
    name: r.name ?? '',
    status: r.status ?? '',
    conclusion: r.conclusion ?? '',
    headSha: r.headSha ?? '',
    url: r.url ?? '',
    createdAt: r.createdAt ?? '',
  }))

/** How a failed `gh pr view` reads: no PR for the branch (normal), not a GitHub repo, signed out, or anything else. */
export const ghFailure = (stderr: string): 'no-pr' | 'not-github' | 'auth' | 'other' => {
  const s = stderr.toLowerCase()
  if (s.includes('no pull requests found')) return 'no-pr'
  if (s.includes('none of the git remotes') || s.includes('not a git repository') || s.includes('unable to determine')) return 'not-github'
  if (s.includes('gh auth login') || s.includes('authentication') || s.includes('http 401')) return 'auth'
  return 'other'
}

// ---- summary ----

const ms = (iso: string): number => {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? 0 : t
}

export const duration = (fromMs: number, toMs: number): string => {
  const s = Math.max(0, Math.round((toMs - fromMs) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${s % 60 === 0 ? '' : `${s % 60}s`}`
  return `${Math.floor(m / 60)}h${m % 60 === 0 ? '' : `${m % 60}m`}`
}

const roughly = (fromMs: number, toMs: number): string => {
  const m = Math.max(0, Math.round((toMs - fromMs) / 60_000))
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 === 0 ? '' : `${m % 60}m`}`
}

const pendingOf = (pr: Pr): Check[] => pr.checks.filter(c => c.bucket === 'pending')
const runPending = (r: Run): boolean => r.status !== 'completed'

/** True while radar has something to wake the session for: checks or runs still going. */
export const isPending = (r: Remote | null): boolean =>
  r !== null && (r.pr !== null ? pendingOf(r.pr).length > 0 : r.runs.some(runPending))

const decisionText = (d: string): string =>
  d === 'APPROVED' ? ' · approved' : d === 'CHANGES_REQUESTED' ? ' · changes requested' : ''

/** The remote part of the status entry, `''` when there is nothing to show. */
export const remoteText = (r: Remote | null, now: number): string => {
  if (r === null) return ''
  const pr = r.pr
  if (pr !== null) {
    if (pr.state === 'MERGED') return `PR #${pr.number} merged`
    if (pr.state === 'CLOSED') return `PR #${pr.number} closed`
    const head = `PR #${pr.number}${pr.isDraft ? ' draft' : ''}`
    if (pr.checks.length === 0) return `${head}${decisionText(pr.reviewDecision)}`
    const pending = pendingOf(pr)
    const failed = pr.checks.filter(c => c.bucket === 'fail').length
    const done = pr.checks.length - pending.length
    const since = Math.min(...pending.map(c => ms(c.startedAt)).filter(t => t > 0))
    const running = pending.length > 0 && Number.isFinite(since) ? ` ${roughly(since, now)}` : ''
    return `${head} checks ${done}/${pr.checks.length}${running}${failed > 0 ? ` · ${failed} failed` : ''}${decisionText(pr.reviewDecision)}`
  }
  if (r.runs.length === 0) return ''
  const pending = r.runs.filter(runPending)
  if (pending.length > 0) {
    const since = Math.min(...pending.map(x => ms(x.createdAt)).filter(t => t > 0))
    return `CI running${Number.isFinite(since) ? ` ${roughly(since, now)}` : ''}`
  }
  return r.runs.some(x => bucketOf('completed', x.conclusion) === 'fail') ? 'CI failed' : 'CI passed'
}

/** The remote facts the model is told about when they change: no clocks in it, so it moves only on news. */
export const remoteKey = (r: Remote | null): string => {
  if (r === null) return ''
  if (r.pr !== null) {
    const p = r.pr
    const buckets = p.checks.map(c => c.bucket).sort().join(',')
    return `pr ${p.number} ${p.state} ${p.isDraft ? 'd' : ''} ${p.headOid.slice(0, 12)} ${p.reviewDecision} ${buckets} ${p.notes.length}`
  }
  return `runs ${r.oid.slice(0, 12)} ${r.runs.map(x => `${x.status}:${x.conclusion}`).sort().join(',')}`
}

/**
 * The status entry in two parts, which the footer places apart (the state leads, so a narrow pane still shows dirty and
 * CI before a long branch name): `{ branch: 'feat/x +2 -1', state: '4 dirty · PR #41 checks 1/2 0m' }`.
 */
export const statusParts = (g: Git | null, r: Remote | null, now: number): { branch: string; state: string } | undefined => {
  if (g === null) return undefined
  const { branch, state } = gitParts(g)
  const remote = remoteText(r, now)
  return { branch, state: remote === '' ? state : `${state} · ${remote}` }
}

export const statusText = (g: Git | null, r: Remote | null, now: number): string | undefined => {
  if (g === null) return undefined
  const remote = remoteText(r, now)
  return remote === '' ? gitText(g) : `${gitText(g)} · ${remote}`
}

// ---- what finished ----

const short = (oid: string): string => oid.slice(0, 7)

const tally = (checks: Check[]): string => {
  const n = (b: Bucket) => checks.filter(c => c.bucket === b)
  const failed = n('fail')
  const parts = [
    failed.length > 0 ? `${failed.length} failed (${failed.map(c => c.name).join(', ')})` : '',
    n('cancel').length > 0 ? `${n('cancel').length} cancelled` : '',
    n('pass').length > 0 ? `${n('pass').length} passed` : '',
    n('skipping').length > 0 ? `${n('skipping').length} skipped` : '',
  ].filter(Boolean)
  const link = failed[0]?.link ?? ''
  return `${parts.join(', ')}${link === '' ? '' : `. First failure: ${link}`}`
}

const noteKey = (n: Note): string => `${n.author} ${n.at} ${n.kind}`

/** A bot account's login (github-actions[bot], a coverage bot): its comments never start a turn on their own. */
export const isBot = (author: string): boolean => author.toLowerCase().endsWith('[bot]')

const BOTS_QUERY =
  'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){' +
  'comments(last:100){nodes{author{__typename login}}} reviews(last:100){nodes{author{__typename login}}}}}}'

/**
 * Which authors of a PR's comments and reviews are bots, as a JSON list of logins. `gh pr view --json comments,reviews`
 * names a bot by its bare login (`github-actions`) with nothing to tell it from a person (gh 2.96.0); the author's
 * GraphQL type does. gh fills `{owner}` and `{repo}` from the folder's repository.
 */
export const botsArgv = (number: number, repo?: string): string[] => [
  'gh',
  'api',
  'graphql',
  '-F',
  `owner=${repo?.split('/')[0] ?? '{owner}'}`,
  '-F',
  `name=${repo?.split('/')[1] ?? '{repo}'}`,
  '-F',
  `number=${number}`,
  '-f',
  `query=${BOTS_QUERY}`,
  '--jq',
  '[.data.repository.pullRequest|(.comments.nodes+.reviews.nodes)[]|select(.author.__typename=="Bot")|.author.login]|unique',
]

/** The logins `botsArgv` printed; anything else is none. */
export const parseBots = (out: string): string[] => {
  try {
    const j = JSON.parse(out) as unknown
    return Array.isArray(j) ? j.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** The PR with each bot's notes under its login as GitHub's REST API spells it (`github-actions[bot]`), which `isBot` reads. */
export const markBots = (pr: Pr, bots: ReadonlySet<string>): Pr =>
  bots.size === 0 ? pr : { ...pr, notes: pr.notes.map(n => (bots.has(n.author) ? { ...n, author: `${n.author}[bot]` } : n)) }

const noteText = (n: Note): string =>
  n.kind === 'comment'
    ? `${n.author} commented`
    : n.kind === 'APPROVED'
      ? `${n.author} approved`
      : n.kind === 'CHANGES_REQUESTED'
        ? `${n.author} requested changes`
        : (AZURE_VOTES[n.kind] ?? ((a: string) => `${a} reviewed`))(n.author)

/** Azure DevOps votes (azure.ts voteKind); GitHub's review states never take these names. */
const AZURE_VOTES: Record<string, (author: string) => string> = {
  APPROVED_WITH_SUGGESTIONS: a => `${a} approved with suggestions`,
  WAITING_FOR_AUTHOR: a => `${a} is waiting for the author`,
  REJECTED: a => `${a} rejected`,
}

/**
 * What finished between two reads of the same branch head. A read with nothing before it (a first read, a new
 * head) finds nothing: only a change radar saw happen counts. `self` is the signed-in login; its own notes are not news.
 */
export const eventsBetween = (prev: Remote | null, next: Remote, self: string): RadarEvent[] => {
  if (prev === null || prev.branch !== next.branch) return []
  const out: RadarEvent[] = []
  const a = prev.pr
  const b = next.pr
  if (a !== null && b !== null && a.number === b.number) {
    const at = { branch: next.branch, oid: b.headOid, pr: b.number }
    if (a.state === 'OPEN' && b.state !== 'OPEN') out.push({ kind: 'pr', text: `PR #${b.number} was ${b.state.toLowerCase()}.`, ...at })
    if (a.headOid === b.headOid && pendingOf(a).length > 0 && pendingOf(b).length === 0 && b.checks.length > 0) {
      out.push({ kind: 'checks', text: `CI on PR #${b.number} (${next.branch} at ${short(b.headOid)}) finished: ${tally(b.checks)}.`, ...at })
    }
    const seen = new Set(a.notes.map(noteKey))
    const fresh = b.notes.filter(n => !seen.has(noteKey(n)) && n.author !== self)
    if (fresh.length > 0) {
      // Bots alone are news, but never a turn of their own.
      const kind = fresh.every(n => isBot(n.author)) ? 'bots' : 'notes'
      out.push({ kind, text: `New on PR #${b.number}: ${fresh.map(noteText).join('; ')}. ${b.url}`, ...at })
    }
  }
  if (a === null && b === null && prev.oid === next.oid && prev.runs.some(runPending) && next.runs.length > 0 && !next.runs.some(runPending)) {
    const failed = next.runs.filter(x => bucketOf('completed', x.conclusion) === 'fail')
    const passed = next.runs.length - failed.length
    const what = [failed.length > 0 ? `${failed.map(x => x.name).join(', ')} failed` : '', passed > 0 ? `${passed} passed` : '']
      .filter(Boolean)
      .join(', ')
    const link = failed[0]?.url ?? ''
    out.push({
      kind: 'runs',
      text: `CI on ${next.branch} (${short(next.oid)}) finished: ${what}${link === '' ? '' : `. ${link}`}.`,
      branch: next.branch,
      oid: next.oid,
      pr: null,
    })
  }
  return out
}

// ---- the session's stake ----

export const NO_STAKE: Stake = { branch: '', prs: [], oids: [], until: 0, why: '' }

export const lanesOf = (s: Stake): Lane[] => s.lanes ?? [
  ...(s.branch ? [{ branch: s.branch }] : []),
  ...s.prs.map(pr => ({ branch: '', pr })),
]

const MAX_LANES = 4

/** Keep the single-branch fields readable across a plugin reload or downgrade. */
const withLanes = (s: Stake, lanes: Lane[]): Stake => ({
  ...s, lanes, branch: lanes.at(-1)?.branch ?? '', prs: lanes.flatMap(l => l.pr ? [l.pr] : []),
})

/** Commits kept per stake: the newest win. */
const MAX_OIDS = 20

/** Keep the flat list for older readers. Old commits have no known lane. */
const withCommits = (s: Stake, commits: Commit[]): Stake => ({ ...s, commits, oids: commits.map(c => c.oid) })

/** True while the session has a stake: something named, and `until` not yet reached. */
export const stakeLive = (s: Stake, now: number): boolean => now < s.until && (lanesOf(s).length > 0 || s.oids.length > 0)

/**
 * True when an event may start a turn of its own in a session with this stake: checks, runs or notes (never a PR
 * merged or closed, nor bots' notes alone) on the staked branch, a staked PR or a staked commit, before the stake lapses.
 */
export const stakeMatches = (e: RadarEvent, s: Stake, now: number): boolean =>
  e.kind !== 'pr' &&
  e.kind !== 'bots' &&
  now < s.until &&
  (lanesOf(s).some(l => (e.branch !== '' && e.branch === l.branch) || e.pr === l.pr) || s.oids.some(o => sameCommit(o, e.oid)))

/** Shas that name one commit: equal, or one a prefix of the other, both at least 7 characters (git's short form). */
const sameCommit = (a: string, b: string): boolean => {
  if (a.length < 7 || b.length < 7) return false
  const x = a.toLowerCase()
  const y = b.toLowerCase()
  return x.length <= y.length ? y.startsWith(x) : x.startsWith(y)
}

/**
 * Refresh a lane at the newest end. A lapsed stake starts over.
 */
export const gainStake = (
  s: Stake,
  add: Omit<Lane, 'branch'> & { branch?: string | null; oid?: string; oidBranch?: string | null },
  until: number,
  why: string,
  now: number,
): Stake => {
  const base = stakeLive(s, now) ? s : NO_STAKE
  let lanes = lanesOf(base)
  const { branch, oid, oidBranch = branch, ...info } = add
  if (branch || info.pr !== undefined) {
    const old = lanes.find(l => branch && l.branch === branch)
    lanes = lanes.filter(l => l !== old && (info.pr === undefined || l.pr !== info.pr))
    const moved = (info.remote && info.remote !== old?.remote) || (info.repo && info.repo !== old?.repo && !info.pr)
    lanes = [...lanes, { ...(moved ? {} : old), ...info, branch: branch ?? '' }].slice(-MAX_LANES)
  }
  const next = withLanes({ ...base, until: Math.max(base.until, until), why }, lanes)
  if (!oid || base.oids.includes(oid)) return next
  const commits = base.commits ?? base.oids.map(oid => ({ oid, branch: '' }))
  return withCommits(next, [...commits, { oid, branch: oidBranch ?? '' }].slice(-MAX_OIDS))
}

/** Branches a PR is never opened from: staking one would wake the session on every CI run there. */
const DEFAULT_BRANCHES: readonly string[] = ['main', 'master']

/** The repo's default branch, by the names radar knows (main, master). */
export const isDefaultBranch = (branch: string): boolean => DEFAULT_BRANCHES.includes(branch)

/**
 * News on the default branch the session has no stake in (a merge fast-forwarded it, the owner pushed): the model acts
 * on none of it, so it is not added to the prompt. The footer still shows it. A branch, PR or commit the session pushed
 * or opened, or a watch, makes the news its own.
 */
export const isForeignDefaultNews = (e: RadarEvent, s: Stake, now: number): boolean =>
  e.kind !== 'pr' && isDefaultBranch(e.branch) && !stakeMatches(e, s, now)

/**
 * The branch a PR just opened (or marked ready, or reopened) stakes, besides the PR: the command's `--head`/`-H`
 * (an `owner:` prefix dropped), else the branch the same command pushed, else the current branch. Never main or
 * master: `gh pr create --head feat/y` run on master named master as "the current branch", so master's CI woke the
 * session for hours. Null: stake the PR alone.
 */
const namedHead = (command: string): string | undefined => /(?:^|\s)(?:--head|-H)(?:=|\s+)(["']?)([^\s"']+)\1/.exec(command)?.[2]

export const headOwner = (command: string): string | undefined => /^([^:]+):/.exec(namedHead(command) ?? '')?.[1]

export const prHeadBranch = (command: string, pushed: string | null, here: string | null): string | null => {
  const named = namedHead(command)?.replace(/^[^:]+:/, '')
  const branch = named !== undefined && named !== '' ? named : pushed !== null && pushed !== '' ? pushed : here
  return branch === null || branch === '' || DEFAULT_BRANCHES.includes(branch) ? null : branch
}

/**
 * A PR merged or closed ends the stake for it and for its branch (the branch's commits too). Nothing left: no stake.
 * A PR or branch the stake does not hold changes nothing.
 */
export const endStake = (s: Stake, pr: number | null, branch: string | null): Stake => {
  const before = lanesOf(s)
  const lanes = before.filter(l => l.pr !== pr && (!branch || l.branch !== branch))
  if (lanes.length === before.length) return s
  if (!lanes.length) return NO_STAKE
  const commits = (s.commits ?? []).filter(c => c.branch && lanes.some(l => l.branch === c.branch))
  return withCommits(withLanes({ ...s, why: 'remaining stake' }, lanes), commits)
}

// ---- answering the model's own poll ----

export type Ask =
  | { kind: 'git'; format: 'long' | 'short' | 'v1' | 'v2'; branch: boolean }
  | { kind: 'checks'; pr: number | null }

const GIT_FLAGS: Record<string, { format?: 'short' | 'v1' | 'v2'; branch?: true }> = {
  '-s': { format: 'short' },
  '--short': { format: 'short' },
  '-b': { branch: true },
  '--branch': { branch: true },
  '-sb': { format: 'short', branch: true },
  '-bs': { format: 'short', branch: true },
  '--porcelain': { format: 'v1' },
  '--porcelain=v1': { format: 'v1' },
  '--porcelain=v2': { format: 'v2' },
}

/**
 * The model's shell command, if it is a plain poll radar holds a fresh copy of: `git status` with only the format
 * flags above, or `gh pr checks` with at most a PR number. Anything else (a pipe, a path, `--long`, `--watch`) runs.
 */
export const matchAsk = (command: string): Ask | null => {
  const words = command.trim().replace(/;+$/, '').trim().split(/\s+/)
  if (words[0] === 'git') {
    const rest = words.slice(1).filter(w => w !== '--no-pager' && w !== '--no-optional-locks')
    if (rest[0] !== 'status') return null
    let format: 'long' | 'short' | 'v1' | 'v2' = 'long'
    let branch = false
    for (const w of rest.slice(1)) {
      const f = GIT_FLAGS[w]
      if (f === undefined) return null
      if (f.format !== undefined) format = f.format
      if (f.branch) branch = true
    }
    // Long format always names the branch; radar answers it in short form with the branch line.
    return { kind: 'git', format, branch: branch || format === 'long' }
  }
  if (words[0] === 'gh' && words[1] === 'pr' && words[2] === 'checks') {
    if (words.length === 3) return { kind: 'checks', pr: null }
    if (words.length === 4 && /^#?\d+$/.test(words[3] ?? '')) return { kind: 'checks', pr: Number((words[3] ?? '').replace('#', '')) }
  }
  return null
}

/** True when a shell command may leave the shell in another directory, so radar's copy may be another repo's. */
export const movesCwd = (command: string): boolean => /(^|[\s;&|(])(cd|pushd|popd|chdir|Set-Location|sl|Push-Location|Pop-Location)(\s|$|;)/i.test(command)

export const answerGit = (ask: Extract<Ask, { kind: 'git' }>, g: Git, raw: string): string =>
  ask.format === 'v2' ? renderV2(raw, ask.branch) : renderShort(g, ask.branch)

/** `gh pr checks` as it prints off a terminal: name, state, elapsed, link, description, tab-separated. */
export const renderChecks = (pr: Pr, now: number): string =>
  pr.checks
    .map(c => {
      const start = ms(c.startedAt)
      const end = c.bucket === 'pending' ? now : ms(c.completedAt)
      const elapsed = start > 0 && end >= start ? duration(start, end) : '0'
      return `${c.name}\t${c.bucket}\t${elapsed}\t${c.link}\t\n`
    })
    .join('')

// ---- what the model is told ----

/** The provider's words in the one-time note (provider.ts); GitHub's by default. */
export type NoteWords = { prWhat: (n: number) => string; runsWhat: string; polls: string }

const GH_WORDS: NoteWords = {
  prWhat: n => `PR #${n}'s checks, reviews and comments`,
  runsWhat: `this branch's CI runs (and its PR, once there is one)`,
  polls: '`gh pr checks` or `gh run watch`',
}

export const noteText1 = (r: Remote | null, gitSeconds: number, ghSeconds: number, wakes: boolean, words: NoteWords = GH_WORDS): string => {
  const what = r?.pr !== null && r?.pr !== undefined ? words.prWhat(r.pr.number) : words.runsWhat
  const tell = wakes
    ? 'beside the next prompt, or in the next tool result while you work; a turn of its own when the session is idle comes only in the session that pushed or opened the PR (or ran `/radar watch`)'
    : 'beside the next prompt, or in the next tool result while you work'
  return (
    `radar (a plugin) watches this repo at no token cost: git status every ${gitSeconds}s, and ${what} every ${ghSeconds}s while something runs. ` +
    `When CI finishes, a review or comment arrives or the PR is merged, radar tells you: ${tell}. ` +
    `So after a push you can end your turn instead of sleeping, or polling ${words.polls}.`
  )
}

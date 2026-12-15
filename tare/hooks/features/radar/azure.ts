// radar's Azure DevOps side, pure: where the remote points, the `az` command lines, and parsers that map az's JSON
// into radar's own shapes (watch.ts Pr, Check, Note, Run), so the status text, the notes to the model, the wake logic
// and the in-place answers work unchanged. Nothing here touches `$`; index.ts runs the commands.
//
// Built against Microsoft's documented commands and REST response shapes (each cited where it is used) and a
// stand-in (tare/scripts/radar/fake-az.mjs); not yet run against a live organization.
//
// Auth is az's own: `az login`, `az devops login`, or AZURE_DEVOPS_EXT_PAT in the environment (the extension reads it
// itself, see https://learn.microsoft.com/azure/devops/cli/log-in-via-pat). radar never reads, logs or stores a token.

import type { Bucket, Check, Note, Pr, Run } from './watch'

/** Where an Azure DevOps remote points. `orgUrl` is what `--org` takes. Names are decoded (`My Project`, not `%20`). */
export type AzRepo = { org: string; orgUrl: string; project: string; repo: string }

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

const enc = (s: string): string => encodeURIComponent(s)

const stripGit = (s: string): string => s.replace(/\.git$/i, '')

/** `<project>/_git/<repo>` (or `_git/<repo>`, the project named like the repo), with `_optimized`/`_full` skipped. */
const fromPath = (path: string, org: string, orgUrl: string): AzRepo | null => {
  const parts = path.split(/[?#]/)[0]?.split('/').filter(p => p !== '') ?? []
  const at = parts.indexOf('_git')
  if (at < 0) return null
  const tail = parts.slice(at + 1).filter(p => p !== '_optimized' && p !== '_full')
  const repo = tail[0]
  if (repo === undefined) return null
  const project = at > 0 ? parts[at - 1] : repo
  if (project === undefined) return null
  return { org: decode(org), orgUrl, project: decode(project), repo: decode(stripGit(repo)) }
}

/**
 * The Azure DevOps coordinates of a git remote URL, or null when it is not one. Forms (Azure Repos "clone" URLs):
 * `https://[user@]dev.azure.com/<org>/<project>/_git/<repo>`, `https://<org>.visualstudio.com/[DefaultCollection/]<project>/_git/<repo>`,
 * `git@ssh.dev.azure.com:v3/<org>/<project>/<repo>`, `<org>@vs-ssh.visualstudio.com:v3/<org>/<project>/<repo>`,
 * and the `ssh://` spellings of both SSH hosts.
 */
export const detectAzure = (url: string): AzRepo | null => {
  const u = (url.trim().split(/\r?\n/)[0] ?? '').trim()
  let m = /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/(.+)$/i.exec(u)
  if (m !== null) {
    const org = m[1] ?? ''
    return fromPath(m[2] ?? '', org, `https://dev.azure.com/${enc(decode(org))}`)
  }
  m = /^https?:\/\/(?:[^@/]+@)?([^./@]+)\.visualstudio\.com\/(.+)$/i.exec(u)
  if (m !== null) {
    const org = m[1] ?? ''
    const path = (m[2] ?? '').replace(/^DefaultCollection\//i, '')
    return fromPath(path, org, `https://${org}.visualstudio.com`)
  }
  m = /^(?:ssh:\/\/)?(?:[^@/]+@)?(ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)(?::\d+)?[:/]v3\/([^/]+)\/([^/]+)\/([^/]+?)\/?$/i.exec(u)
  if (m !== null) {
    const org = decode(m[2] ?? '')
    const orgUrl = (m[1] ?? '').toLowerCase().startsWith('vs-ssh') ? `https://${org}.visualstudio.com` : `https://dev.azure.com/${enc(org)}`
    return { org, orgUrl, project: decode(m[3] ?? ''), repo: decode(stripGit(m[4] ?? '')) }
  }
  return null
}

/** The remote a branch tracks: `origin/feat/x` is `origin`; no upstream, `origin`. */
export const remoteNameOf = (upstream: string | null): string => {
  const name = upstream?.split('/')[0] ?? ''
  return name === '' ? 'origin' : name
}

export const remoteArgv = (name: string, push = false): string[] => ['git', 'remote', 'get-url', ...(push ? ['--push'] : []), '--', name]

// ---- web links (radar builds them; the CLI's REST `url` fields are API links, not pages) ----

export const prWebUrl = (r: AzRepo, id: number): string => `${r.orgUrl}/${enc(r.project)}/_git/${enc(r.repo)}/pullrequest/${id}`
export const buildWebUrl = (r: AzRepo, id: number | string): string => `${r.orgUrl}/${enc(r.project)}/_build/results?buildId=${id}`

// ---- command lines. Org, project and repository are always passed from the remote, never --detect. ----

const ORG = (r: AzRepo): string[] => ['--org', r.orgUrl]

/**
 * Is the azure-devops extension there? Exit 0 with its version, non-zero when it is not installed; a throw from
 * `$.process.run` means no az at all. https://learn.microsoft.com/cli/azure/extension#az-extension-show
 */
export const AZ_EXT_ARGV = ['az', 'extension', 'show', '--name', 'azure-devops', '--query', 'version', '-o', 'tsv'] as const

/**
 * Signed in, and can read this project: the cheapest documented call that needs both.
 * https://learn.microsoft.com/cli/azure/devops/project#az-devops-project-show
 */
export const azSignInArgv = (r: AzRepo): string[] => ['az', 'devops', 'project', 'show', '--project', r.project, ...ORG(r), '-o', 'json']

/**
 * Who am I (to leave out my own comments and votes): `_apis/connectionData` through `az devops invoke`. Best effort:
 * the connectionData resource is not in the public REST reference, so a failure only leaves radar without a name.
 * https://learn.microsoft.com/cli/azure/devops#az-devops-invoke
 */
export const azWhoArgv = (r: AzRepo): string[] => [
  'az', 'devops', 'invoke', '--area', 'Location', '--resource', 'connectionData', ...ORG(r), '--api-version', '7.1-preview', '-o', 'json',
]

/**
 * The branch's active PR. Output: a JSON array of GitPullRequest.
 * https://learn.microsoft.com/cli/azure/repos/pr#az-repos-pr-list ;
 * shape: https://learn.microsoft.com/rest/api/azure/devops/git/pull-requests/get-pull-requests
 */
export const azPrListArgv = (r: AzRepo, branch: string): string[] => [
  'az', 'repos', 'pr', 'list', '--source-branch', `refs/heads/${branch}`, '--status', 'active', '--top', '5',
  ...ORG(r), '--project', r.project, '--repository', r.repo, '-o', 'json',
]

/**
 * One PR by id: how radar learns a PR it watched was completed or abandoned (it drops out of the active list).
 * https://learn.microsoft.com/cli/azure/repos/pr#az-repos-pr-show (takes no --project)
 */
export const azPrShowArgv = (r: AzRepo, id: number): string[] => ['az', 'repos', 'pr', 'show', '--id', String(id), ...ORG(r), '-o', 'json']

/**
 * The PR's policy evaluations (build validation, status checks, reviewer policies). Output: a JSON array of
 * PolicyEvaluationRecord. https://learn.microsoft.com/cli/azure/repos/pr/policy#az-repos-pr-policy-list ;
 * shape: https://learn.microsoft.com/rest/api/azure/devops/policy/evaluations/list
 */
export const azPolicyArgv = (r: AzRepo, id: number): string[] => ['az', 'repos', 'pr', 'policy', 'list', '--id', String(id), ...ORG(r), '-o', 'json']

/**
 * The branch's pipeline runs, newest first (there is no commit filter: radar keeps the runs whose sourceVersion is
 * HEAD). Output: a JSON array of Build. https://learn.microsoft.com/cli/azure/pipelines/runs#az-pipelines-runs-list ;
 * shape: https://learn.microsoft.com/rest/api/azure/devops/build/builds/list
 */
export const azRunsArgv = (r: AzRepo, branch: string): string[] => [
  'az', 'pipelines', 'runs', 'list', '--branch', `refs/heads/${branch}`, '--top', '10', '--query-order', 'QueueTimeDesc',
  ...ORG(r), '--project', r.project, '-o', 'json',
]

/**
 * The PR's comment threads (comments and vote updates). Output: `{ count, value: GitPullRequestCommentThread[] }`,
 * invoke returning the REST body as is. Route values are the PR's own project and repository ids when known.
 * https://learn.microsoft.com/cli/azure/devops#az-devops-invoke ;
 * shape: https://learn.microsoft.com/rest/api/azure/devops/git/pull-request-threads/list
 */
export const azThreadsArgv = (r: AzRepo, id: number, projectId: string, repositoryId: string): string[] => [
  'az', 'devops', 'invoke', '--area', 'git', '--resource', 'pullRequestThreads', '--route-parameters',
  `project=${projectId === '' ? r.project : projectId}`, `repositoryId=${repositoryId === '' ? r.repo : repositoryId}`, `pullRequestId=${id}`,
  ...ORG(r), '--api-version', '7.1', '-o', 'json',
]

// ---- failures ----

export type AzFailure = 'auth' | 'extension' | 'not-found' | 'other'

/** How a failed az call reads, from its stderr. */
export const azFailure = (stderr: string): AzFailure => {
  const s = stderr.toLowerCase()
  if (s.includes('misspelled or not recognized') || s.includes('extension azure-devops') || s.includes('use_dynamic_install')) return 'extension'
  if (
    s.includes('az login') ||
    s.includes('az devops login') ||
    s.includes('login command') ||
    s.includes('authenticat') ||
    s.includes('unauthorized') ||
    s.includes('401') ||
    s.includes('tf400813') ||
    s.includes('personal access token') ||
    s.includes('credentials')
  )
    return 'auth'
  if (s.includes('tf200016') || s.includes('does not exist') || s.includes('404') || s.includes('not found')) return 'not-found'
  return 'other'
}

/** radar's off-reason after the sign-in call failed. */
export const azOffReason = (stderr: string, r: AzRepo): string => {
  const why = azFailure(stderr)
  if (why === 'extension') return 'azure-devops extension missing'
  if (why === 'auth') return `az not signed in to ${r.org}`
  if (why === 'not-found') return `project ${r.project} not found in ${r.org}, or no access`
  const line = stderr.trim().split(/\r?\n/)[0] ?? ''
  return `az devops failed: ${line.replace(/^ERROR:\s*/i, '').slice(0, 120)}`
}

// ---- parsers ----

type J = Record<string, unknown>

const obj = (v: unknown): J => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as J) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const numOf = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)

/** A JSON array, or the REST envelope `{ count, value: [...] }` (what `az devops invoke` passes through). */
const list = (out: string): unknown[] => {
  const j = JSON.parse(out) as unknown
  if (Array.isArray(j)) return j
  const v = obj(j).value
  return Array.isArray(v) ? v : []
}

/** `az extension show ... --query version -o tsv`: the version, `''` when none printed. */
export const parseAzExt = (out: string): string => out.trim().split(/\r?\n/)[0]?.trim() ?? ''

export type AzSelf = { id: string; name: string; uniqueName: string }

/** connectionData's `authenticatedUser`: id (GUID), the display name, and the sign-in name when given. */
export const parseAzWho = (out: string): AzSelf | null => {
  try {
    const u = obj(obj(JSON.parse(out)).authenticatedUser)
    const id = str(u.id)
    if (id === '') return null
    const props = obj(u.properties)
    const account = str(obj(props.Account).$value)
    return { id, name: str(u.providerDisplayName) || str(u.customDisplayName) || account, uniqueName: account }
  } catch {
    return null
  }
}

/** A reviewer's vote (IdentityRefWithVote.vote): 10 approved, 5 approved with suggestions, 0 none, -5 waiting, -10 rejected. */
export type Reviewer = { id: string; name: string; vote: number; isRequired: boolean; isContainer: boolean }

/** The fields radar reads of one GitPullRequest. */
export type AzPr = {
  id: number
  title: string
  /** `active`, `completed`, `abandoned` (PullRequestStatus). */
  status: string
  isDraft: boolean
  /** `succeeded`, `conflicts`, `failure`, `rejectedByPolicy`, `queued`, `notSet` (PullRequestAsyncStatus). */
  mergeStatus: string
  /** lastMergeSourceCommit.commitId: the source branch head the PR last merged. */
  headOid: string
  sourceRefName: string
  url: string
  projectId: string
  repositoryId: string
  reviewers: Reviewer[]
}

const azPrOf = (raw: unknown, r: AzRepo): AzPr | null => {
  const p = obj(raw)
  const id = numOf(p.pullRequestId)
  if (!Number.isFinite(id)) return null
  const repo = obj(p.repository)
  return {
    id,
    title: str(p.title),
    status: str(p.status) || 'active',
    isDraft: p.isDraft === true,
    mergeStatus: str(p.mergeStatus),
    headOid: str(obj(p.lastMergeSourceCommit).commitId),
    sourceRefName: str(p.sourceRefName),
    url: prWebUrl(r, id),
    projectId: str(obj(repo.project).id),
    repositoryId: str(repo.id),
    reviewers: (Array.isArray(p.reviewers) ? p.reviewers : []).map(x => {
      const v = obj(x)
      return {
        id: str(v.id),
        name: str(v.displayName),
        vote: Number.isFinite(numOf(v.vote)) ? numOf(v.vote) : 0,
        isRequired: v.isRequired === true,
        isContainer: v.isContainer === true,
      }
    }),
  }
}

/** `az repos pr list` output: the first PR, null for none. */
export const parseAzPrList = (out: string, r: AzRepo): AzPr | null => {
  for (const raw of list(out)) {
    const p = azPrOf(raw, r)
    if (p !== null) return p
  }
  return null
}

/** `az repos pr show` output: one GitPullRequest object. */
export const parseAzPrShow = (out: string, r: AzRepo): AzPr | null => azPrOf(JSON.parse(out) as unknown, r)

/** The raw JSON object of one PR in a list output, for answering the model's `az repos pr show`. */
export const azPrRaw = (out: string, id: number): unknown =>
  list(out).find(x => numOf(obj(x).pullRequestId) === id)

// Policy type ids (PolicyTypeRef.id) as Azure DevOps ships them; display names are matched too.
const BUILD_TYPE = '0609b952-1397-4640-95ec-e00a01b2c241'
const STATUS_TYPE = 'cbdc66da-9728-4af8-aada-9a5a32e4a226'
const MIN_REVIEWERS_TYPE = 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd'
const REQUIRED_REVIEWERS_TYPE = 'fd2167ab-b0be-447a-8ec8-39368250530e'

export type PolicyKind = 'build' | 'status' | 'reviewers' | 'other'

export const policyKind = (type: { id: string; displayName: string }): PolicyKind => {
  const id = type.id.toLowerCase()
  const name = type.displayName.toLowerCase()
  if (id === BUILD_TYPE || name === 'build') return 'build'
  if (id === STATUS_TYPE || name === 'status') return 'status'
  if (id === MIN_REVIEWERS_TYPE || id === REQUIRED_REVIEWERS_TYPE || name.includes('reviewer')) return 'reviewers'
  return 'other'
}

/**
 * A policy evaluation's status (PolicyEvaluationStatus) in radar's check words: approved pass, rejected or broken
 * fail, queued or running pending, notApplicable skipping. An optional (non-blocking) policy queued with no build
 * started is one nobody queued (a manual build): skipping, so it does not keep radar waiting forever.
 */
export const policyBucket = (status: string, isBlocking: boolean, hasBuild: boolean): Bucket => {
  const s = status.toLowerCase()
  if (s === 'approved') return 'pass'
  if (s === 'rejected' || s === 'broken') return 'fail'
  if (s === 'notapplicable') return 'skipping'
  if (s === 'queued' && !isBlocking && !hasBuild) return 'skipping'
  return 'pending'
}

/** What the reviewer policies say together: none, all approved, any rejected, or still waiting. */
export type ReviewPolicy = 'none' | 'approved' | 'rejected' | 'pending'

export type AzPolicies = { checks: Check[]; review: ReviewPolicy }

/**
 * `az repos pr policy list` output. Build-validation and status policies become radar's checks (counts, failures,
 * links to the build). Reviewer policies feed the review decision instead: counted as checks they would hold
 * "CI finished" back until a person votes. Other policies (comment resolution, work items) are left out.
 * `context` is the policy's internal data (not in the public reference): `buildId`, `buildStartedUtc` read when there.
 */
export const parseAzPolicies = (out: string, r: AzRepo): AzPolicies => {
  const checks: Check[] = []
  const reviews: string[] = []
  for (const raw of list(out)) {
    const e = obj(raw)
    const conf = obj(e.configuration)
    if (conf.isEnabled === false || conf.isDeleted === true) continue
    const type = obj(conf.type)
    const kind = policyKind({ id: str(type.id), displayName: str(type.displayName) })
    const status = str(e.status)
    if (kind === 'reviewers') {
      reviews.push(status.toLowerCase())
      continue
    }
    if (kind === 'other') continue
    const settings = obj(conf.settings)
    const context = obj(e.context)
    const buildId = str(context.buildId)
    const name =
      str(settings.displayName) ||
      (kind === 'status'
        ? [str(settings.statusGenre), str(settings.statusName)].filter(Boolean).join('/') || 'status'
        : `build ${str(settings.buildDefinitionId)}`.trim())
    const bucket = policyBucket(status, conf.isBlocking !== false, buildId !== '')
    checks.push({
      name,
      workflow: str(type.displayName) || kind,
      bucket,
      startedAt: str(context.buildStartedUtc) || str(e.startedDate),
      completedAt: bucket === 'pending' ? '' : str(e.completedDate),
      link: buildId === '' ? '' : buildWebUrl(r, buildId),
    })
  }
  const review: ReviewPolicy =
    reviews.length === 0
      ? 'none'
      : reviews.some(s => s === 'rejected')
        ? 'rejected'
        : reviews.every(s => s === 'approved' || s === 'notapplicable')
          ? 'approved'
          : 'pending'
  return { checks, review }
}

/** A vote (10, 5, -5, -10) as a note kind; 0 (a reset) is no news. watch.ts noteText words them. */
export const voteKind = (vote: number): string | null =>
  vote >= 10 ? 'APPROVED' : vote >= 5 ? 'APPROVED_WITH_SUGGESTIONS' : vote <= -10 ? 'REJECTED' : vote <= -5 ? 'WAITING_FOR_AUTHOR' : null

const prop = (props: J, key: string): string => str(obj(props[key]).$value)

/**
 * The threads' human activity as notes: each comment that is not a system message and not deleted, and each vote
 * (from the system's `VoteUpdate` threads, which carry who voted, the vote and when). Other system threads (merge
 * attempts, ref updates, reviewer changes) are skipped. `self` (from connectionData) drops one's own.
 */
export const parseAzThreads = (out: string, self: AzSelf | null): Note[] => {
  const notes: Note[] = []
  const mine = (id: string, unique: string): boolean =>
    self !== null && ((id !== '' && id.toLowerCase() === self.id.toLowerCase()) || (unique !== '' && unique.toLowerCase() === self.uniqueName.toLowerCase()))
  for (const raw of list(out)) {
    const t = obj(raw)
    if (t.isDeleted === true) continue
    const props = obj(t.properties)
    const type = prop(props, 'CodeReviewThreadType')
    if (type === 'VoteUpdate') {
      const kind = voteKind(numOf(prop(props, 'CodeReviewVoteResult')))
      if (kind === null || mine(prop(props, 'CodeReviewVotedByTfId'), '')) continue
      notes.push({ author: prop(props, 'CodeReviewVotedByDisplayName'), at: str(t.publishedDate), kind })
      continue
    }
    for (const c of Array.isArray(t.comments) ? t.comments : []) {
      const k = obj(c)
      if (k.isDeleted === true || str(k.commentType).toLowerCase() === 'system') continue
      const author = obj(k.author)
      if (mine(str(author.id), str(author.uniqueName))) continue
      const at = str(k.publishedDate)
      if (at === '') continue
      notes.push({ author: str(author.displayName), at, kind: 'comment' })
    }
  }
  return notes
}

/** The review decision in radar's (GitHub's) words, from the votes and the reviewer policies. */
export const reviewDecisionOf = (reviewers: readonly Reviewer[], review: ReviewPolicy): string => {
  if (reviewers.some(x => x.vote <= -5) || review === 'rejected') return 'CHANGES_REQUESTED'
  if (review === 'approved') return 'APPROVED'
  if (review === 'none' && reviewers.some(x => x.vote >= 5)) return 'APPROVED'
  return ''
}

const STATE: Record<string, string> = { active: 'OPEN', completed: 'MERGED', abandoned: 'CLOSED' }

/**
 * One radar Pr from the PR, its policies and its threads. A merge that cannot go ahead (conflicts, a failed or
 * policy-rejected merge) shows as a failed check named `merge (<status>)`, so the status line and the model see it.
 */
export const azPrToPr = (p: AzPr, policies: AzPolicies, notes: Note[]): Pr => {
  const ms = p.mergeStatus.toLowerCase()
  const merge: Check[] =
    p.status === 'active' && (ms === 'conflicts' || ms === 'failure' || ms === 'rejectedbypolicy')
      ? [{ name: `merge (${p.mergeStatus})`, workflow: 'merge', bucket: 'fail', startedAt: '', completedAt: '', link: p.url }]
      : []
  return {
    number: p.id,
    title: p.title,
    url: p.url,
    state: STATE[p.status.toLowerCase()] ?? 'OPEN',
    isDraft: p.isDraft,
    headOid: p.headOid,
    reviewDecision: reviewDecisionOf(p.reviewers, policies.review),
    checks: [...policies.checks, ...merge],
    notes,
  }
}

/** BuildStatus in radar's run words (GitHub's): only `completed` is done. */
export const runStatusOf = (status: string): string => {
  const s = status.toLowerCase()
  if (s === 'completed') return 'completed'
  if (s === 'inprogress' || s === 'cancelling') return 'in_progress'
  return 'queued'
}

/**
 * BuildResult in radar's conclusion words: succeeded success, failed failure, canceled cancelled. partiallySucceeded
 * (it built but something else failed, often tests marked continue-on-error) counts as a failure, so it is told.
 */
export const runConclusionOf = (result: string): string => {
  const r = result.toLowerCase()
  if (r === 'succeeded') return 'success'
  if (r === 'failed' || r === 'partiallysucceeded') return 'failure'
  if (r === 'canceled') return 'cancelled'
  return ''
}

/** `az pipelines runs list` output as radar runs (name: the pipeline's, headSha: sourceVersion, url: the results page). */
export const parseAzRuns = (out: string, r: AzRepo): Run[] =>
  list(out).map(raw => {
    const b = obj(raw)
    const id = numOf(b.id)
    return {
      id: Number.isFinite(id) ? id : 0,
      name: str(obj(b.definition).name) || str(b.buildNumber),
      status: runStatusOf(str(b.status)),
      conclusion: runConclusionOf(str(b.result)),
      headSha: str(b.sourceVersion),
      url: Number.isFinite(id) ? buildWebUrl(r, id) : '',
      createdAt: str(b.startTime) || str(b.queueTime),
    }
  })

/** The raw JSON object of one run in a list output, for answering `az pipelines runs show --id`. */
export const azRunRaw = (out: string, id: number): unknown => list(out).find(x => numOf(obj(x).id) === id)

// ---- answering the model's own poll ----

export type AzAsk =
  | { kind: 'az'; what: 'pr-list'; branch: string; flags: AzFlags }
  | { kind: 'az'; what: 'pr-show'; id: number; flags: AzFlags }
  | { kind: 'az'; what: 'policy'; id: number; flags: AzFlags }
  | { kind: 'az'; what: 'runs-list'; branch: string; top: number | null; flags: AzFlags }
  | { kind: 'az'; what: 'runs-show'; id: number; flags: AzFlags }

/** Coordinates the model named; each must match radar's own for an answer. */
export type AzFlags = { org?: string; project?: string; repository?: string }

const VALUE_FLAGS: Record<string, keyof AzFlags | 'id' | 'branch' | 'source' | 'status' | 'top' | 'output'> = {
  '--org': 'org',
  '--organization': 'org',
  '--project': 'project',
  '-p': 'project',
  '--repository': 'repository',
  '-r': 'repository',
  '--id': 'id',
  '--branch': 'branch',
  '--source-branch': 'source',
  '-s': 'source',
  '--status': 'status',
  '--top': 'top',
  '-o': 'output',
  '--output': 'output',
}

/** Which flags each command may carry and still be "the plain form" radar holds a copy of. */
const ALLOWED: Record<AzAsk['what'], readonly string[]> = {
  'pr-list': ['org', 'project', 'repository', 'source', 'status', 'output'],
  'pr-show': ['org', 'id', 'output'],
  policy: ['org', 'id', 'output'],
  'runs-list': ['org', 'project', 'branch', 'top', 'output'],
  'runs-show': ['org', 'project', 'id', 'output'],
}

const branchOf = (ref: string): string => ref.replace(/^refs\/heads\//, '')

/**
 * The model's shell command, if it is a plain az poll radar holds a fresh copy of: `az repos pr list --source-branch
 * <b> [--status active]`, `az repos pr show --id <n>`, `az repos pr policy list --id <n>`, `az pipelines runs list
 * --branch <b> [--top <n>]`, `az pipelines runs show --id <n>`, each with at most --org/--project/--repository and
 * `-o json`. Anything else (a pipe, --query, another output format, a quoted value, --detect) runs.
 */
export const matchAzAsk = (command: string): AzAsk | null => {
  const words = command.trim().replace(/;+$/, '').trim().split(/\s+/)
  if (words[0] !== 'az') return null
  const head = words.slice(1, words[2] === 'pr' && words[3] === 'policy' ? 5 : 4).join(' ')
  const what: AzAsk['what'] | undefined = (
    {
      'repos pr list': 'pr-list',
      'repos pr show': 'pr-show',
      'repos pr policy list': 'policy',
      'pipelines runs list': 'runs-list',
      'pipelines runs show': 'runs-show',
    } as Record<string, AzAsk['what']>
  )[head]
  if (what === undefined) return null
  const rest = words.slice(1 + head.split(' ').length)
  const got: Record<string, string> = {}
  for (let i = 0; i < rest.length; i += 2) {
    const flag = VALUE_FLAGS[rest[i] ?? '']
    const value = rest[i + 1]
    if (flag === undefined || value === undefined || value.startsWith('-') || /["'|&;<>`$]/.test(value)) return null
    if (!ALLOWED[what].includes(flag) || got[flag] !== undefined) return null
    got[flag] = value
  }
  if (got.output !== undefined && got.output !== 'json') return null
  const flags: AzFlags = {
    ...(got.org !== undefined ? { org: got.org } : {}),
    ...(got.project !== undefined ? { project: got.project } : {}),
    ...(got.repository !== undefined ? { repository: got.repository } : {}),
  }
  const id = got.id !== undefined && /^\d+$/.test(got.id) ? Number(got.id) : null
  if (what === 'pr-list') {
    if (got.source === undefined || (got.status !== undefined && got.status !== 'active')) return null
    return { kind: 'az', what, branch: branchOf(got.source), flags }
  }
  if (what === 'runs-list') {
    if (got.branch === undefined) return null
    const top = got.top === undefined ? null : /^\d+$/.test(got.top) ? Number(got.top) : NaN
    if (Number.isNaN(top)) return null
    return { kind: 'az', what, branch: branchOf(got.branch), top, flags }
  }
  if (id === null) return null
  return { kind: 'az', what, id, flags }
}

const same = (a: string, b: string): boolean => decode(a).replace(/\/+$/, '').toLowerCase() === decode(b).replace(/\/+$/, '').toLowerCase()

/** True when the coordinates the model named (if any) are radar's own repo. */
export const flagsMatch = (f: AzFlags, r: AzRepo): boolean =>
  (f.org === undefined || same(f.org, r.orgUrl) || same(f.org, `https://dev.azure.com/${r.org}`) || same(f.org, `https://${r.org}.visualstudio.com`)) &&
  (f.project === undefined || same(f.project, r.project)) &&
  (f.repository === undefined || same(f.repository, r.repo))

/** az prints JSON indented by two spaces. */
export const azJson = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`

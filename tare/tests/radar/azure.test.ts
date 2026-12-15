// radar on Azure DevOps: remote detection, az's JSON mapped into radar's shapes, the off-reasons, the model's own
// az polls answered in place, and whole flows with a mocked process runner. Fixtures follow Microsoft's documented
// response shapes (GitPullRequest, PolicyEvaluationRecord, GitPullRequestCommentThread, Build); names are made up.

import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import {
  azOffReason,
  azPrToPr,
  detectAzure,
  flagsMatch,
  matchAzAsk,
  parseAzPolicies,
  parseAzPrList,
  parseAzPrShow,
  parseAzRuns,
  parseAzThreads,
  parseAzWho,
  policyBucket,
  policyKind,
  remoteNameOf,
  reviewDecisionOf,
  runConclusionOf,
  runStatusOf,
  voteKind,
} from '../../hooks/features/radar/azure'
import type { AzRepo, Reviewer } from '../../hooks/features/radar/azure'
import { AZURE, GITHUB, detect, hostedSeconds } from '../../hooks/features/radar/provider'
import { eventsBetween, noteText1, remoteText } from '../../hooks/features/radar/watch'
import { solo } from '../solo'

const OID = 'c81aad28f3305006a57d9e0f71e702e6a37b662f'
const OLD = '0b1c2d3e4f5061728394a5b6c7d8e9f001122334'
const PROJ_ID = '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c'
const REPO_ID = 'a7c1f2d4-5e6f-4c4b-9a5e-1d2b3c4d5e6f'
const SELF_ID = 'd6a1e9c2-0b7f-4a8e-9c3d-2e1f0a9b8c7d'
const ROBIN_ID = 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b'
const SERVICE_ID = '41113706-4320-4083-9150-925feb93fc22'
const T0 = Date.parse('2026-11-30T10:00:00Z')
const iso = (ms: number): string => new Date(ms).toISOString()

const REPO: AzRepo = { org: 'contoso', orgUrl: 'https://dev.azure.com/contoso', project: 'Fabrikam Web', repo: 'web-app' }
const REMOTE_URL = 'https://contoso@dev.azure.com/contoso/Fabrikam%20Web/_git/web-app'
const API = `https://dev.azure.com/contoso/${PROJ_ID}/_apis`
const RESULTS = 'https://dev.azure.com/contoso/Fabrikam%20Web/_build/results?buildId='

const identity = (id: string, displayName: string, uniqueName: string) => ({
  id,
  displayName,
  uniqueName,
  url: `https://spsprodweu5.vssps.visualstudio.com/A00000000/_apis/Identities/${id}`,
  imageUrl: `https://dev.azure.com/contoso/_api/_common/identityImage?id=${id}`,
  descriptor: `aad.${id.slice(0, 8)}`,
})

const DANA = identity(SELF_ID, 'Dana Rivera', 'dana@contoso.com')
const ROBIN = identity(ROBIN_ID, 'Robin Lee', 'robin@contoso.com')

// ---- fixtures: as `az ... -o json` prints them ----

/** One GitPullRequest as `az repos pr list` lists it. */
const prJson = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  repository: {
    id: REPO_ID,
    name: 'web-app',
    url: `${API}/git/repositories/${REPO_ID}`,
    project: { id: PROJ_ID, name: 'Fabrikam Web', state: 'unchanged', visibility: 'private', lastUpdateTime: '0001-01-01T00:00:00' },
  },
  pullRequestId: 7,
  codeReviewId: 7,
  status: 'active',
  createdBy: DANA,
  creationDate: '2026-11-30T09:12:44.1234567Z',
  title: 'Parser rewrite',
  description: 'Replaces the hand-written parser.',
  sourceRefName: 'refs/heads/feat/x',
  targetRefName: 'refs/heads/main',
  mergeStatus: 'succeeded',
  isDraft: false,
  mergeId: '2f1d0c9b-8a7e-4d6c-b5a4-938271605f4e',
  lastMergeSourceCommit: { commitId: OID, url: `${API}/git/repositories/${REPO_ID}/commits/${OID}` },
  lastMergeTargetCommit: { commitId: OLD, url: `${API}/git/repositories/${REPO_ID}/commits/${OLD}` },
  lastMergeCommit: { commitId: '9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d', url: `${API}/git/repositories/${REPO_ID}/commits/9e8d7c6b` },
  reviewers: [
    {
      reviewerUrl: `${API}/git/repositories/${REPO_ID}/pullRequests/7/reviewers/${ROBIN_ID}`,
      vote: 0,
      hasDeclined: false,
      isRequired: true,
      isFlagged: false,
      ...ROBIN,
    },
  ],
  url: `${API}/git/repositories/${REPO_ID}/pullRequests/7`,
  supportsIterations: true,
  completionOptions: null,
  labels: [],
  ...over,
})

const BUILD_TYPE = { id: '0609b952-1397-4640-95ec-e00a01b2c241', url: `${API}/policy/types/0609b952-1397-4640-95ec-e00a01b2c241`, displayName: 'Build' }
const MIN_REVIEWERS_TYPE = { id: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd', url: `${API}/policy/types/fa4e907d`, displayName: 'Minimum number of reviewers' }
const COMMENTS_TYPE = { id: 'c6a1889d-b943-4856-b76f-9e46bb6b0df2', url: `${API}/policy/types/c6a1889d`, displayName: 'Comment requirements' }

/** One PolicyEvaluationRecord as `az repos pr policy list` prints it. */
const policy = (
  type: typeof BUILD_TYPE,
  status: string,
  settings: Record<string, unknown>,
  context: Record<string, unknown> | null,
  over: { isBlocking?: boolean; completed?: boolean } = {},
): Record<string, unknown> => ({
  configuration: {
    createdBy: DANA,
    createdDate: '2026-01-14T08:00:00.000Z',
    isEnabled: true,
    isBlocking: over.isBlocking ?? true,
    isDeleted: false,
    settings: { ...settings, scope: [{ refName: 'refs/heads/main', matchKind: 'Exact', repositoryId: REPO_ID }] },
    isEnterpriseManaged: false,
    _links: { self: { href: `${API}/policy/configurations/4` }, policyType: { href: type.url } },
    revision: 2,
    id: 4,
    url: `${API}/policy/configurations/4`,
    type,
  },
  artifactId: `vstfs:///CodeReview/CodeReviewId/${PROJ_ID}/7`,
  evaluationId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  startedDate: iso(T0),
  completedDate: over.completed === true ? iso(T0 + 4 * 60_000) : null,
  status,
  context,
})

const ciBuild = (status: string): Record<string, unknown> =>
  policy(
    BUILD_TYPE,
    status,
    { buildDefinitionId: 12, queueOnSourceUpdateOnly: true, manualQueueOnly: false, displayName: 'CI build', validDuration: 720 },
    {
      lastMergeCommitId: '9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d',
      lastMergeSourceCommitId: OID,
      lastMergeTargetCommitId: OLD,
      buildId: 311,
      buildDefinitionId: 12,
      buildStartedUtc: iso(T0),
      isExpired: false,
      buildIsNotCurrent: false,
      wasAutoRequeued: false,
    },
    { completed: status === 'approved' || status === 'rejected' },
  )

const reviewers = (status: string) => policy(MIN_REVIEWERS_TYPE, status, { minimumApproverCount: 1, creatorVoteCounts: false, allowDownvotes: false, resetOnSourcePush: false }, null)
const comments = (status: string) => policy(COMMENTS_TYPE, status, {}, null)
const nightly = policy(
  BUILD_TYPE,
  'queued',
  { buildDefinitionId: 15, queueOnSourceUpdateOnly: false, manualQueueOnly: true, displayName: 'Nightly perf', validDuration: 0 },
  {},
  { isBlocking: false },
)

const prop = (value: string | number) => ({ $type: typeof value === 'number' ? 'System.Int32' : 'System.String', $value: value })

/** `az devops invoke --area git --resource pullRequestThreads`: the REST body, `{ count, value }`. */
const threadsJson = (extra: Record<string, unknown>[] = []): Record<string, unknown> => {
  const value = [
    {
      pullRequestThreadContext: null,
      id: 141,
      publishedDate: '2026-11-30T09:12:50.74Z',
      lastUpdatedDate: '2026-11-30T09:12:50.74Z',
      comments: [
        {
          id: 1,
          parentCommentId: 0,
          author: { ...identity(SERVICE_ID, 'Microsoft.VisualStudio.Services.TFS', ''), isContainer: true },
          content: `The pull request is mergable and the target commit would be ${OID}.`,
          publishedDate: '2026-11-30T09:12:50.74Z',
          lastUpdatedDate: '2026-11-30T09:12:50.74Z',
          commentType: 'system',
          usersLiked: [],
        },
      ],
      threadContext: null,
      properties: { CodeReviewThreadType: prop('MergeAttempt'), CodeReviewMergeStatus: prop('Succeeded') },
      isDeleted: false,
    },
    {
      pullRequestThreadContext: null,
      id: 150,
      publishedDate: '2026-11-30T09:20:00Z',
      lastUpdatedDate: '2026-11-30T09:20:00Z',
      comments: [
        {
          id: 1,
          parentCommentId: 0,
          author: DANA,
          content: 'Self-review notes.',
          publishedDate: '2026-11-30T09:20:00Z',
          lastUpdatedDate: '2026-11-30T09:20:00Z',
          commentType: 'text',
          usersLiked: [],
        },
        {
          id: 2,
          parentCommentId: 1,
          author: ROBIN,
          publishedDate: '2026-11-30T09:21:00Z',
          lastUpdatedDate: '2026-11-30T09:22:00Z',
          isDeleted: true,
          commentType: 'text',
          usersLiked: [],
        },
      ],
      status: 'active',
      threadContext: { filePath: '/src/parser.ts', rightFileStart: { line: 5, offset: 1 }, rightFileEnd: { line: 5, offset: 13 } },
      properties: { 'Microsoft.TeamFoundation.Discussion.SupportsMarkdown': prop(1) },
      isDeleted: false,
    },
    ...extra,
  ]
  return { count: value.length, value }
}

const robinComment = (at: string): Record<string, unknown> => ({
  pullRequestThreadContext: null,
  id: 160,
  publishedDate: at,
  lastUpdatedDate: at,
  comments: [{ id: 1, parentCommentId: 0, author: ROBIN, content: 'Should this handle CRLF?', publishedDate: at, lastUpdatedDate: at, commentType: 'text', usersLiked: [] }],
  status: 'active',
  threadContext: null,
  properties: { 'Microsoft.TeamFoundation.Discussion.SupportsMarkdown': prop(1) },
  isDeleted: false,
})

const robinVote = (vote: number, at: string): Record<string, unknown> => ({
  pullRequestThreadContext: null,
  id: 161,
  publishedDate: at,
  lastUpdatedDate: at,
  comments: [
    {
      id: 1,
      parentCommentId: 0,
      author: { ...identity(SERVICE_ID, 'Microsoft.VisualStudio.Services.TFS', ''), isContainer: true },
      content: `Robin Lee voted ${vote}`,
      publishedDate: at,
      lastUpdatedDate: at,
      commentType: 'system',
      usersLiked: [],
    },
  ],
  threadContext: null,
  properties: {
    CodeReviewThreadType: prop('VoteUpdate'),
    CodeReviewVotedByDisplayName: prop('Robin Lee'),
    CodeReviewVotedByTfId: prop(ROBIN_ID),
    CodeReviewVoteResult: prop(String(vote)),
  },
  isDeleted: false,
})

/** One Build as `az pipelines runs list` prints it. */
const build = (id: number, status: string, result: string | null, sourceVersion = OID): Record<string, unknown> => ({
  _links: {
    self: { href: `${API}/build/Builds/${id}` },
    web: { href: `https://dev.azure.com/contoso/${PROJ_ID}/_build/results?buildId=${id}` },
  },
  properties: {},
  tags: [],
  validationResults: [],
  plans: [{ planId: '5c4b3a29-1807-4f6e-9d5c-4b3a29180706' }],
  triggerInfo: { 'ci.sourceBranch': 'refs/heads/feat/x', 'ci.sourceSha': sourceVersion, 'ci.message': 'Parser rewrite', 'ci.triggerRepository': REPO_ID },
  id,
  buildNumber: `20261130.${id - 308}`,
  status,
  result,
  queueTime: iso(T0 - 30_000),
  startTime: iso(T0),
  finishTime: status === 'completed' ? iso(T0 + 5 * 60_000) : null,
  url: `${API}/build/Builds/${id}`,
  definition: { drafts: [], id: 12, name: 'CI', url: `${API}/build/Definitions/12?revision=9`, uri: 'vstfs:///Build/Definition/12', path: '\\', type: 'build', queueStatus: 'enabled', revision: 9 },
  buildNumberRevision: 3,
  uri: `vstfs:///Build/Build/${id}`,
  sourceBranch: 'refs/heads/feat/x',
  sourceVersion,
  priority: 'normal',
  reason: 'individualCI',
  requestedFor: DANA,
  requestedBy: DANA,
  repository: { id: REPO_ID, type: 'TfsGit', name: 'web-app', url: 'https://dev.azure.com/contoso/Fabrikam%20Web/_git/web-app', clean: null, checkoutSubmodules: false },
  retainedByRelease: false,
  triggeredByBuild: null,
  appendCommitMessageToRunName: true,
})

const WHO = { authenticatedUser: { id: SELF_ID, descriptor: 'aad.ZDZhMWU5YzI', providerDisplayName: 'Dana Rivera', isActive: true, properties: { Account: { $type: 'System.String', $value: 'dana@contoso.com' } } }, instanceId: '00000000-0000-0000-0000-000000000000' }

const j = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`

// ---- pure ----

describe('remote detection', () => {
  test('every Azure DevOps URL form, names decoded', solo('radar'), () => {
    const fabrikam = { org: 'contoso', orgUrl: 'https://dev.azure.com/contoso', project: 'Fabrikam Web', repo: 'web-app' }
    expect(detectAzure('https://dev.azure.com/contoso/Fabrikam%20Web/_git/web-app')).toEqual(fabrikam)
    expect(detectAzure(REMOTE_URL)).toEqual(fabrikam)
    expect(detectAzure('https://dev.azure.com/contoso/Fabrikam%20Web/_git/web-app.git\n')).toEqual(fabrikam)
    expect(detectAzure('https://dev.azure.com/contoso/Fabrikam%20Web/_git/_optimized/web-app')).toEqual(fabrikam)
    expect(detectAzure('git@ssh.dev.azure.com:v3/contoso/Fabrikam%20Web/web-app')).toEqual(fabrikam)
    expect(detectAzure('ssh://git@ssh.dev.azure.com/v3/contoso/Fabrikam Web/web-app')).toEqual(fabrikam)
    expect(detectAzure('ssh://git@ssh.dev.azure.com:22/v3/contoso/Fabrikam%20Web/web-app/')).toEqual(fabrikam)
    const platform = { org: 'acme', orgUrl: 'https://acme.visualstudio.com', project: 'Platform', repo: 'api' }
    expect(detectAzure('https://acme.visualstudio.com/Platform/_git/api')).toEqual(platform)
    expect(detectAzure('https://acme@acme.visualstudio.com/Platform/_git/api')).toEqual(platform)
    expect(detectAzure('https://acme.visualstudio.com/DefaultCollection/Platform/_git/api')).toEqual(platform)
    expect(detectAzure('acme@vs-ssh.visualstudio.com:v3/acme/Platform/api')).toEqual(platform)
    expect(detectAzure('ssh://acme@vs-ssh.visualstudio.com:22/v3/acme/Platform/api')).toEqual(platform)
    // A repo named like its project drops the project segment.
    expect(detectAzure('https://dev.azure.com/acme/_git/tools')).toEqual({ org: 'acme', orgUrl: 'https://dev.azure.com/acme', project: 'tools', repo: 'tools' })
    expect(detectAzure('https://dev.azure.com/contoso/My%20Big%20Project/_git/My%20Repo')?.project).toBe('My Big Project')
  })

  test('anything else is not Azure DevOps; the tracked remote is read from the upstream', solo('radar'), () => {
    for (const url of ['https://github.com/contoso/web-app.git', 'git@github.com:contoso/web-app.git', 'https://gitlab.com/acme/api.git', 'https://dev.azure.com/contoso/Fabrikam', '', '# branch.oid abc\n# branch.head main']) {
      expect(detectAzure(url)).toBeNull()
    }
    expect(detect('https://github.com/contoso/web-app.git')).toEqual({ provider: 'github' })
    expect(detect(REMOTE_URL)).toEqual({ provider: 'azure', repo: REPO })
    expect(remoteNameOf('origin/feat/x')).toBe('origin')
    expect(remoteNameOf('upstream/main')).toBe('upstream')
    expect(remoteNameOf(null)).toBe('origin')
  })
})

describe('az JSON into radar shapes', () => {
  test('the PR: id, title, web URL, draft, head, reviewers; completed and abandoned map to merged and closed', solo('radar'), () => {
    const p = parseAzPrList(j([prJson()]), REPO)
    expect(p).toMatchObject({
      id: 7,
      title: 'Parser rewrite',
      status: 'active',
      isDraft: false,
      headOid: OID,
      url: 'https://dev.azure.com/contoso/Fabrikam%20Web/_git/web-app/pullrequest/7',
      projectId: PROJ_ID,
      repositoryId: REPO_ID,
    })
    expect(p?.reviewers).toEqual([{ id: ROBIN_ID, name: 'Robin Lee', vote: 0, isRequired: true, isContainer: false }])
    expect(parseAzPrList('[]\n', REPO)).toBeNull()
    const none = { checks: [], review: 'none' as const }
    expect(azPrToPr(parseAzPrShow(j(prJson({ status: 'completed' })), REPO)!, none, []).state).toBe('MERGED')
    expect(azPrToPr(parseAzPrShow(j(prJson({ status: 'abandoned' })), REPO)!, none, []).state).toBe('CLOSED')
    const draft = azPrToPr(parseAzPrList(j([prJson({ isDraft: true })]), REPO)!, none, [])
    expect(remoteText({ branch: 'feat/x', oid: OID, pr: draft, runs: [] }, T0)).toBe('PR #7 draft')
    // A merge that cannot go ahead is a failed check.
    const conflicted = azPrToPr(parseAzPrList(j([prJson({ mergeStatus: 'conflicts' })]), REPO)!, none, [])
    expect(conflicted.checks.map(c => [c.name, c.bucket])).toEqual([['merge (conflicts)', 'fail']])
  })

  test('policies: build and status become checks with build links; reviewer policies feed the decision; others are left out', solo('radar'), () => {
    const parsed = parseAzPolicies(j([ciBuild('running'), reviewers('queued'), comments('approved'), nightly]), REPO)
    expect(parsed.checks.map(c => [c.name, c.bucket, c.link])).toEqual([
      ['CI build', 'pending', `${RESULTS}311`],
      ['Nightly perf', 'skipping', ''],
    ])
    expect(parsed.checks[0]?.startedAt).toBe(iso(T0))
    expect(parsed.review).toBe('pending')
    expect(parseAzPolicies(j([ciBuild('rejected'), reviewers('approved')]), REPO)).toMatchObject({ checks: [{ bucket: 'fail' }], review: 'approved' })
    expect(parseAzPolicies(j([]), REPO)).toEqual({ checks: [], review: 'none' })
    expect(policyKind(BUILD_TYPE)).toBe('build')
    expect(policyKind({ id: 'fd2167ab-b0be-447a-8ec8-39368250530e', displayName: 'Required reviewers' })).toBe('reviewers')
    expect(policyKind({ id: 'cbdc66da-9728-4af8-aada-9a5a32e4a226', displayName: 'Status' })).toBe('status')
    expect(policyKind(COMMENTS_TYPE)).toBe('other')
    // PolicyEvaluationStatus: queued, running, approved, rejected, notApplicable, broken.
    expect(['queued', 'running', 'approved', 'rejected', 'notApplicable', 'broken'].map(s => policyBucket(s, true, true))).toEqual([
      'pending', 'pending', 'pass', 'fail', 'skipping', 'fail',
    ])
    expect(policyBucket('queued', false, false)).toBe('skipping')
    expect(policyBucket('queued', true, false)).toBe('pending')
  })

  test('votes: 10, 5, 0, -5, -10, and the decision from votes and reviewer policies', solo('radar'), () => {
    expect([10, 5, 0, -5, -10].map(voteKind)).toEqual(['APPROVED', 'APPROVED_WITH_SUGGESTIONS', null, 'WAITING_FOR_AUTHOR', 'REJECTED'])
    const r = (vote: number): Reviewer => ({ id: ROBIN_ID, name: 'Robin Lee', vote, isRequired: true, isContainer: false })
    expect(reviewDecisionOf([r(10)], 'none')).toBe('APPROVED')
    expect(reviewDecisionOf([r(5)], 'none')).toBe('APPROVED')
    expect(reviewDecisionOf([r(10)], 'pending')).toBe('')
    expect(reviewDecisionOf([r(0)], 'approved')).toBe('APPROVED')
    expect(reviewDecisionOf([r(-5)], 'approved')).toBe('CHANGES_REQUESTED')
    expect(reviewDecisionOf([r(-10)], 'none')).toBe('CHANGES_REQUESTED')
    expect(reviewDecisionOf([r(0)], 'rejected')).toBe('CHANGES_REQUESTED')
    expect(reviewDecisionOf([], 'none')).toBe('')
  })

  test('threads: human comments and votes, never system threads, deleted comments or my own', solo('radar'), () => {
    const self = parseAzWho(j(WHO))
    expect(self).toEqual({ id: SELF_ID, name: 'Dana Rivera', uniqueName: 'dana@contoso.com' })
    expect(parseAzWho('{"authenticatedUser":{}}')).toBeNull()
    expect(parseAzWho('not json')).toBeNull()
    const notes = parseAzThreads(j(threadsJson([robinComment('2026-11-30T09:30:00Z'), robinVote(10, '2026-11-30T09:31:00Z'), robinVote(0, '2026-11-30T09:32:00Z')])), self)
    expect(notes).toEqual([
      { author: 'Robin Lee', at: '2026-11-30T09:30:00Z', kind: 'comment' },
      { author: 'Robin Lee', at: '2026-11-30T09:31:00Z', kind: 'APPROVED' },
    ])
    // Without knowing who I am, my comment counts.
    expect(parseAzThreads(j(threadsJson()), null).map(n => n.author)).toEqual(['Dana Rivera'])
    // A bare array parses too (the REST body or the CLI's list).
    expect(parseAzThreads(j([robinComment('2026-11-30T09:30:00Z')]), self)).toHaveLength(1)
    // The words the model reads.
    const pr = azPrToPr(parseAzPrList(j([prJson()]), REPO)!, { checks: [], review: 'none' }, [])
    const found = eventsBetween(
      { branch: 'feat/x', oid: OID, pr, runs: [] },
      { branch: 'feat/x', oid: OID, pr: { ...pr, notes: [{ author: 'Robin Lee', at: 'a', kind: 'APPROVED_WITH_SUGGESTIONS' }, { author: 'Kim', at: 'b', kind: 'WAITING_FOR_AUTHOR' }, { author: 'Lou', at: 'c', kind: 'REJECTED' }] }, runs: [] },
      'Dana Rivera',
    )
    expect(found[0]?.text).toBe(
      'New on PR #7: Robin Lee approved with suggestions; Kim is waiting for the author; Lou rejected. https://dev.azure.com/contoso/Fabrikam%20Web/_git/web-app/pullrequest/7',
    )
  })

  test('runs: status and result into radar run words, the pipeline name, the results page', solo('radar'), () => {
    expect(['notStarted', 'postponed', 'inProgress', 'cancelling', 'completed', 'none'].map(runStatusOf)).toEqual([
      'queued', 'queued', 'in_progress', 'in_progress', 'completed', 'queued',
    ])
    expect(['succeeded', 'failed', 'canceled', 'partiallySucceeded', 'none', ''].map(runConclusionOf)).toEqual(['success', 'failure', 'cancelled', 'failure', '', ''])
    const runs = parseAzRuns(j([build(311, 'inProgress', null), build(309, 'completed', 'succeeded', OLD)]), REPO)
    expect(runs[0]).toEqual({ id: 311, name: 'CI', status: 'in_progress', conclusion: '', headSha: OID, url: `${RESULTS}311`, createdAt: iso(T0) })
    expect(runs[1]).toMatchObject({ status: 'completed', conclusion: 'success', headSha: OLD })
    expect(remoteText({ branch: 'feat/x', oid: OID, pr: null, runs: [runs[0]!] }, T0 + 2 * 60_000)).toBe('CI running 2m')
  })

  test('off-reasons tell az missing, extension missing and signed out apart', solo('radar'), () => {
    const login =
      'ERROR: Before you can run Azure DevOps commands, you need to run the login command(az login if using AAD/MSA identity else az devops login if using PAT token) to setup credentials.'
    expect(azOffReason(login, REPO)).toBe('az not signed in to contoso')
    expect(azOffReason("ERROR: 'devops' is misspelled or not recognized by the system.", REPO)).toBe('azure-devops extension missing')
    expect(azOffReason('ERROR: TF200016: The following project does not exist: Fabrikam Web.', REPO)).toBe('project Fabrikam Web not found in contoso, or no access')
    expect(azOffReason('ERROR: Connection reset', REPO)).toBe('az devops failed: Connection reset')
  })

  test('provider words and floors; GitHub keeps its own', solo('radar'), () => {
    expect(hostedSeconds('azure', 20)).toBe(60)
    expect(hostedSeconds('azure', 120)).toBe(120)
    expect(hostedSeconds('github', 20)).toBe(20)
    expect(GITHUB.whoArgv(null)).toEqual(['gh', 'api', 'user', '--jq', '.login'])
    expect(AZURE.prArgv(REPO, 'feat/x')).toEqual([
      'az', 'repos', 'pr', 'list', '--source-branch', 'refs/heads/feat/x', '--status', 'active', '--top', '5',
      '--org', 'https://dev.azure.com/contoso', '--project', 'Fabrikam Web', '--repository', 'web-app', '-o', 'json',
    ])
    expect(AZURE.notesArgv(REPO, { number: 7, projectId: PROJ_ID, repositoryId: REPO_ID })).toContain(`repositoryId=${REPO_ID}`)
    expect(GITHUB.checksArgv(null, { number: 7, projectId: '', repositoryId: '' })).toBeNull()
    const gh = noteText1(null, 30, 60, true)
    expect(noteText1(null, 30, 60, true, GITHUB)).toBe(gh)
    expect(noteText1(null, 30, 60, true, AZURE)).toContain("this branch's pipeline runs")
    expect(noteText1(null, 30, 60, true, AZURE)).toContain('`az pipelines runs list` or `az repos pr policy list`')
  })
})

describe('the model’s own az polls', () => {
  test('only the plain forms match', solo('radar'), () => {
    expect(matchAzAsk('az repos pr policy list --id 7')).toEqual({ kind: 'az', what: 'policy', id: 7, flags: {} })
    expect(matchAzAsk('az repos pr policy list --id 7 --org https://dev.azure.com/contoso -o json')).toEqual({
      kind: 'az', what: 'policy', id: 7, flags: { org: 'https://dev.azure.com/contoso' },
    })
    expect(matchAzAsk('az repos pr show --id 7')).toMatchObject({ what: 'pr-show', id: 7 })
    expect(matchAzAsk('az repos pr list --source-branch feat/x --status active')).toMatchObject({ what: 'pr-list', branch: 'feat/x' })
    expect(matchAzAsk('az repos pr list -s refs/heads/feat/x -p Fabrikam -r web-app')).toMatchObject({ what: 'pr-list', branch: 'feat/x', flags: { project: 'Fabrikam', repository: 'web-app' } })
    expect(matchAzAsk('az pipelines runs list --branch refs/heads/feat/x --top 3')).toMatchObject({ what: 'runs-list', branch: 'feat/x', top: 3 })
    expect(matchAzAsk('az pipelines runs show --id 311')).toMatchObject({ what: 'runs-show', id: 311 })
    for (const cmd of [
      'az repos pr list',
      'az repos pr list --source-branch feat/x --status all',
      'az repos pr policy list --id 7 | ConvertFrom-Json',
      'az repos pr policy list --id 7 --query [].status',
      'az repos pr policy list --id 7 -o table',
      'az repos pr policy list --id 7 --detect true',
      'az repos pr policy list',
      'az pipelines runs list',
      'az pipelines runs list --branch feat/x --status inProgress',
      'az repos pr list --source-branch feat/x --project "Fabrikam Web"',
      'az repos pr update --id 7 --status completed',
      'az devops invoke --area git',
    ]) {
      expect(matchAzAsk(cmd)).toBeNull()
    }
    expect(flagsMatch({}, REPO)).toBe(true)
    expect(flagsMatch({ org: 'https://dev.azure.com/contoso/', project: 'Fabrikam%20Web', repository: 'WEB-APP' }, REPO)).toBe(true)
    expect(flagsMatch({ org: 'https://contoso.visualstudio.com' }, REPO)).toBe(true)
    expect(flagsMatch({ org: 'https://dev.azure.com/acme' }, REPO)).toBe(false)
    expect(flagsMatch({ project: 'Other' }, REPO)).toBe(false)
  })
})

// ---- the feature in a session, az mocked ----

const GIT_OUT = [
  `# branch.oid ${OID}`,
  '# branch.head feat/x',
  '# branch.upstream origin/feat/x',
  '# branch.ab +2 -1',
  '1 .M N... 100644 100644 100644 aaa aaa src/a.ts',
  '? notes.md',
  '',
].join('\n')

/** offline: az is there with its extension, but Azure DevOps cannot be reached. */
type AzMode = 'ok' | 'missing' | 'no-ext' | 'signed-out' | 'offline'

type AzWorld = {
  argvs: string[][]
  statuses: (string | undefined)[]
  submits: string[]
  notifies: string[]
  engineCalls: string[]
  set: (s: Partial<AzState>) => void
  setAz: (mode: AzMode) => void
}

type AzState = { lane?: Record<string, unknown>; pr: Record<string, unknown> | null; shown: Record<string, unknown> | null; policies: unknown[]; threads: Record<string, unknown>; runs: unknown[] }

const START = { cwd: 'C:\\git\\web-app', surface: 'terminal', isInteractive: true } as const
const PROMPT = { text: 'hi', wait: false, origin: { kind: 'composer' } } as const
const radarCmd = { command: 'radar', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const

const azWorld = (on: On, opts: { az?: AzMode; remote?: string; env?: Record<string, string> } = {}): AzWorld => {
  let mode = opts.az ?? 'ok'
  const state: AzState = { pr: null, shown: null, policies: [], threads: threadsJson(), runs: [] }
  const w: AzWorld = {
    argvs: [],
    statuses: [],
    submits: [],
    notifies: [],
    engineCalls: [],
    set: s => Object.assign(state, s),
    setAz: m => {
      mode = m
    },
  }
  mock.store(on)
  mock.env(on, opts.env ?? {})
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.turns', () => ({ value: 1 }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.status', (_, e) => {
    w.statuses.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', (_, e) => {
    w.notifies.push(e.text)
    return { value: { isSent: true, channel: 'terminal_bell' } }
  })
  on('prompt.submit', (_, e) => {
    if (e.origin.kind === 'plugin') w.submits.push(e.text)
    return { text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', (_, e) => {
    w.engineCalls.push(e.tool === 'Bash' ? e.command : e.tool)
    if (e.tool === 'Bash' && e.command === 'git push origin lane') return { result: { gitOperation: { push: { branch: 'lane' } } } as never }
    return { result: { stdout: 'engine', stderr: '', interrupted: false } }
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    w.argvs.push(argv)
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const fail = (stderr: string) => ({ value: { exitCode: 1, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    if (argv.includes('for-each-ref')) return ok(`refs/heads/lane ${OID}  origin`)
    if (argv[0] === 'git') return argv[1] === 'remote' ? ok(`${opts.remote ?? REMOTE_URL}\n`) : ok(GIT_OUT)
    if (argv[0] === 'gh') throw new Error('spawn gh ENOENT')
    // az, az.cmd, or a RADAR_AZ stand-in (`node fake-az.mjs`): read the words after the command.
    const at = argv[0] === 'node' ? 2 : 1
    if (argv[0] !== 'az' && argv[0] !== 'az.cmd' && argv[0] !== 'node') return fail('unexpected')
    if (mode === 'missing') throw new Error(`spawn ${argv[0]} ENOENT`)
    const words = argv.slice(at, at + 3).join(' ')
    if (words === 'extension show --name') return mode === 'no-ext' ? fail('ERROR: The extension azure-devops is not installed.') : ok('1.0.1\n')
    if (mode === 'offline')
      return fail("ERROR: HTTPSConnectionPool(host='dev.azure.com', port=443): Max retries exceeded (Caused by NewConnectionError('Failed to establish a new connection: [Errno 11001] getaddrinfo failed'))")
    if (mode === 'signed-out')
      return fail('ERROR: Before you can run Azure DevOps commands, you need to run the login command(az login if using AAD/MSA identity else az devops login if using PAT token) to setup credentials.')
    if (words === 'devops project show') return ok(j({ id: PROJ_ID, name: 'Fabrikam Web', state: 'wellFormed' }))
    if (words === 'devops invoke --area') return argv.includes('connectionData') ? ok(j(WHO)) : ok(j(state.threads))
    if (words === 'repos pr list' && argv.includes('refs/heads/lane')) return ok(j(state.lane ? [state.lane] : []))
    if (words === 'repos pr list') return ok(j(state.pr === null ? [] : [state.pr]))
    if (words === 'repos pr show') return state.shown === null ? fail('ERROR: TF401180: The requested pull request was not found.') : ok(j(state.shown))
    if (words === 'repos pr policy') return ok(j(state.policies))
    if (words === 'pipelines runs list') return ok(j(state.runs))
    return fail('unexpected')
  })
  return w
}

const head = (a: string[]): string => a.slice(0, a[0] === 'az' ? 4 : 3).join(' ')

test('Azure lane policies wake without replacing folder answers', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on)
  w.set({ lane: prJson({ sourceRefName: 'refs/heads/lane' }), policies: [ciBuild('running')] })
  await $.session.start(START)
  await clock.advance(5_000)
  await $.tool.call({ tool: 'Bash', command: 'git push origin lane' })
  await clock.advance(10_000)
  expect(w.statuses.at(-1)).toContain('lane PR #7 checks 0/1')
  const list = await $.tool.call({ tool: 'Bash', command: 'az repos pr list --source-branch feat/x' })
  expect((list.result as { stdout: string }).stdout).toBe(j([]))
  w.set({ policies: [ciBuild('approved')] })
  await clock.advance(90_000)
  expect(w.submits[0]).toContain('CI on PR #7 (lane')
})

test('PR found, pipeline running, pipeline failed: the model is told and an idle session with a stake wakes', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on)
  w.set({ pr: prJson(), policies: [ciBuild('running'), reviewers('queued')] })
  await $.session.start(START)
  await clock.advance(5_000)
  // auto: the remote selects Azure before any gh call.
  expect(w.argvs.map(head)).toEqual([
    'git --no-optional-locks status',
    'git remote get-url',
    'az extension show --name',
    'az devops project show',
    'az devops invoke --area',
    'az repos pr list',
    'az repos pr policy',
    'az devops invoke --area',
  ])
  expect(w.statuses.at(-1)).toBe('feat/x +2 -1 · 2 dirty · PR #7 checks 0/1 0m')
  expect((await $.command.run(radarCmd)).text).toContain('az on as Dana Rivera (Azure DevOps contoso/Fabrikam Web)')
  await $.command.run({ ...radarCmd, args: 'watch' })

  const sent = await $.prompt.submit(PROMPT)
  expect(sent.context?.[0]).toContain("PR #7's policies, votes and comments every 60s")
  expect(sent.context?.[0]).toContain('`az pipelines runs list` or `az repos pr policy list`')
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })

  await clock.advance(6 * 60_000)
  expect(w.submits).toEqual([])
  w.set({ policies: [ciBuild('rejected'), reviewers('queued')] })
  await clock.advance(2 * 60_000)
  expect(w.submits).toHaveLength(1)
  expect(w.submits[0]).toContain(`radar: CI on PR #7 (feat/x at c81aad2) finished: 1 failed (CI build). First failure: ${RESULTS}311.`)
  expect(w.notifies[0]).toContain('CI on PR #7')
  expect(w.statuses.at(-1)).toBe('feat/x +2 -1 · 2 dirty · PR #7 checks 1/1 · 1 failed')
  // Azure reads no more often than every 60 seconds while something runs.
  const reads = w.argvs.filter(a => head(a) === 'az repos pr list').length
  expect(reads).toBeLessThanOrEqual(10)
})

test('a vote and a comment from someone else are news; my own comment is not', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on)
  w.set({ pr: prJson(), policies: [ciBuild('running')] })
  await $.session.start(START)
  await clock.advance(5_000)
  await $.prompt.submit(PROMPT)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  w.set({
    threads: threadsJson([robinVote(10, '2026-11-30T10:01:00Z'), robinComment('2026-11-30T10:02:00Z')]),
    pr: prJson({ reviewers: [{ ...ROBIN, vote: 10, isRequired: true }] }),
  })
  await clock.advance(65_000)
  const r = await $.tool.call({ tool: 'Bash', command: 'npm test' })
  expect(r.context?.join(' ')).toContain('New on PR #7: Robin Lee approved; Robin Lee commented. https://dev.azure.com/contoso/Fabrikam%20Web/_git/web-app/pullrequest/7')
  expect(r.context?.join(' ')).not.toContain('Dana Rivera')
  expect(w.statuses.at(-1)).toContain('PR #7 checks 0/1 1m · approved')
})

test('a PR that leaves the active list is read once by id: merged', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on)
  w.set({ pr: prJson(), policies: [ciBuild('approved')] })
  await $.session.start(START)
  await clock.advance(5_000)
  await $.prompt.submit(PROMPT)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  w.set({ pr: null, shown: prJson({ status: 'completed', closedDate: iso(T0 + 60_000) }) })
  await clock.advance(4 * 60_000)
  expect(w.argvs.some(a => head(a) === 'az repos pr show')).toBe(true)
  const r = await $.tool.call({ tool: 'Bash', command: 'npm test' })
  expect(r.context?.join(' ')).toContain('PR #7 was merged.')
  expect(w.statuses.at(-1)).toBe('feat/x +2 -1 · 2 dirty · PR #7 merged')
})

test('provider azure, no PR: pipeline runs on HEAD are watched, and the model’s plain az polls are answered in place', solo('radar', { provider: 'azure' }), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on)
  w.set({ runs: [build(311, 'inProgress', null), build(309, 'completed', 'failed', OLD)] })
  await $.session.start(START)
  await clock.advance(5_000)
  expect(w.argvs.some(a => a[0] === 'gh')).toBe(false)
  expect(w.statuses.at(-1)).toBe('feat/x +2 -1 · 2 dirty · CI running 0m')

  const runs = await $.tool.call({ tool: 'Bash', command: 'az pipelines runs list --branch feat/x' })
  expect((runs.result as { stdout: string }).stdout).toBe(j([build(311, 'inProgress', null), build(309, 'completed', 'failed', OLD)]))
  expect(runs.context?.[0]).toContain('not az: the command did not run')
  expect(runs.context?.[0]).toContain('end your turn rather than poll again')
  const one = await $.tool.call({ tool: 'Bash', command: 'az pipelines runs show --id 311 -o json' })
  expect(JSON.parse((one.result as { stdout: string }).stdout)).toMatchObject({ id: 311, status: 'inProgress' })
  await $.tool.call({ tool: 'Bash', command: 'az pipelines runs list --branch feat/x | ConvertFrom-Json' })
  await $.tool.call({ tool: 'Bash', command: 'az pipelines runs list --branch feat/x --org https://dev.azure.com/acme' })
  await $.tool.call({ tool: 'Bash', command: 'gh pr checks' })
  expect(w.engineCalls).toEqual([
    'az pipelines runs list --branch feat/x | ConvertFrom-Json',
    'az pipelines runs list --branch feat/x --org https://dev.azure.com/acme',
    'gh pr checks',
  ])

  await $.prompt.submit(PROMPT)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  w.set({ runs: [build(311, 'completed', 'failed'), build(309, 'completed', 'failed', OLD)] })
  await clock.advance(65_000)
  const r = await $.tool.call({ tool: 'Bash', command: 'npm test' })
  expect(r.context?.join(' ')).toContain(`CI on feat/x (c81aad2) finished: CI failed. ${RESULTS}311.`)
})

test('with a PR, the policy list and the PR are answered in place; another org runs', solo('radar', { provider: 'azure' }), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on)
  w.set({ pr: prJson(), policies: [ciBuild('running')] })
  await $.session.start(START)
  await clock.advance(5_000)
  const pol = await $.tool.call({ tool: 'PowerShell', command: 'az repos pr policy list --id 7 --org https://dev.azure.com/contoso' })
  expect((pol.result as { stdout: string }).stdout).toBe(j([ciBuild('running')]))
  expect(pol.context?.[0]).toContain("radar read PR #7's policies 5s ago. Checks are still running: radar reads them every 60s")
  const show = await $.tool.call({ tool: 'Bash', command: 'az repos pr show --id 7' })
  expect(JSON.parse((show.result as { stdout: string }).stdout)).toMatchObject({ pullRequestId: 7, title: 'Parser rewrite' })
  await $.tool.call({ tool: 'Bash', command: 'az repos pr policy list --id 8' })
  await $.tool.call({ tool: 'Bash', command: 'az repos pr policy list --id 7 --org https://dev.azure.com/acme' })
  expect(w.engineCalls).toEqual(['az repos pr policy list --id 8', 'az repos pr policy list --id 7 --org https://dev.azure.com/acme'])
})

test('az missing: az.cmd is tried, then git only, and /radar says why', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on, { az: 'missing' })
  await $.session.start(START)
  await clock.advance(3 * 60_000)
  expect(w.argvs.filter(a => a[0] === 'az' || a[0] === 'az.cmd').map(a => a[0])).toEqual(['az', 'az.cmd'])
  expect(w.statuses.at(-1)).toBe('feat/x +2 -1 · 2 dirty')
  expect((await $.command.run(radarCmd)).text).toContain('az off (az not found): git only')
})

test('the extension missing: git only, said as such', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  azWorld(on, { az: 'no-ext' })
  await $.session.start(START)
  await clock.advance(5_000)
  expect((await $.command.run(radarCmd)).text).toContain('az off (azure-devops extension missing): git only')
})

test('signed out: git only, with the org named', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on, { az: 'signed-out' })
  await $.session.start(START)
  await clock.advance(3 * 60_000)
  expect(w.argvs.filter(a => a[0] === 'az').map(a => a[1])).toEqual(['extension', 'devops'])
  expect((await $.command.run(radarCmd)).text).toContain('az off (az not signed in to contoso): git only')
})

test('Azure DevOps unreachable at the first check is tried again later, then watched', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on, { az: 'offline' })
  w.set({ pr: prJson(), policies: [ciBuild('running')] })
  await $.session.start(START)
  await clock.advance(5_000)
  expect((await $.command.run(radarCmd)).text).toContain('az not reached yet (az devops failed: HTTPSConnectionPool')
  w.setAz('ok')
  await clock.advance(10 * 60_000)
  expect(w.statuses.at(-1)).toContain('PR #7 checks 0/1')
  expect((await $.command.run(radarCmd)).text).toContain('az on as Dana Rivera')
})

test('RADAR_AZ replaces az (a stand-in such as fake-az.mjs), with no az.cmd retry', solo('radar', { provider: 'azure' }), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on, { env: { RADAR_AZ: 'node C:/tools/fake-az.mjs' } })
  await $.session.start(START)
  await clock.advance(5_000)
  expect(w.argvs.find(a => a[0] === 'node')?.slice(0, 4)).toEqual(['node', 'C:/tools/fake-az.mjs', 'extension', 'show'])
  expect(w.argvs.some(a => a[0] === 'az' || a[0] === 'az.cmd')).toBe(false)
})

test('auto on a GitHub remote without gh stays GitHub: no az call, the same off-reason', solo('radar'), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on, { remote: 'https://github.com/contoso/web-app.git' })
  await $.session.start(START)
  await clock.advance(3 * 60_000)
  expect(w.argvs.some(a => a[0] === 'az')).toBe(false)
  expect((await $.command.run(radarCmd)).text).toContain('gh off (gh not found): git only')
})

test('provider azure on a remote elsewhere, and provider off', solo('radar', { provider: 'azure' }), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  azWorld(on, { remote: 'https://github.com/contoso/web-app.git' })
  await $.session.start(START)
  await clock.advance(5_000)
  expect((await $.command.run(radarCmd)).text).toContain('az off (the remote is not Azure DevOps): git only')
})

test('provider off watches git alone', solo('radar', { provider: 'off' }), async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = azWorld(on)
  await $.session.start(START)
  await clock.advance(3 * 60_000)
  expect(w.argvs.every(a => a[0] === 'git')).toBe(true)
  expect((await $.command.run(radarCmd)).text).toContain('PR and CI watch off (provider off): git only')
})

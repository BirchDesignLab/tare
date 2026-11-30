// radar's hosted side behind one small interface: which service holds the branch's PR and CI, the command lines that
// read it, and the words radar uses for it. Pure; index.ts runs the commands and keeps the state.
//
// GitHub is gh's, as radar always read it (watch.ts): one `gh pr view` carries the PR, its checks and its reviews,
// so its checks and notes builders return null. Azure DevOps is az's (azure.ts): the PR, its policies and its
// threads are three reads.

import { AZ_EXT_ARGV, azPolicyArgv, azPrListArgv, azRunsArgv, azSignInArgv, azThreadsArgv, detectAzure } from './azure'
import type { AzRepo } from './azure'
import { PR_ARGV, USER_ARGV, runsArgv } from './watch'

export type ProviderId = 'github' | 'azure'

/** The `provider` option: auto (GitHub, or Azure DevOps when the remote is there), one of them, or no hosted watch. */
export type ProviderChoice = 'auto' | ProviderId | 'off'

/** Where a remote points: Azure DevOps with its coordinates, or (anything else) left to gh to judge. */
export type Detected = { provider: 'azure'; repo: AzRepo } | { provider: 'github' }

export const detect = (remoteUrl: string): Detected => {
  const repo = detectAzure(remoteUrl)
  return repo === null ? { provider: 'github' } : { provider: 'azure', repo }
}

/** What identifies the PR across reads, for the builders that need more than its number. */
export type PrIds = { number: number; projectId: string; repositoryId: string }

export interface HostedProvider<C> {
  readonly id: ProviderId
  /** The command radar runs, for its words: `gh`, `az`. */
  readonly tool: 'gh' | 'az'
  readonly label: 'GitHub' | 'Azure DevOps'
  /** The fewest seconds between hosted reads, and the default the option starts from. */
  readonly minSeconds: number
  /** A hosted read younger than this answers the model's own poll as it stands. */
  readonly freshMs: number
  /** Per-call timeout: az starts slowly (often 1-3 s a call, more cold). */
  readonly timeoutMs: number
  /** "PR #41's checks, reviews and comments": what radar watches once there is a PR. */
  readonly prWhat: (n: number) => string
  /** What it watches before there is one. */
  readonly runsWhat: string
  /** The polls the one-time note asks the model not to run. */
  readonly polls: string
  /** Is the tool there / signed in (the first of the provider's availability checks). */
  whoArgv(c: C): string[]
  prArgv(c: C, branch: string): string[]
  /** null: the PR read already carries the checks. */
  checksArgv(c: C, pr: PrIds): string[] | null
  runsArgv(c: C, branch: string, oid: string): string[]
  /** null: the PR read already carries the reviews and comments. */
  notesArgv(c: C, pr: PrIds): string[] | null
}

/** GitHub's coordinates are gh's business (it reads the remotes itself). */
export type GithubCoords = null

export const GITHUB: HostedProvider<GithubCoords> = {
  id: 'github',
  tool: 'gh',
  label: 'GitHub',
  minSeconds: 20,
  freshMs: 60_000,
  timeoutMs: 30_000,
  prWhat: n => `PR #${n}'s checks, reviews and comments`,
  runsWhat: `this branch's CI runs (and its PR, once there is one)`,
  polls: '`gh pr checks` or `gh run watch`',
  whoArgv: () => [...USER_ARGV],
  prArgv: () => [...PR_ARGV],
  checksArgv: () => null,
  runsArgv: (_c, branch, oid) => runsArgv(branch, oid),
  notesArgv: () => null,
}

/** Azure DevOps: the checks and the notes are reads of their own, never null. */
export type AzureProvider = Omit<HostedProvider<AzRepo>, 'checksArgv' | 'notesArgv'> & {
  checksArgv(c: AzRepo, pr: PrIds): string[]
  notesArgv(c: AzRepo, pr: PrIds): string[]
}

export const AZURE: AzureProvider = {
  id: 'azure',
  tool: 'az',
  label: 'Azure DevOps',
  minSeconds: 60,
  freshMs: 90_000,
  timeoutMs: 60_000,
  prWhat: n => `PR #${n}'s policies, votes and comments`,
  runsWhat: `this branch's pipeline runs (and its PR, once there is one)`,
  polls: '`az pipelines runs list` or `az repos pr policy list`',
  whoArgv: () => [...AZ_EXT_ARGV],
  prArgv: (c, branch) => azPrListArgv(c, branch),
  checksArgv: (c, pr) => azPolicyArgv(c, pr.number),
  runsArgv: (c, branch) => azRunsArgv(c, branch),
  notesArgv: (c, pr) => azThreadsArgv(c, pr.number, pr.projectId, pr.repositoryId),
}

/** The sign-in check after the extension check (Azure only; GitHub's `gh api user` is both). */
export const azureSignInArgv = azSignInArgv

export const providerOf = (id: ProviderId): HostedProvider<GithubCoords> | HostedProvider<AzRepo> => (id === 'azure' ? AZURE : GITHUB)

/** The seconds between hosted reads while something runs: the option, held at the provider's floor. */
export const hostedSeconds = (id: ProviderId, option: number): number => Math.max(providerOf(id).minSeconds, option)

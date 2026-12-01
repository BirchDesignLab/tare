// radar's $.state values: what the model has been told this session, kept across a reload, and the session's stake.

export type Told = {
  /** The one-time note (radar watches CI: end the turn instead of sleeping) went out. */
  noted: boolean
  /** The PR and CI facts as the model last heard them (watch.ts `remoteKey`). */
  remoteKey: string
}

/**
 * What this session has a stake in: the branch it pushed (or `/radar watch` named), the PRs it opened, the commits it
 * made. Only news on these starts a turn of its own, and only before `until` (clock ms). Empty: no stake.
 */
export type Stake = {
  /** The branch, `''` for none. */
  branch: string
  /** PR numbers this session created, marked ready or reopened. */
  prs: number[]
  /** Commit shas this session made. */
  oids: string[]
  /** When the stake lapses (clock ms); 0 or past: no stake. */
  until: number
  /** What gave it, for `/radar`: `pushed feat/x`, `opened PR #41`, `/radar watch`. */
  why: string
}

/** The keys this feature adds to tare's $.state. */
export interface State {
  told: Told
  stake: Stake
  /** Files (repo-relative, lower case) whose overlap with another worktree this session was already told of. */
  radarOverlapTold: string[]
}

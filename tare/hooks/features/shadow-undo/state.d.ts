// shadow-undo's $.state values: this session's snapshots, the repository, and the diff on show while /snapback asks.

export type Snap = {
  /** Its number in this session, from 1. */
  n: number
  /** The hidden ref holding it: refs/gbt/snap/<session>/<n>. */
  ref: string
  commit: string
  tree: string
  /** When it was taken, $.clock.now() milliseconds. */
  at: number
  /** The tool whose call followed: Bash, PowerShell, Agent, or snapback for the tree before a snap back. */
  tool: string
  /** That call's command, or the agent's type and description, on one line. */
  line: string
  /** Later write-capable calls that found the same tree, so took no snapshot of their own. */
  more: number
  /** Paths git status reported changed against HEAD. */
  files: number
  /** How long the snapshot took. */
  ms: number
  /**
   * What the snapshot left out, each by path (a snap back to it leaves them alone): untracked files over the size
   * cap (maxFileMB) and how many; nested git repositories (`dir/`); submodules with changes inside, held only as
   * their commit. Absent when nothing was (and on snapshots taken before 0.2.1).
   */
  skipped?: { count: number; paths: string[]; nested?: string[]; submodules?: string[] }
}

export type Preview = {
  n: number
  line: string
  summary: string
  /** git diff --stat from the work tree now to the snapshot, one line each. */
  stat: string[]
}

/** Sample data a /snapback demo draws instead of the real snapshots; null when no demo is on. */
export type ShadowUndoDemo = {
  snaps: Snap[]
  preview: Preview | null
}

export type Info = {
  /** The repository's root, or null when the session's folder is not in one. */
  root: string | null
  /** The last snapshot failure, shown in the pane. */
  lastError: string | null
}

/** The keys this feature adds to tare's $.state. */
export interface State {
  snaps: Snap[]
  preview: Preview | null
  info: Info
  shadowUndoDemo: ShadowUndoDemo | null
}

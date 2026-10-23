/** A handoff written and saved: what the review pane shows. */
export type Draft = {
  /** Absolute path of the saved file. */
  path: string
  /** The path relative to the session's root, as the resume prompt names it. */
  rel: string
  text: string
  /** The fenced block under "Resume prompt"; null when the reply had none. */
  resume: string | null
  /** fork: one request over the cached transcript; transcript: a completion over the condensed transcript. */
  via: 'fork' | 'transcript'
  model: string
  input: number
  read: number
  written: number
  output: number
  cost: number
  ms: number
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    handoff: {
      draft: Draft | null
      /** What is being written now, for the pane; null when idle. */
      busy: string | null
      /** A sample handoff the demo pane shows in place of the real one; never written to disk. */
      demo: Draft | null
    }
  }
}

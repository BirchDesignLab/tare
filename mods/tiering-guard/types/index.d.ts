// tiering-guard's $.state contract: this session's subagent model mix, which the status entry shows.

export type Mix = {
  /** Spawns by model family (haiku, sonnet, opus, fable, or the id as resolved). */
  models: Record<string, number>
  /** Dispatches with no model that got their type's default. */
  defaulted: number
  /** Dispatches refused (no model under refuse, Fable, effort). */
  refused: number
}

declare module 'claude-code' {
  interface PluginState {
    'tiering-guard': {
      mix: Mix
    }
  }
}

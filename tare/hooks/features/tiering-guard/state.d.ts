// tiering-guard's $.state values: this session's subagent model mix, which the status segment shows.

export type Mix = {
  /** Spawns by model family (haiku, sonnet, opus, fable, or the id as resolved). */
  models: Record<string, number>
  /** Dispatches with no model that got their type's default. */
  defaulted: number
  /** Dispatches with no model the router classified and routed (absent in a mix stored before the router). */
  routed?: number
  /** Dispatches refused (no model under refuse, Fable, effort). */
  refused: number
}

/** The keys this feature adds to tare's $.state. */
export interface State {
  mix: Mix
}

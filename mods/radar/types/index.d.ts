// radar's $.state contract: what the model has been told this session, kept across a reload.

export type Told = {
  /** The one-time note (radar watches CI: end the turn instead of sleeping) went out. */
  noted: boolean
  /** The PR and CI facts as the model last heard them (watch.ts `remoteKey`). */
  remoteKey: string
}

declare module 'claude-code' {
  interface PluginState {
    radar: {
      told: Told
    }
  }
}

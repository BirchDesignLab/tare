// The probe's $.state values: how often /probe ran this session.

/** The keys this feature adds to tare's $.state, inlined into PluginState['tare'] by scripts/build/manifest.mjs. */
export interface State {
  /** /probe runs this session. */
  probeCount: number
}

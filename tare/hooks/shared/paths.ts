// Where Claude Code keeps its files, as every mod worked it out (lean-gate, usage-meter, handoff, coach, suite).

import type { EngineInterface } from 'claude-code'

import { slash } from './slash'

type Env = Pick<EngineInterface, 'env'>

/** Claude Code's config folder: `CLAUDE_CONFIG_DIR` when set and not empty, else `.claude` in the home folder. */
export async function configDir($: Env): Promise<string> {
  const own = await $.env.get('CLAUDE_CONFIG_DIR')
  if (own !== undefined && own !== '') return slash(own)
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'
  return `${slash(home)}/.claude`
}

/**
 * A feature's data folder under the config folder. Features keep the folder their mod used (`usage-meter`,
 * `handoff`, `coach`), so ledgers and reports written before tare are found where they are.
 */
export async function dataDir($: Env, folder: string): Promise<string> {
  return `${await configDir($)}/${folder}`
}

/** Where the engine keeps each plugin's `$.store` (`<plugin>_<marketplace>-<hash>.json`): read by the migration. */
export async function storeDir($: Env): Promise<string> {
  return `${await configDir($)}/plugins/store`
}

// Where Claude Code keeps its files, for every feature that reads or writes there.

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
 * A feature's data folder under the config folder. A feature keeps the folder name it always used (`usage-meter`,
 * `handoff`, and papercut's `coach`), so existing ledgers and reports are found where they are.
 */
export async function dataDir($: Env, folder: string): Promise<string> {
  return `${await configDir($)}/${folder}`
}

/** Where the engine keeps each plugin's `$.store` (`<plugin>_<marketplace>-<hash>.json`): read by the migration. */
export async function storeDir($: Env): Promise<string> {
  return `${await configDir($)}/plugins/store`
}

// /tare doctor: a plain-text self-check. Each line is a finding: ok, warn (works, but something is off) or fail.
// The probes take `$`; the verdicts and the text are pure, tested without the engine.

import type { EngineInterface, PluginOptions } from 'claude-code'

import { AZ_EXT_ARGV, azSignInArgv, detectAzure } from './features/radar/azure'
import type { AzRepo } from './features/radar/azure'
import type { CatalogEntry, Level } from './levels'
import { configDir, dataDir } from './shared/paths'
import { PRICES_AS_OF } from './shared/prices'
import { readPeers } from './shared/peers'
import type { Peer } from './shared/peers'
import { slash } from './shared/slash'
import { compareVersions, versionNotes } from './shared/version'

/**
 * The oldest engine tare is known to load on. Since tare 1.4.0 fanout hooks `agent.report`, an event 2.1.308 does not
 * have, and an engine refuses a whole module that hooks an event it does not know. 2.1.331 is the stable release and
 * tare 1.4.0 was seen loaded on it; CI's floor job runs the checks there. The version that added the event was not
 * looked for. (1.4.0 said 2.1.332, the CI pin, which is ahead of stable: doctor failed every stable install.)
 */
export const MIN_ENGINE = '2.1.331'

/**
 * The marketplace the plugins tare replaced came from. Users may still have them installed, so the doctor looks for
 * `<name>@generic-build-tools` on disk: one still enabled runs its hooks beside tare's.
 */
export const OLD_MARKETPLACE = 'generic-build-tools'

export type Finding = { level: 'ok' | 'warn' | 'fail'; what: string; text: string }

export { compareVersions }

export const engineFinding = (version: string | undefined): Finding =>
  version === undefined
    ? { level: 'warn', what: 'engine', text: `version unknown; tare needs ${MIN_ENGINE} or later` }
    : compareVersions(version, MIN_ENGINE) < 0
      ? { level: 'fail', what: 'engine', text: `${version} is older than ${MIN_ENGINE}, the oldest tare loads on: update Claude Code` }
      : { level: 'ok', what: 'engine', text: `${version} (tare needs ${MIN_ENGINE} or later)` }

export const levelFinding = (level: Level, on: readonly string[], failed: ReadonlyMap<string, string>): Finding =>
  failed.size > 0
    ? { level: 'fail', what: 'features', text: `level ${level}; did not register: ${[...failed.keys()].join(', ')} (see the debug log)` }
    : { level: 'ok', what: 'features', text: `level ${level}; on: ${on.length === 0 ? 'none' : on.join(', ')}` }

export type Ran = { exitCode: number; stdout: string; stderr: string } | null

export const ghFinding = (version: Ran, auth: Ran, isRadarOn: boolean, isAzureRemote = false): Finding => {
  if (isAzureRemote && (version === null || version.exitCode !== 0 || auth === null || auth.exitCode !== 0)) {
    return { level: 'ok', what: 'gh', text: 'not used here: the remote is Azure DevOps (see az)' }
  }
  const level = isRadarOn ? 'warn' : 'ok'
  if (version === null || version.exitCode !== 0) return { level, what: 'gh', text: `not found${isRadarOn ? ': radar watches git alone, no PR or CI' : ' (radar needs it for the PR and CI)'}` }
  if (auth === null || auth.exitCode !== 0) return { level, what: 'gh', text: `found but not signed in (gh auth login)${isRadarOn ? ': radar shows no PR or CI' : ''}` }
  return { level: 'ok', what: 'gh', text: `found and signed in${isRadarOn ? '' : ' (used by radar, off now)'}` }
}

/**
 * az, shown only when the repo's remote is Azure DevOps: radar reads the PR, its policies and pipeline runs through az
 * and its azure-devops extension (az login, az devops login, or AZURE_DEVOPS_EXT_PAT in the environment).
 * `ext` is `az extension show --name azure-devops`, `signIn` is `az devops project show` on the remote's project.
 */
export const azFinding = (repo: AzRepo, ext: Ran, signIn: Ran, isRadarOn: boolean): Finding => {
  const level = isRadarOn ? 'warn' : 'ok'
  const where = `${repo.org}/${repo.project}`
  const tail = isRadarOn ? ': radar watches git alone, no PR or CI' : ' (radar needs it for the PR and CI)'
  if (ext === null) return { level, what: 'az', text: `not found; the remote is Azure DevOps (${where})${tail}` }
  if (ext.exitCode !== 0) return { level, what: 'az', text: `found, but the azure-devops extension is missing (az extension add --name azure-devops)${tail}` }
  const version = ext.stdout.trim().split(/\r?\n/)[0] ?? ''
  if (signIn === null || signIn.exitCode !== 0) {
    return {
      level,
      what: 'az',
      text: `found, extension ${version || 'present'}, but cannot read ${where} (az login, az devops login, or set AZURE_DEVOPS_EXT_PAT)${isRadarOn ? ': radar shows no PR or CI' : ''}`,
    }
  }
  return { level: 'ok', what: 'az', text: `found, extension ${version || 'present'}, signed in to ${where}${isRadarOn ? '' : ' (used by radar, off now)'}` }
}

/**
 * Open sessions on older plugin code, one warn each (none when all run this version, or no other session is open). This
 * session is `version`; a peer's record with no version is named as possibly old, not as an error.
 */
export const sessionVersionFindings = (version: string, peers: readonly Peer[], now: number): Finding[] =>
  versionNotes(version, peers, now).map(text => ({ level: 'warn' as const, what: 'session version', text }))

export const gitFinding = (version: Ran): Finding =>
  version === null || version.exitCode !== 0
    ? { level: 'warn', what: 'git', text: 'not found: radar, shadow-undo and the usage report need it' }
    : { level: 'ok', what: 'git', text: version.stdout.trim() || 'found' }

export type TtlSource = { option: string | undefined; env: string | undefined; setting: unknown; learned: unknown }

const ttlWord = (v: unknown): string | undefined => (v === '5m' || v === '1h' ? v : undefined)

export const ttlFinding = (s: TtlSource): Finding => {
  const option = ttlWord(s.option)
  if (option !== undefined) return { level: 'ok', what: 'cache TTL', text: `${option}, from the cacheTtl option` }
  const env = ttlWord(s.env)
  if (env !== undefined) return { level: 'ok', what: 'cache TTL', text: `${env}, from CLAUDE_CODE_PROMPT_CACHE_TTL` }
  const setting = ttlWord(s.setting)
  if (setting !== undefined) return { level: 'ok', what: 'cache TTL', text: `${setting}, from the promptCacheTtl setting` }
  const learned = ttlWord((s.learned as { ttl?: unknown } | undefined)?.ttl)
  if (learned !== undefined) return { level: 'ok', what: 'cache TTL', text: `${learned}, learned by the usage meter from an idle gap` }
  return { level: 'warn', what: 'cache TTL', text: 'not known yet: the meter learns it from the first idle gap over 5 minutes (or set cacheTtl in /config)' }
}

export const ledgerFinding = (dir: string, error: string | undefined): Finding =>
  error === undefined
    ? { level: 'ok', what: 'ledger', text: `${dir} is writable` }
    : { level: 'fail', what: 'ledger', text: `${dir} is not writable: ${error}` }

/**
 * The old marketplace's plugins still installed, from installed_plugins.json's keys and the enabledPlugins setting:
 * an enabled one runs its hooks beside tare's (twice the guards, twice the status), an installed but disabled one only
 * takes space.
 */
export const oldPluginsFinding = (installed: readonly string[], enabled: Readonly<Record<string, unknown>> | undefined): Finding => {
  // Those plugins were also published for a while under tare's own marketplace id, so `usage-meter@tare` is old too.
  const old = installed.filter(key => key.endsWith(`@${OLD_MARKETPLACE}`) || (key.endsWith('@tare') && key !== 'tare@tare')).sort()
  if (old.length === 0) return { level: 'ok', what: 'old plugins', text: `none of ${OLD_MARKETPLACE} installed` }
  if (enabled === undefined) return { level: 'warn', what: 'old plugins', text: `installed: ${old.join(', ')}; enabled ones run their hooks beside tare's. Disable them in /plugin.` }
  const live = old.filter(key => enabled[key] === true)
  if (live.length === 0) return { level: 'ok', what: 'old plugins', text: `installed but disabled: ${old.join(', ')}` }
  return {
    level: 'warn',
    what: 'old plugins',
    text: `enabled beside tare, so their hooks run twice: ${live.join(', ')}. Disable them in /plugin (tare carried their settings over).`,
  }
}

export const pricesFinding = (asOf: string): Finding => ({ level: 'ok', what: 'prices', text: `list prices as of ${asOf} (scripts/pricing/prices.json)` })

/**
 * A pointer, not a probe. Where Claude Code's built-in guard (cc-plugin-sec-default) loads, on a Team or Enterprise
 * /login or a machine with managed settings or managed-mcp.json, a user-installed mod's hooks on some events never run
 * (code.claude.com/docs/en/plugins/mods/admin, "Know which hooks of a user's mod don't run"). The engine gives a mod no
 * reliable way to tell: no API names the guard or the seat, and $.session.identity() is refused to a user-tier caller
 * by privacy as well as by the guard. /plugin shows the engine's own note, so the doctor says where to read what stops.
 */
export const seatFinding = (): Finding => ({
  level: 'ok',
  what: 'work seat',
  text: 'on a Team or Enterprise login, or with managed settings, some of tare\'s hooks do not run, and tare cannot tell from here (/plugin notes it): see "On a Team or Enterprise seat" in tare\'s README',
})

const MARK = { ok: 'ok  ', warn: 'warn', fail: 'FAIL' } as const

export const doctorText = (version: string, findings: readonly Finding[]): string => {
  const bad = findings.filter(f => f.level !== 'ok').length
  return [
    `tare ${version} doctor: ${bad === 0 ? 'all good' : `${bad} to look at`}.`,
    ...findings.map(f => `  ${MARK[f.level]} ${f.what}: ${f.text}`),
  ].join('\n')
}

type Probe = Pick<EngineInterface, 'session' | 'process' | 'env' | 'settings' | 'store' | 'fs' | 'clock'>

async function run($: Probe, argv: string[], timeoutMs = 10_000): Promise<Ran> {
  try {
    const r = await $.process.run(argv, { timeoutMs })
    return { exitCode: r.exitCode ?? 1, stdout: r.stdout, stderr: r.stderr }
  } catch {
    return null
  }
}

/** az as radar starts it: RADAR_AZ, else `az`, else `az.cmd` (Windows). az starts slowly: 60 seconds a call. */
async function azProbe($: Probe, repo: AzRepo, isRadarOn: boolean): Promise<Finding> {
  const override = ((await $.env.get('RADAR_AZ').catch(() => undefined)) ?? '').trim()
  const tries = override === '' ? [['az'], ['az.cmd']] : [override.split(/\s+/)]
  for (const cmd of tries) {
    const ext = await run($, [...cmd, ...AZ_EXT_ARGV.slice(1)], 60_000)
    if (ext === null) continue
    const signIn = ext.exitCode === 0 ? await run($, [...cmd, ...azSignInArgv(repo).slice(1)], 60_000) : null
    return azFinding(repo, ext, signIn, isRadarOn)
  }
  return azFinding(repo, null, null, isRadarOn)
}

export type DoctorInput = {
  version: string
  level: Level
  options: PluginOptions
  catalog: readonly CatalogEntry[]
  isOn: (name: string) => boolean
  failed: ReadonlyMap<string, string>
}

/** Runs every probe and answers the text. Each probe is caught on its own: a doctor never fails. */
export async function runDoctor($: Probe, input: DoctorInput): Promise<string> {
  const on = input.catalog.filter(f => f.level !== 'manual' && input.isOn(f.name)).map(f => f.name)
  const findings: Finding[] = []
  const engine = await $.session.version().catch(() => undefined)
  findings.push(engineFinding(engine?.version))
  findings.push(levelFinding(input.level, on, input.failed))
  const origin = await run($, ['git', 'remote', 'get-url', 'origin'])
  const azure = origin !== null && origin.exitCode === 0 ? detectAzure(origin.stdout) : null
  findings.push(ghFinding(await run($, ['gh', '--version']), await run($, ['gh', 'auth', 'status']), input.isOn('radar'), azure !== null))
  if (azure !== null) findings.push(await azProbe($, azure, input.isOn('radar')))
  findings.push(gitFinding(await run($, ['git', '--version'])))
  findings.push(
    ttlFinding({
      option: typeof input.options.cacheTtl === 'string' ? input.options.cacheTtl : undefined,
      env: await $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL').catch(() => undefined),
      setting: await $.settings.read({ key: 'promptCacheTtl' }).catch(() => undefined),
      learned: await $.store.get('learnedTtl').catch(() => undefined),
    }),
  )
  const ownDir = typeof input.options.usageMeterLedgerDir === 'string' ? input.options.usageMeterLedgerDir.trim() : ''
  const ledgerDir = ownDir === '' ? await dataDir($, 'usage-meter') : slash(ownDir)
  let writeError: string | undefined
  try {
    await $.fs.write(`${ledgerDir}/.tare-doctor`, `${new Date(0).toISOString()}\n`)
  } catch (err) {
    writeError = String(err instanceof Error ? err.message : err)
  }
  findings.push(ledgerFinding(ledgerDir, writeError))
  let installed: string[] = []
  try {
    const json = JSON.parse(String(await $.fs.read(`${await configDir($)}/plugins/installed_plugins.json`))) as { plugins?: Record<string, unknown> }
    installed = Object.keys(json.plugins ?? {})
  } catch {
    // no file or not JSON: nothing installed that we can see
  }
  const enabledRaw = await $.settings.read({ key: 'enabledPlugins' }).catch(() => undefined)
  const enabled = enabledRaw !== null && typeof enabledRaw === 'object' ? (enabledRaw as Record<string, unknown>) : undefined
  findings.push(oldPluginsFinding(installed, enabled))
  // Other open sessions: a presence file that cannot be read says nothing, it is not a finding.
  const peers = await readPeers($, { ended: false, maxAgeMs: 0 }).catch(() => [])
  findings.push(...sessionVersionFindings(input.version, peers, await $.clock.now().catch(() => 0)))
  findings.push(pricesFinding(PRICES_AS_OF))
  findings.push(seatFinding())
  return doctorText(input.version, findings)
}

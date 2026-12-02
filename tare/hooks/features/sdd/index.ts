// sdd: the old sdd-kit plugin's workflows and scripts, shipped as inert files under tare/sdd/ (never a root
// workflows/ folder, which would list them at every level). The workflows run only as copies install.mjs stamps. The
// default is one user-level install for every repo: <config dir>/workflows/, no profile stamped, launched by name,
// the repo profile passed in args.profile by sdd-args at each run. A repo install (profile stamped, launched by
// absolute path, <repo>/.claude/sdd-kit/, git-excluded) is still there and wins where present. This feature adds /sdd:
//   /sdd                           short help: the three workflows and how to launch them
//   /sdd install                   node <tare>/sdd/scripts/install.mjs --user: once, for every repo
//   /sdd install repo [profile]    node <tare>/sdd/scripts/install.mjs --for <repo> [--profile ...]: this repo only
//   /sdd status                    the user install and this repo's, with profile and version stamps
// At session start a user install another Tare version stamped is stamped again (zero tokens), so a plugin update
// never leaves it stale. Claude Code lists named workflows when a session starts, so the new copy is seen from the
// next session on.

import type { EngineInterface } from 'claude-code'

import type { Feature } from '../../shared/feature'
import { guard } from '../../shared/guard'
import { slash } from '../../shared/slash'

/** The workflows install.mjs stamps, in the order the help lists them. */
export const WORKFLOWS: readonly { name: string; does: string }[] = [
  { name: 'sdd-task', does: 'one plan task: TDD implement, one review, rulings, fixes, gate' },
  { name: 'sdd-wave', does: 'several plan tasks in order, each a nested sdd-task, rulings carried forward' },
  { name: 'branch-review', does: 'a finished branch: one review, one ruled fix pass, one re-review' },
]

/** Where install.mjs puts a repo's kit by default, and where `--repo` puts a committed one. */
export const KIT_DIRS: readonly string[] = ['.claude/sdd-kit', '.claude/workflows']

/** The manifest install.mjs writes beside a repo install's stamped workflows. */
export type KitManifest = { version?: unknown; profile?: unknown; scriptPaths?: unknown }

/** The manifest of the user install, `<sdd home>/kit.json`. */
export type UserKit = { version?: unknown; scope?: unknown; dir?: unknown; names?: unknown }

/** A bare profile word names one of the starters shipped in tare/sdd/profiles/ (`ts-pnpm`, `dotnet`). */
const isStarterName = (arg: string): boolean => /^[A-Za-z0-9_-]+$/.test(arg)

/** The argv that installs the kit for `repo` from the plugin at `root`, with an optional profile argument. */
export const installArgv = (root: string, repo: string, profile: string): string[] => {
  const kit = `${slash(root)}/sdd`
  const argv = ['node', `${kit}/scripts/install.mjs`, '--for', repo]
  if (profile !== '') argv.push('--profile', isStarterName(profile) ? `${kit}/profiles/${profile}.json` : profile)
  return argv
}

/** The argv of the user install: no repo, no profile. */
export const userInstallArgv = (root: string): string[] => ['node', `${slash(root)}/sdd/scripts/install.mjs`, '--user']

export const helpText = (root: string): string => {
  const kit = `${slash(root)}/sdd`
  return [
    'sdd: subagent-driven development workflows (tare fleet level).',
    '',
    ...WORKFLOWS.map(w => `  ${w.name.padEnd(14)}${w.does}`),
    '',
    'They run as copies install.mjs stamps, never from the plugin itself:',
    '  /sdd install                 once, for every repo. Each run reads the repo\'s profile,',
    '                               ~/.claude/sdd/profiles/<repo folder>.json (starters: ts-pnpm, dotnet).',
    '                               New sessions list the workflows; a session open before the install does not.',
    '  /sdd install repo [profile]  this repo only, profile stamped in (a starter name, a path or inline JSON).',
    '  /sdd status                  what is installed, which version, and how to launch it.',
    '',
    'Launch by name after /sdd install, by the absolute path a repo install prints:',
    '  Workflow({ name: "sdd-task", args })   (sdd-wave, branch-review alike)',
    `  args: node ${kit}/scripts/sdd-args.mjs build --plan <plan> --task 3 --repo .`,
    `  branch-review's args.profile: node ${kit}/scripts/sdd-args.mjs profile --repo .`,
    `Controller card: ${kit}/CONTROLLER.md`,
  ].join('\n')
}

/** A repo install's lines for /sdd status. */
export const statusText = (repo: string, dir: string, m: KitManifest, tareVersion: string | undefined): string => {
  const version = typeof m.version === 'string' ? m.version : 'unknown'
  const profile = typeof m.profile === 'string' ? m.profile : 'unknown'
  const paths = m.scriptPaths !== null && typeof m.scriptPaths === 'object' ? Object.entries(m.scriptPaths as Record<string, unknown>) : []
  const lines = [`sdd: installed in ${repo} (${dir}), profile ${profile}, version ${version}.`]
  for (const [name, p] of paths) if (typeof p === 'string') lines.push(`  ${name}: Workflow({ scriptPath: "${p}", args })`)
  if (tareVersion !== undefined && version !== tareVersion) lines.push(`Stamped by version ${version}; tare is ${tareVersion}: run /sdd install repo to restamp.`)
  return lines.join('\n')
}

/** The user install's lines for /sdd status. */
export const userStatusText = (k: UserKit, tareVersion: string | undefined): string => {
  const version = typeof k.version === 'string' ? k.version : 'unknown'
  const dir = typeof k.dir === 'string' ? k.dir : 'unknown'
  const names = k.names !== null && typeof k.names === 'object' ? Object.keys(k.names as Record<string, unknown>) : []
  const lines = [`sdd: installed for every repo (${dir}), version ${version}.`]
  for (const name of names) lines.push(`  ${name}: Workflow({ name: "${name}", args })`)
  if (tareVersion !== undefined && version !== tareVersion) lines.push(`Stamped by version ${version}; tare is ${tareVersion}: the next session start restamps it, or run /sdd install.`)
  return lines.join('\n')
}

/** The repo the session is in (git's top level, forward slashes), or undefined outside one. */
async function repoTop($: EngineInterface): Promise<string | undefined> {
  try {
    const r = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { timeoutMs: 10_000 })
    const top = r.stdout.trim()
    return r.exitCode === 0 && top !== '' ? slash(top) : undefined
  } catch {
    return undefined
  }
}

/** The JSON at `path`, or undefined when it is missing or not JSON. */
async function readJson($: EngineInterface, path: string): Promise<unknown> {
  try {
    const text = await $.fs.read(path)
    return typeof text === 'string' ? (JSON.parse(text) as unknown) : undefined
  } catch {
    return undefined
  }
}

/** The sdd home, where install.mjs keeps profiles, runs and kit.json: `.claude/sdd` in the home folder, as Node's os.homedir(). */
async function sddHome($: EngineInterface): Promise<string> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'
  return `${slash(home)}/.claude/sdd`
}

async function tareVersionOf($: EngineInterface): Promise<string | undefined> {
  const plugin = await readJson($, `${slash($.plugin.root)}/.claude-plugin/plugin.json`)
  return plugin !== null && typeof plugin === 'object' && typeof (plugin as { version?: unknown }).version === 'string' ? (plugin as { version: string }).version : undefined
}

async function userKit($: EngineInterface): Promise<UserKit | undefined> {
  const k = await readJson($, `${await sddHome($)}/kit.json`)
  return k !== null && typeof k === 'object' ? (k as UserKit) : undefined
}

/** Runs install.mjs and words its outcome. */
async function runInstall($: EngineInterface, argv: string[], cwd: string | undefined, done: string): Promise<string> {
  try {
    const r = await $.process.run(argv, cwd === undefined ? { timeoutMs: 60_000 } : { cwd, timeoutMs: 60_000 })
    const out = [r.stdout.trim(), r.stderr.trim()].filter(s => s !== '').join('\n')
    return r.exitCode === 0 ? `${done}\n${out}` : `sdd: install failed (exit ${r.exitCode}).\n${out}`
  } catch (err) {
    return `sdd: could not run node ${argv[1] ?? ''}: ${String(err)}`
  }
}

async function install($: EngineInterface, rest: string): Promise<string> {
  const words = rest.split(/\s+/).filter(w => w !== '')
  if (words.length === 0) {
    return runInstall($, userInstallArgv($.plugin.root), undefined, 'sdd: installed for every repo. Start a new session to launch the workflows by name (this one listed its workflows before the install).')
  }
  if (words[0] !== 'repo') {
    return `sdd: /sdd install takes no profile: each run reads the repo's own ~/.claude/sdd/profiles/<repo folder>.json. To stamp ${rest} into this repo only: /sdd install repo ${rest}`
  }
  const repo = await repoTop($)
  if (repo === undefined) return 'sdd: not in a git repo. Open the repo you want the workflows in, then run /sdd install repo.'
  return runInstall($, installArgv($.plugin.root, repo, rest.slice(rest.indexOf('repo') + 4).trim()), repo, `sdd: installed for ${repo}.`)
}

async function status($: EngineInterface): Promise<string> {
  const tareVersion = await tareVersionOf($)
  const user = await userKit($)
  const lines: string[] = []
  const repo = await repoTop($)
  if (repo !== undefined) {
    for (const dir of KIT_DIRS) {
      const m = await readJson($, `${repo}/${dir}/sdd-kit.json`)
      if (m !== null && typeof m === 'object') {
        lines.push(statusText(repo, dir, m as KitManifest, tareVersion))
        break
      }
    }
  }
  if (user !== undefined) lines.push(userStatusText(user, tareVersion))
  if (lines.length > 0) return lines.join('\n')
  return repo === undefined
    ? 'sdd: not in a git repo, and no user install. Run /sdd install (once, for every repo).'
    : `sdd: not installed. Run /sdd install (once, for every repo), or /sdd install repo [profile] for ${repo} only.`
}

/** A user install another version stamped: stamp it again. Background, zero tokens; a failure is only logged. */
async function restamp($: EngineInterface): Promise<void> {
  const user = await userKit($)
  if (user === undefined) return
  const tareVersion = await tareVersionOf($)
  if (tareVersion === undefined || user.version === tareVersion) return
  const r = await $.process.run(userInstallArgv($.plugin.root), { timeoutMs: 60_000 })
  if (r.exitCode !== 0) throw new Error(`install.mjs --user exited ${r.exitCode}: ${r.stderr.trim()}`)
}

/** What `/sdd` answers. Declared at the top of the file so /tare check's Show can call it: a pane button's `$.command.run` skips tare's own hooks. */
export async function answerSdd($: EngineInterface, e: { args: string }) {
  const args = e.args.trim()
  const sub = args.split(/\s+/)[0] ?? ''
  if (sub === 'install') return { text: await install($, args.slice(sub.length).trim()) }
  if (sub === 'status') return { text: await status($) }
  const help = helpText($.plugin.root)
  return { text: sub === '' || sub === 'help' ? help : `sdd: no subcommand "${sub}".\n\n${help}` }
}

export const register: Feature = (on, _options, ctx) => {
  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, ctx, 'start', async () => {
      await $.command.register({ name: 'sdd', description: 'tare sdd: install the sdd workflows for every repo, or show their status', argumentHint: '[install [repo [profile]] | status]' })
    })
    void guard($, ctx, 'restamp', () => restamp($))
    return started
  })

  on('command.run', { command: 'sdd' }, async ($, e) => answerSdd($, e))
}

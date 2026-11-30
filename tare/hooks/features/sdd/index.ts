// sdd: the old sdd-kit plugin's workflows and scripts, shipped as inert files under tare/sdd/ (never a root
// workflows/ folder, which would list them at every level). The workflows run only as copies install.mjs stamps with a
// repo profile into <repo>/.claude/sdd-kit/ (git-excluded); this feature adds /sdd to run that installer and read
// what it left:
//   /sdd                    short help: the three workflows and how to launch them
//   /sdd install [profile]  node <tare>/sdd/scripts/install.mjs --for <repo> [--profile ...] for the current repo
//   /sdd status             whether the repo has an install, its profile and version stamp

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

/** The manifest install.mjs writes beside the stamped workflows. */
export type KitManifest = { version?: unknown; profile?: unknown; scriptPaths?: unknown }

/** A bare profile word names one of the starters shipped in tare/sdd/profiles/ (`ts-pnpm`, `dotnet`). */
const isStarterName = (arg: string): boolean => /^[A-Za-z0-9_-]+$/.test(arg)

/** The argv that installs the kit for `repo` from the plugin at `root`, with an optional profile argument. */
export const installArgv = (root: string, repo: string, profile: string): string[] => {
  const kit = `${slash(root)}/sdd`
  const argv = ['node', `${kit}/scripts/install.mjs`, '--for', repo]
  if (profile !== '') argv.push('--profile', isStarterName(profile) ? `${kit}/profiles/${profile}.json` : profile)
  return argv
}

export const helpText = (root: string): string => {
  const kit = `${slash(root)}/sdd`
  return [
    'sdd: subagent-driven development workflows (tare fleet level).',
    '',
    ...WORKFLOWS.map(w => `  ${w.name.padEnd(14)}${w.does}`),
    '',
    'They run as copies stamped with your repo profile, never from the plugin itself:',
    '  /sdd install [profile]  install for this repo. The profile: the repo\'s own',
    '                          ~/.claude/sdd/profiles/<repo folder>.json when omitted, a starter',
    '                          name (ts-pnpm, dotnet), a path or inline JSON.',
    '  /sdd status             is it installed here, which profile, which version.',
    '',
    'After install, launch with the absolute paths it prints:',
    '  Workflow({ scriptPath: "<repo>/.claude/sdd-kit/sdd-task.js", args })   (sdd-wave.js, branch-review.js alike)',
    `  args: node ${kit}/scripts/sdd-args.mjs build --plan <plan> --task 3 --repo .`,
    `Controller card: ${kit}/CONTROLLER.md`,
  ].join('\n')
}

/** The manifest's lines for /sdd status. */
export const statusText = (repo: string, dir: string, m: KitManifest, tareVersion: string | undefined): string => {
  const version = typeof m.version === 'string' ? m.version : 'unknown'
  const profile = typeof m.profile === 'string' ? m.profile : 'unknown'
  const paths = m.scriptPaths !== null && typeof m.scriptPaths === 'object' ? Object.entries(m.scriptPaths as Record<string, unknown>) : []
  const lines = [`sdd: installed in ${repo} (${dir}), profile ${profile}, version ${version}.`]
  for (const [name, p] of paths) if (typeof p === 'string') lines.push(`  ${name}: Workflow({ scriptPath: "${p}", args })`)
  if (tareVersion !== undefined && version !== tareVersion) lines.push(`Stamped by version ${version}; tare is ${tareVersion}: run /sdd install to restamp.`)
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

async function install($: EngineInterface, profile: string): Promise<string> {
  const repo = await repoTop($)
  if (repo === undefined) return 'sdd: not in a git repo. Open the repo you want the workflows in, then run /sdd install.'
  const argv = installArgv($.plugin.root, repo, profile)
  try {
    const r = await $.process.run(argv, { cwd: repo, timeoutMs: 60_000 })
    const out = [r.stdout.trim(), r.stderr.trim()].filter(s => s !== '').join('\n')
    return r.exitCode === 0
      ? `sdd: installed for ${repo}.\n${out}`
      : `sdd: install failed (exit ${r.exitCode}).\n${out}`
  } catch (err) {
    return `sdd: could not run node ${argv[1] ?? ''}: ${String(err)}`
  }
}

async function status($: EngineInterface): Promise<string> {
  const repo = await repoTop($)
  if (repo === undefined) return 'sdd: not in a git repo, so nothing is installed here.'
  const plugin = await readJson($, `${slash($.plugin.root)}/.claude-plugin/plugin.json`)
  const tareVersion = plugin !== null && typeof plugin === 'object' && typeof (plugin as { version?: unknown }).version === 'string' ? (plugin as { version: string }).version : undefined
  for (const dir of KIT_DIRS) {
    const m = await readJson($, `${repo}/${dir}/sdd-kit.json`)
    if (m !== null && typeof m === 'object') return statusText(repo, dir, m as KitManifest, tareVersion)
  }
  return `sdd: not installed in ${repo}. Run /sdd install [profile].`
}

export const register: Feature = (on, _options, ctx) => {
  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await guard($, ctx, 'start', async () => {
      await $.command.register({ name: 'sdd', description: 'tare sdd: install the sdd workflows in this repo, or show their status', argumentHint: '[install [profile] | status]' })
    })
    return started
  })

  on('command.run', { command: 'sdd' }, async ($, e) => {
    const args = e.args.trim()
    const sub = args.split(/\s+/)[0] ?? ''
    if (sub === 'install') return { text: await install($, args.slice(sub.length).trim()) }
    if (sub === 'status') return { text: await status($) }
    const help = helpText($.plugin.root)
    return { text: sub === '' || sub === 'help' ? help : `sdd: no subcommand "${sub}".\n\n${help}` }
  })
}

// /sdd: help, status in and out of an installed repo, the user-level install (the default) and a repo install through
// node (refused outside a git repo), and the restamp of a user install another version wrote. The process runner, the
// files and the environment are mocked beneath tare.

import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { installArgv, userInstallArgv } from '../../hooks/features/sdd/index'
import { CMD, solo, START, world } from '../solo'

const REPO = 'C:/git/demo'
const HOME = 'C:/Users/dev'
const USER_KIT = `${HOME}/.claude/sdd/kit.json`
const OK = { isStdoutTruncated: false, isStderrTruncated: false }

type Ran = string[][]

/** git answers REPO as the top level (or fails outside a repo); node answers as install.mjs would. */
const runner = (on: On, inRepo: boolean, install = { exitCode: 0, stdout: 'wrote 5 file(s) under C:/git/demo/.claude/sdd-kit', stderr: '' }): Ran => {
  const ran: Ran = []
  on('process.run', (_, e) => {
    ran.push([...e.argv])
    if (e.argv[0] === 'git') {
      return { value: inRepo ? { exitCode: 0, stdout: `${REPO}\n`, stderr: '', ...OK } : { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository', ...OK } }
    }
    return { value: { ...install, ...OK } }
  })
  return ran
}

/** Files by forward-slash path; the plugin's own manifest answers version 0.1.0 wherever the plugin sits. */
const files = (on: On, map: Readonly<Record<string, string>>): void => {
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('fs.read', (_, e) => {
    const p = e.path.replace(/\\/g, '/')
    if (p.endsWith('/.claude-plugin/plugin.json')) return { value: JSON.stringify({ name: 'tare', version: '0.1.0' }) }
    const text = map[p]
    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
}

const manifest = (version: string): string =>
  JSON.stringify({ version, profile: 'demo', scriptPaths: { 'sdd-task': `${REPO}/.claude/sdd-kit/sdd-task.js` } })
const userKit = (version: string): string =>
  JSON.stringify({ version, scope: 'user', dir: `${HOME}/.claude/workflows`, names: { 'sdd-task': `${HOME}/.claude/workflows/sdd-task.js` } })

/** Lets the session-start restamp, which runs in the background, finish. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

test('/sdd registers and bare /sdd lists the three workflows and how to launch them', solo('sdd'), async ($, on) => {
  const w = world(on)
  files(on, {})
  await $.session.start(START)
  expect(w.commands).toContain('sdd')
  const r = await $.command.run({ command: 'sdd', args: '', ...CMD })
  for (const name of ['sdd-task', 'sdd-wave', 'branch-review', '/sdd install', '/sdd install repo', '/sdd status', 'Workflow({ name: "sdd-task"']) expect(r.text).toContain(name)
})

test('an unknown subcommand names itself and shows the help', solo('sdd'), async ($, on) => {
  world(on)
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'frob', ...CMD })
  expect(r.text).toContain('no subcommand "frob"')
  expect(r.text).toContain('branch-review')
})

test('/sdd status outside a git repo with no install says so and runs only git', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, false)
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'status', ...CMD })
  expect(r.text).toContain('not in a git repo')
  expect(r.text).toContain('Run /sdd install')
  expect(ran.map(a => a[0])).toEqual(['git'])
})

test('/sdd status in a repo with no install says how to install', solo('sdd'), async ($, on) => {
  world(on)
  runner(on, true)
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'status', ...CMD })
  expect(r.text).toBe(`sdd: not installed. Run /sdd install (once, for every repo), or /sdd install repo [profile] for ${REPO} only.`)
})

test('/sdd status shows the user install and its launch by name, in a repo or not', solo('sdd'), async ($, on) => {
  world(on)
  runner(on, false)
  files(on, { [USER_KIT]: userKit('0.1.0') })
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'status', ...CMD })
  expect(r.text).toContain(`sdd: installed for every repo (${HOME}/.claude/workflows), version 0.1.0.`)
  expect(r.text).toContain('sdd-task: Workflow({ name: "sdd-task", args })')
  expect(r.text).not.toContain('restamp')
})

test('/sdd status in an installed repo shows profile, version and launch paths', solo('sdd'), async ($, on) => {
  world(on)
  runner(on, true)
  files(on, { [`${REPO}/.claude/sdd-kit/sdd-kit.json`]: manifest('0.1.0') })
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'status', ...CMD })
  expect(r.text).toContain(`installed in ${REPO} (.claude/sdd-kit), profile demo, version 0.1.0`)
  expect(r.text).toContain(`sdd-task: Workflow({ scriptPath: "${REPO}/.claude/sdd-kit/sdd-task.js", args })`)
  expect(r.text).not.toContain('restamp')
})

test('/sdd status finds a committed --repo install and flags a stamp from another version', solo('sdd'), async ($, on) => {
  world(on)
  runner(on, true)
  files(on, { [`${REPO}/.claude/workflows/sdd-kit.json`]: manifest('0.2.2') })
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'status', ...CMD })
  expect(r.text).toContain('(.claude/workflows)')
  expect(r.text).toContain('Stamped by version 0.2.2; tare is 0.1.0')
})

test('/sdd install is the user install: install.mjs --user, no git repo needed', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, false, { exitCode: 0, stdout: 'wrote 4 file(s): the workflows under C:/Users/dev/.claude/workflows', stderr: '' })
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'install', ...CMD })
  const node = ran.find(a => a[0] === 'node') ?? []
  expect(node[1]?.endsWith('/sdd/scripts/install.mjs')).toBe(true)
  expect(node.slice(2)).toEqual(['--user'])
  expect(r.text).toContain('installed for every repo')
  expect(r.text).toContain('new session')
})

test('/sdd install with a profile word points to the profiles folder and to /sdd install repo; runs no node', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, true)
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'install ts-pnpm', ...CMD })
  expect(r.text).toContain('takes no profile')
  expect(r.text).toContain('/sdd install repo ts-pnpm')
  expect(ran.some(a => a[0] === 'node')).toBe(false)
})

test('/sdd install repo outside a git repo refuses and runs no node', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, false)
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'install repo', ...CMD })
  expect(r.text).toContain('not in a git repo')
  expect(ran.some(a => a[0] === 'node')).toBe(false)
})

test('/sdd install repo runs install.mjs from the plugin for the repo and shows its output', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, true)
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'install repo', ...CMD })
  const node = ran.find(a => a[0] === 'node') ?? []
  expect(node[1]?.endsWith('/sdd/scripts/install.mjs')).toBe(true)
  expect(node.slice(2)).toEqual(['--for', REPO])
  expect(r.text).toContain(`installed for ${REPO}`)
  expect(r.text).toContain('wrote 5 file(s)')
})

test('/sdd install repo with a starter name passes the shipped profile; a failure shows the exit and stderr', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, true, { exitCode: 2, stdout: '', stderr: 'install: profile has 1 problem(s)' })
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'install repo ts-pnpm', ...CMD })
  const node = ran.find(a => a[0] === 'node') ?? []
  expect(node[5]?.endsWith('/sdd/profiles/ts-pnpm.json')).toBe(true)
  expect(r.text).toContain('install failed (exit 2)')
  expect(r.text).toContain('profile has 1 problem(s)')
})

test('a user install another version stamped is restamped at session start; a current one is left alone', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, false)
  files(on, { [USER_KIT]: userKit('0.0.9') })
  await $.session.start(START)
  await settle()
  expect(ran.filter(a => a[0] === 'node').map(a => a.slice(2))).toEqual([['--user']])
})

test('a current user install, or none, runs nothing at session start', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, false)
  files(on, { [USER_KIT]: userKit('0.1.0') })
  await $.session.start(START)
  await settle()
  expect(ran.some(a => a[0] === 'node')).toBe(false)
})

test('installArgv passes a path or inline JSON profile as given; userInstallArgv takes none', async () => {
  expect(installArgv('C:\\p\\tare\\', REPO, '')).toEqual(['node', 'C:/p/tare/sdd/scripts/install.mjs', '--for', REPO])
  expect(installArgv('C:/p/tare', REPO, './my.json').slice(4)).toEqual(['--profile', './my.json'])
  expect(installArgv('C:/p/tare', REPO, '{ "verify": { "all": "x" } }').slice(4)).toEqual(['--profile', '{ "verify": { "all": "x" } }'])
  expect(userInstallArgv('C:\\p\\tare\\')).toEqual(['node', 'C:/p/tare/sdd/scripts/install.mjs', '--user'])
})

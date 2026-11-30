// /sdd: help, status in and out of an installed repo, install through node (refused outside a git repo). The process
// runner and the files are mocked beneath tare.

import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { installArgv } from '../../hooks/features/sdd/index'
import { CMD, solo, START, world } from '../solo'

const REPO = 'C:/git/demo'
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
  on('fs.read', (_, e) => {
    const p = e.path.replace(/\\/g, '/')
    if (p.endsWith('/.claude-plugin/plugin.json')) return { value: JSON.stringify({ name: 'tare', version: '0.1.0' }) }
    const text = map[p]
    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
}

const manifest = (version: string): string =>
  JSON.stringify({ version, profile: 'demo', scriptPaths: { 'sdd-task': `${REPO}/.claude/sdd-kit/sdd-task.js` } })

test('/sdd registers and bare /sdd lists the three workflows and how to launch them', solo('sdd'), async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect(w.commands).toContain('sdd')
  const r = await $.command.run({ command: 'sdd', args: '', ...CMD })
  for (const name of ['sdd-task', 'sdd-wave', 'branch-review', '/sdd install', '/sdd status', '.claude/sdd-kit/sdd-task.js']) expect(r.text).toContain(name)
})

test('an unknown subcommand names itself and shows the help', solo('sdd'), async ($, on) => {
  world(on)
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'frob', ...CMD })
  expect(r.text).toContain('no subcommand "frob"')
  expect(r.text).toContain('branch-review')
})

test('/sdd status outside a git repo says so and reads nothing', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, false)
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'status', ...CMD })
  expect(r.text).toContain('not in a git repo')
  expect(ran.map(a => a[0])).toEqual(['git'])
})

test('/sdd status in a repo with no install says how to install', solo('sdd'), async ($, on) => {
  world(on)
  runner(on, true)
  files(on, {})
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'status', ...CMD })
  expect(r.text).toBe(`sdd: not installed in ${REPO}. Run /sdd install [profile].`)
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

test('/sdd install outside a git repo refuses and runs no node', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, false)
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'install', ...CMD })
  expect(r.text).toContain('not in a git repo')
  expect(ran.some(a => a[0] === 'node')).toBe(false)
})

test('/sdd install runs install.mjs from the plugin for the repo and shows its output', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, true)
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'install', ...CMD })
  const node = ran.find(a => a[0] === 'node') ?? []
  expect(node[1]?.endsWith('/sdd/scripts/install.mjs')).toBe(true)
  expect(node.slice(2)).toEqual(['--for', REPO])
  expect(r.text).toContain(`installed for ${REPO}`)
  expect(r.text).toContain('wrote 5 file(s)')
})

test('/sdd install with a starter name passes the shipped profile; a failure shows the exit and stderr', solo('sdd'), async ($, on) => {
  world(on)
  const ran = runner(on, true, { exitCode: 2, stdout: '', stderr: 'install: profile has 1 problem(s)' })
  await $.session.start(START)
  const r = await $.command.run({ command: 'sdd', args: 'install ts-pnpm', ...CMD })
  const node = ran.find(a => a[0] === 'node') ?? []
  expect(node[5]?.endsWith('/sdd/profiles/ts-pnpm.json')).toBe(true)
  expect(r.text).toContain('install failed (exit 2)')
  expect(r.text).toContain('profile has 1 problem(s)')
})

test('installArgv passes a path or inline JSON profile as given', async () => {
  expect(installArgv('C:\\p\\tare\\', REPO, '')).toEqual(['node', 'C:/p/tare/sdd/scripts/install.mjs', '--for', REPO])
  expect(installArgv('C:/p/tare', REPO, './my.json').slice(4)).toEqual(['--profile', './my.json'])
  expect(installArgv('C:/p/tare', REPO, '{ "verify": { "all": "x" } }').slice(4)).toEqual(['--profile', '{ "verify": { "all": "x" } }'])
})

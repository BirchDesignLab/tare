// /tare doctor: one plain-text line per finding, each probe caught on its own.

import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { VERSION } from '../hooks/catalog'
import {
  azFinding,
  compareVersions,
  doctorText,
  engineFinding,
  ghFinding,
  MIN_ENGINE,
  oldPluginsFinding,
  sessionVersionFindings,
  ttlFinding,
} from '../hooks/doctor'
import { monthOf } from '../hooks/shared/peers'
import type { Peer } from '../hooks/shared/peers'
import { PRICES_AS_OF } from '../hooks/shared/prices'
import { CMD, levelOptions, START } from './solo'

const ran = (exitCode: number, stdout = '') => ({ exitCode, stdout, stderr: '' })

describe('findings', () => {
  test('engine version against the minimum', () => {
    expect(compareVersions('2.1.311', '2.1.308')).toBeGreaterThan(0)
    expect(compareVersions('2.1.308-dev.20260920', '2.1.308')).toBe(0)
    expect(compareVersions('2.1.99', '2.1.308')).toBeLessThan(0)
    expect(engineFinding('2.1.334').level).toBe('ok')
    expect(engineFinding('2.1.200')).toEqual({ level: 'fail', what: 'engine', text: `2.1.200 is older than ${MIN_ENGINE}, the oldest tare loads on: update Claude Code` })
    expect(engineFinding(undefined).level).toBe('warn')
  })

  test('gh: missing or signed out warns only while radar is on', () => {
    expect(ghFinding(ran(0), ran(0), true)).toEqual({ level: 'ok', what: 'gh', text: 'found and signed in' })
    expect(ghFinding(null, null, true).level).toBe('warn')
    expect(ghFinding(ran(0), ran(1), true).text).toBe('found but not signed in (gh auth login): radar shows no PR or CI')
    expect(ghFinding(null, null, false).level).toBe('ok')
  })

  test('cache TTL: the option, then the variable, the setting, what the meter learned; else not known', () => {
    const none = { option: 'auto', env: undefined, setting: undefined, learned: undefined }
    expect(ttlFinding({ ...none, option: '5m' }).text).toBe('5m, from the cacheTtl option')
    expect(ttlFinding({ ...none, env: '1h' }).text).toBe('1h, from CLAUDE_CODE_PROMPT_CACHE_TTL')
    expect(ttlFinding({ ...none, setting: '1h' }).text).toBe('1h, from the promptCacheTtl setting')
    expect(ttlFinding({ ...none, learned: { ttl: '1h', at: 1 } }).text).toBe('1h, learned by the usage meter from an idle gap')
    expect(ttlFinding(none).level).toBe('warn')
  })

  test('old plugins: an enabled generic-build-tools plugin warns (its hooks run twice); a disabled one does not', () => {
    const installed = ['usage-meter@generic-build-tools', 'radar@generic-build-tools', 'caveman@caveman']
    expect(oldPluginsFinding(['caveman@caveman'], {}).level).toBe('ok')
    expect(oldPluginsFinding(installed, { 'usage-meter@generic-build-tools': false })).toEqual({
      level: 'ok',
      what: 'old plugins',
      text: 'installed but disabled: radar@generic-build-tools, usage-meter@generic-build-tools',
    })
    const live = oldPluginsFinding(installed, { 'radar@generic-build-tools': true })
    expect(live.level).toBe('warn')
    expect(live.text).toContain('radar@generic-build-tools')
    expect(live.text).not.toContain('usage-meter@')
    expect(oldPluginsFinding(installed, undefined).level).toBe('warn')
  })

  test('the text counts what to look at', () => {
    expect(doctorText('1.0.0', [{ level: 'ok', what: 'a', text: 'x' }])).toBe('tare 1.0.0 doctor: all good.\n  ok   a: x')
    expect(doctorText('1.0.0', [{ level: 'warn', what: 'a', text: 'x' }, { level: 'fail', what: 'b', text: 'y' }])).toBe(
      'tare 1.0.0 doctor: 2 to look at.\n  warn a: x\n  FAIL b: y',
    )
  })
})

describe('open sessions on older plugin code', () => {
  const NOW = 1_792_700_000_000
  const peer = (o: Partial<Peer> & { sessionId: string }): Peer => ({ v: 1, startedAt: NOW - 3_600_000, aliveAt: NOW - 60_000, cwd: 'C:/git/demo', tree: 'C:/git/demo', repo: null, label: '', lastPrompt: '', lastPromptAt: 0, lastSay: '', turn: 'idle', turnAt: NOW, pub: {}, ...o })

  test('a peer on older code is a warn naming it and the fix; one with no version is named as possibly old; level peers say nothing', () => {
    const found = sessionVersionFindings('1.7.13', [peer({ sessionId: 'a', label: 'old lane', version: '1.0.0' }), peer({ sessionId: 'b', label: 'bare lane' }), peer({ sessionId: 'c', version: '1.7.13' }), peer({ sessionId: 'd', version: '1.0.0', endedAt: NOW - 1 })], NOW)
    expect(found.map(f => f.level)).toEqual(['warn', 'warn'])
    expect(found[0]?.text).toContain('old lane')
    expect(found[0]?.text).toContain('1.0.0')
    expect(found[0]?.text).toContain('restart')
    expect(found[1]?.text).toContain('bare lane')
    expect(found[1]?.text).toContain('no version')
    expect(sessionVersionFindings('1.7.13', [peer({ sessionId: 'c', version: '1.7.13' })], NOW)).toEqual([])
  })

  test('this session is named when it is the one behind', () => {
    const [f] = sessionVersionFindings('1.0.0', [peer({ sessionId: 'a', version: '1.7.13' })], NOW)
    expect(f?.text).toContain('This session')
    expect(f?.text).toContain('restart')
  })
})

describe('az findings (an Azure DevOps remote)', () => {
  const repo = { org: 'contoso', orgUrl: 'https://dev.azure.com/contoso', project: 'Fabrikam Web', repo: 'web-app' }
  test('az missing, the extension missing, signed out, signed in', () => {
    expect(azFinding(repo, null, null, true)).toEqual({
      level: 'warn',
      what: 'az',
      text: 'not found; the remote is Azure DevOps (contoso/Fabrikam Web): radar watches git alone, no PR or CI',
    })
    expect(azFinding(repo, ran(1), null, true).text).toBe(
      'found, but the azure-devops extension is missing (az extension add --name azure-devops): radar watches git alone, no PR or CI',
    )
    expect(azFinding(repo, ran(0, '1.0.1\n'), ran(1), true).text).toBe(
      'found, extension 1.0.1, but cannot read contoso/Fabrikam Web (az login, az devops login, or set AZURE_DEVOPS_EXT_PAT): radar shows no PR or CI',
    )
    expect(azFinding(repo, ran(0, '1.0.1\n'), ran(0), true)).toEqual({ level: 'ok', what: 'az', text: 'found, extension 1.0.1, signed in to contoso/Fabrikam Web' })
    expect(azFinding(repo, null, null, false).level).toBe('ok')
  })

  test('gh is not needed on an Azure DevOps remote', () => {
    expect(ghFinding(null, null, true, true)).toEqual({ level: 'ok', what: 'gh', text: 'not used here: the remote is Azure DevOps (see az)' })
    expect(ghFinding(ran(0), ran(0), true, true).text).toBe('found and signed in')
  })
})

type Machine = {
  gh: boolean
  ghAuth: boolean
  git: boolean
  writable: boolean
  installed: Record<string, unknown>
  enabled: Record<string, boolean>
  /** What `git remote get-url origin` prints; absent, git answers its version as for any call. */
  remote?: string
  az?: 'missing' | 'no-ext' | 'signed-out' | 'ok'
  /** Other sessions' presence records, this month. */
  peers?: Record<string, unknown>[]
}

const machine = (on: On, m: Machine, store: Record<string, unknown> = {}): string[] => {
  const written: string[] = []
  mock.store(on, { migrated: 1, ...store })
  mock.clock(on, { now: 1_792_700_000_000 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.version', () => ({ value: { version: '2.1.334', base: '2.1.334', builtAt: '2026-11-01T00:00:00Z' } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\Users\\dev' : undefined }))
  on('settings.read', () => ({ value: { enabledPlugins: m.enabled } }))
  on('process.run', (_, e) => {
    const [cmd, ...args] = e.argv
    const answer = (exitCode: number, stdout = '') => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (cmd === 'git' && args[0] === 'remote' && m.remote !== undefined) return answer(0, `${m.remote}\n`)
    if (cmd === 'az' || cmd === 'az.cmd') {
      if (m.az === undefined || m.az === 'missing') throw new Error(`ENOENT ${cmd}`)
      if (args[0] === 'extension') return m.az === 'no-ext' ? answer(1) : answer(0, '1.0.1\n')
      return m.az === 'signed-out' ? answer(1) : answer(0, '{"name":"Fabrikam Web"}')
    }
    const ok = cmd === 'git' ? m.git : cmd === 'gh' ? (args[0] === 'auth' ? m.gh && m.ghAuth : m.gh) : false
    if (!ok && cmd !== 'gh') throw new Error(`ENOENT ${cmd}`)
    return { value: { exitCode: ok ? 0 : 1, stdout: cmd === 'git' ? 'git version 2.47.0\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.write', (_, e) => {
    if (!m.writable) return { deny: 'EACCES' }
    written.push(e.path.replace(/\\/g, '/'))
    return { value: undefined }
  })
  on('fs.read', (_, e) => {
    const path = e.path.replace(/\\/g, '/')
    if (path.endsWith('/plugins/installed_plugins.json')) return { value: JSON.stringify({ version: 2, plugins: m.installed }) }
    const seen = (m.peers ?? []).find(p => path.endsWith(`/tare/sessions/${monthOf(1_792_700_000_000)}/${String(p.sessionId)}.json`))
    if (seen !== undefined) return { value: JSON.stringify(seen) }
    throw new Error(`ENOENT ${e.path}`)
  })
  on('session.id', () => ({ value: 'me' }))
  on('fs.list', (_, e) =>
    e.path.replace(/\\/g, '/').endsWith(`/tare/sessions/${monthOf(1_792_700_000_000)}`)
      ? { value: (m.peers ?? []).map(p => ({ name: `${String(p.sessionId)}.json`, kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })) }
      : { value: [] },
  )
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  return written
}

const NONE = levelOptions('core', { 'usage-meter': 'off', 'lean-gate': 'off', 'tiering-guard': 'off', sessions: 'off', look: 'off', feedback: 'off' })
const doctor = { command: 'tare', args: 'doctor', ...CMD }

test('/tare doctor on a sound machine: every line ok, the ledger probe written in the meter folder', NONE, async ($, on) => {
  const written = machine(on, { gh: true, ghAuth: true, git: true, writable: true, installed: { 'caveman@caveman': [] }, enabled: {} }, { learnedTtl: { ttl: '1h', at: 1 } })
  await $.session.start(START)
  const text = (await $.command.run(doctor)).text ?? ''
  expect(text.split('\n')).toEqual([
    `tare ${VERSION} doctor: all good.`,
    `  ok   engine: 2.1.334 (tare needs ${MIN_ENGINE} or later)`,
    '  ok   features: level core; on: none',
    '  ok   gh: found and signed in (used by radar, off now)',
    '  ok   git: git version 2.47.0',
    '  ok   cache TTL: 1h, learned by the usage meter from an idle gap',
    '  ok   ledger: C:/Users/dev/.claude/usage-meter is writable',
    '  ok   old plugins: none of generic-build-tools installed',
    `  ok   prices: list prices as of ${PRICES_AS_OF} (scripts/pricing/prices.json)`,
    '  ok   work seat: on a Team or Enterprise login, or with managed settings, some of tare\'s hooks do not run, and tare cannot tell from here (/plugin notes it): see "On a Team or Enterprise seat" in tare\'s README',
  ])
  expect(written).toEqual(['C:/Users/dev/.claude/usage-meter/.tare-doctor'])
})

test('/tare doctor on an Azure DevOps repo reports az, its extension and sign-in in place of gh', levelOptions('core', { 'usage-meter': 'off', 'lean-gate': 'off', 'tiering-guard': 'off', sessions: 'off', look: 'off', feedback: 'off', radar: 'on' }), async ($, on) => {
  machine(on, {
    gh: false,
    ghAuth: false,
    git: true,
    writable: true,
    installed: {},
    enabled: {},
    remote: 'https://contoso@dev.azure.com/contoso/Fabrikam%20Web/_git/web-app',
    az: 'signed-out',
  })
  await $.session.start(START)
  const text = (await $.command.run(doctor)).text ?? ''
  expect(text).toContain('  ok   gh: not used here: the remote is Azure DevOps (see az)')
  expect(text).toContain(
    '  warn az: found, extension 1.0.1, but cannot read contoso/Fabrikam Web (az login, az devops login, or set AZURE_DEVOPS_EXT_PAT): radar shows no PR or CI',
  )
})

test('/tare doctor names what is wrong: no gh while radar is on, no git, no TTL, a read-only ledger, an old plugin enabled', levelOptions('core', { 'usage-meter': 'off', 'lean-gate': 'off', 'tiering-guard': 'off', sessions: 'off', look: 'off', feedback: 'off', radar: 'on' }), async ($, on) => {
  machine(on, {
    gh: false,
    ghAuth: false,
    git: false,
    writable: false,
    installed: { 'usage-meter@generic-build-tools': [], 'radar@generic-build-tools': [] },
    enabled: { 'usage-meter@generic-build-tools': true, 'radar@generic-build-tools': false },
  })
  await $.session.start(START)
  const text = (await $.command.run(doctor)).text ?? ''
  expect(text).toStartWith(`tare ${VERSION} doctor: 5 to look at.`)
  expect(text).toContain('  ok   features: level core; on: radar')
  expect(text).toContain('  warn gh: not found: radar watches git alone, no PR or CI')
  expect(text).toContain('  warn git: not found')
  expect(text).toContain('  warn cache TTL: not known yet')
  expect(text).toContain('  FAIL ledger: C:/Users/dev/.claude/usage-meter is not writable: ')
  expect(text.split('\n').find(line => line.includes('FAIL ledger'))).toContain('EACCES')
  expect(text).toContain('  warn old plugins: enabled beside tare, so their hooks run twice: usage-meter@generic-build-tools.')
})

test('/tare doctor warns about an open session on older code, and reads a record with no version without an error', NONE, async ($, on) => {
  const at = 1_792_700_000_000
  const rec = (sessionId: string, o: Record<string, unknown>) => ({ v: 1, sessionId, startedAt: at - 3_600_000, aliveAt: at - 60_000, cwd: 'C:/git/demo', tree: 'C:/git/demo', repo: null, label: sessionId, lastPrompt: '', lastPromptAt: 0, lastSay: '', turn: 'idle', turnAt: at, pub: {}, ...o })
  machine(on, {
    gh: true,
    ghAuth: true,
    git: true,
    writable: true,
    installed: {},
    enabled: {},
    peers: [rec('old-lane', { version: '1.0.0' }), rec('bare-lane', {}), rec('level-lane', { version: VERSION })],
  }, { learnedTtl: { ttl: '1h', at: 1 } })
  await $.session.start(START)
  const lines = ((await $.command.run(doctor)).text ?? '').split('\n')
  expect(lines[0]).toBe(`tare ${VERSION} doctor: 2 to look at.`)
  expect(lines.filter(l => l.startsWith('  warn session version:'))).toHaveLength(2)
  expect(lines.join('\n')).toMatch(/old-lane.*1\.0\.0.*restart/)
  expect(lines.join('\n')).toMatch(/bare-lane.*no version/)
  expect(lines.join('\n')).not.toContain('level-lane')
})

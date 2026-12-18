// The world feedback's tests (and every emitter's) mount tare in: files in a map, one session, a git origin.

import type { On } from 'claude-code'
import { mock } from 'claude-code/testing'

export const NOW = Date.UTC(2026, 11, 18, 12, 51, 58)
export const CMD = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
export const START = { cwd: 'C:/git/tare', surface: 'terminal', isInteractive: true } as const
export const DIR = 'C:/Users/dev/.claude/tare/feedback'

export type World = { files: Map<string, string>; toasts: string[]; runs: string[][]; logs: string[]; gitInside: boolean }

/** `remote` is origin's URL ('' for none); `root` is the repo root a rev-parse answers. */
export const world = (on: On, session: string, remote = 'git@github.com:BirchDesignLab/tare.git', root = 'C:/git/tare', failWrite = false): World => {
  const w: World = { files: new Map(), toasts: [], runs: [], logs: [], gitInside: true }
  mock.store(on, { welcomed: ['feedback'] })
  mock.clock(on, { now: NOW })
  mock.env(on, { USERPROFILE: 'C:\\Users\\dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: session }))
  on('session.cwd', () => ({ value: 'C:/git/tare' }))
  on('process.run', (_, e) => {
    if (e.argv.includes('--git-dir')) {
      return { value: { exitCode: w.gitInside ? 0 : 128, stdout: '', stderr: w.gitInside ? '' : 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    w.runs.push([...e.argv])
    const out = e.argv.includes('get-url') ? remote : root
    return { value: { exitCode: out === '' ? 1 : 0, stdout: `${out}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.read', (_, e) => {
    const text = w.files.get(e.path.replace(/\\/g, '/'))
    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('fs.write', (_, e) => {
    if (failWrite) return { deny: 'EACCES' }
    w.files.set(e.path.replace(/\\/g, '/'), e.text)
    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    w.logs.push(e.text)
    return { value: undefined }
  })
  return w
}

/** The records in one file, parsed. */
export const lines = (w: World, path: string): Record<string, unknown>[] =>
  (w.files.get(path) ?? '')
    .split('\n')
    .filter(l => l !== '')
    .map(l => JSON.parse(l) as Record<string, unknown>)

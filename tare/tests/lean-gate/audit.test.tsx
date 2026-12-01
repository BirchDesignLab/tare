// /lean audit: what the instruction files loaded into every request weigh, and what in them is dead or said twice.
// The analysis (audit.ts) is pure and tested on fixture text; the command reads files and changes none.

import { describe, expect, test } from 'claude-code/testing'

import { auditSources, memoryLinks, pathRefs, projectSlug } from '../../hooks/features/lean-gate/audit'
import type { Facts, Source } from '../../hooks/features/lean-gate/audit'
import { solo } from '../solo'
import { PANE_PROPS, START, lean, world } from './world'

const FENCE = '```'

const USER_CLAUDE = [
  '# Global',
  'Keep the workflow simple and stay on the current branch.',
  'One-off scripts go under `scripts/`, in a subfolder.',
  'Old notes live in `C:\\notes\\gone.md`.',
].join('\n')

const PROJECT_CLAUDE = [
  '# Demo',
  '',
  'Read `docs/guide.md` before you start, and `docs/gone.md` for the old flow.',
  'See [the spec](specs/spec.md) and https://example.com/docs/x.md and `src/**/*.ts` and `~/notes/a.md`.',
  'Run `npm run build` then `npm run deploy:prod` to ship.',
  'Use `/wrangler` to deploy, `/compact` when full and `/frobnicate` to clean up.',
  'Keep the workflow simple and stay on the current branch.',
  'Windows: `C:\\Git\\Demo\\Docs\\Guide.md` holds the guide; `%USERPROFILE%/x.md` and `<feature>/index.ts` vary.',
  'Tests write their output to `out/report.json`.',
  '',
  `${FENCE}bash`,
  'cat docs/example-only.md',
  'Keep the workflow simple and stay on the current branch.',
  FENCE,
].join('\n')

const MEMORY = ['- [Entry](entry.md) — start here', '- [Lost](lost.md) — gone', '- [Site](https://example.com/a.md)'].join('\n')
const ENTRY = 'Start from the newest handoff file in the private folder.'

const EXISTS = new Set(
  ['C:/git/demo/docs/guide.md', 'C:/git/demo/specs/spec.md', 'C:/git/demo/package.json', 'C:/home/.claude/projects/C--git-demo/memory/entry.md'].map(p =>
    p.toLowerCase(),
  ),
)
// A Windows file system: either slash, any case.
const exists = (path: string): boolean => EXISTS.has(path.replace(/\\/g, '/').toLowerCase())

const SOURCES: Source[] = [
  { path: 'C:/home/.claude/CLAUDE.md', label: 'CLAUDE.md (user)', scope: 'user', text: USER_CLAUDE },
  { path: 'C:/git/demo/CLAUDE.md', label: 'CLAUDE.md', scope: 'project', text: PROJECT_CLAUDE },
  { path: 'C:/home/.claude/projects/C--git-demo/memory/MEMORY.md', label: 'MEMORY.md', scope: 'project', text: MEMORY },
  { path: 'C:/home/.claude/projects/C--git-demo/memory/entry.md', label: 'memory/entry.md', scope: 'project', text: ENTRY },
]
const FACTS: Facts = { root: 'C:/git/demo', exists, scripts: new Set(['build']), commands: new Set(['wrangler', 'caveman:caveman-commit']) }

const findingsOf = (label: string, facts: Facts = FACTS): string[] =>
  auditSources(SOURCES, facts).files.find(f => f.label === label)?.findings.map(f => `${f.line}: ${f.text}`) ?? []

describe('audit.ts', () => {
  test('rows come biggest first with approximate tokens and a total', solo('lean-gate'), () => {
    const view = auditSources(SOURCES, FACTS)
    expect(view.files.map(f => f.label)).toEqual(['CLAUDE.md', 'CLAUDE.md (user)', 'MEMORY.md', 'memory/entry.md'])
    expect(view.chars).toBe(SOURCES.reduce((n, s) => n + s.text.length, 0))
    expect(view.files[0]?.chars).toBe(PROJECT_CLAUDE.length)
  })

  test('a dead path is reported; examples, URLs, globs, variables and Windows spellings are not', solo('lean-gate'), () => {
    const found = findingsOf('CLAUDE.md').filter(f => f.includes('missing path'))
    expect(found).toEqual(['3: missing path docs/gone.md'])
  })

  test('a dead package.json script and an unknown slash command are reported; builtins and listed ones are not', solo('lean-gate'), () => {
    const found = findingsOf('CLAUDE.md')
    expect(found).toContain('5: no package.json script deploy:prod')
    expect(found).toContain('6: unknown command /frobnicate')
    expect(found.join('\n')).not.toMatch(/build|wrangler|compact/)
  })

  test('without package.json or a command list those checks are skipped, and the view says so', solo('lean-gate'), () => {
    const facts = { ...FACTS, scripts: null, commands: null }
    expect(findingsOf('CLAUDE.md', facts).join('\n')).not.toMatch(/script|command/)
    expect(auditSources(SOURCES, facts).notes.join('\n')).toMatch(/package\.json/)
  })

  test('a line of six words or more said again is a duplicate, outside fences only, on the later copy', solo('lean-gate'), () => {
    expect(findingsOf('CLAUDE.md')).toContain('7: repeats CLAUDE.md (user) line 2')
    expect(findingsOf('CLAUDE.md').filter(f => f.includes('repeats'))).toHaveLength(1)
    expect(findingsOf('CLAUDE.md (user)').join('\n')).not.toContain('repeats')
    const short = auditSources(
      [
        { path: 'a', label: 'a', scope: 'project', text: 'Run the tests first.\nRun the tests first.' },
        { path: 'b', label: 'b', scope: 'project', text: '- Keep each commit small and focused please\n## keep each commit small and focused, please!' },
      ],
      FACTS,
    )
    expect(short.files.find(f => f.label === 'a')?.findings).toEqual([])
    expect(short.files.find(f => f.label === 'b')?.findings.map(f => f.text)).toEqual(['repeats line 1'])
  })

  test("the user's file: relative paths and commands depend on the project and are not checked; an absolute dead one is", solo('lean-gate'), () => {
    expect(findingsOf('CLAUDE.md (user)')).toEqual(['4: missing path C:\\notes\\gone.md'])
  })

  test('memory: a dead link is reported against MEMORY.md; links are its .md files, not URLs', solo('lean-gate'), () => {
    expect(findingsOf('MEMORY.md')).toEqual(['2: missing path lost.md'])
    expect(memoryLinks(MEMORY)).toEqual(['entry.md', 'lost.md'])
    expect(projectSlug('C:\\git\\demo')).toBe('C--git-demo')
  })

  test('a path the checker could not answer is never reported', solo('lean-gate'), () => {
    const facts = { ...FACTS, exists: () => undefined }
    expect(auditSources(SOURCES, facts).files.flatMap(f => f.findings).filter(f => f.kind === 'path')).toEqual([])
    expect(pathRefs(SOURCES[1] as Source, 'C:/git/demo').map(r => r.ref)).toEqual(['docs/guide.md', 'docs/gone.md', 'specs/spec.md', 'C:\\Git\\Demo\\Docs\\Guide.md'])
  })
})

// The engine beneath: lean-gate's shared world plus the instruction files and a file system that answers exists.
const mount = (on: Parameters<typeof world>[0]) => {
  const writes: string[] = []
  world(on, {
    files: {
      'C:/home/.claude/CLAUDE.md': USER_CLAUDE,
      'C:/git/demo/CLAUDE.md': PROJECT_CLAUDE,
      'C:/git/demo/package.json': { scripts: { build: 'tsc' } },
      'C:/home/.claude/projects/C--git-demo/memory/MEMORY.md': MEMORY,
      'C:/home/.claude/projects/C--git-demo/memory/entry.md': ENTRY,
    },
  })
  on('session.root', () => ({ value: 'C:\\git\\demo' }))
  on('fs.exists', (_, e) => ({ value: exists(e.path) }))
  on('fs.write', (_, e) => {
    writes.push(e.path)

    return { value: undefined }
  })

  return writes
}

test('/lean audit lists each loaded file biggest first with its findings and a total, and writes nothing', solo('lean-gate'), async ($, on) => {
  const writes = mount(on)
  await $.session.start(START)
  const text = (await $.command.run(lean('audit'))).text ?? ''
  const rows = text.split('\n')
  expect(rows[0]).toMatch(/^4 instruction files, about [\d.k]+ tokens a request\.$/)
  expect(rows.filter(r => /^~/.test(r)).map(r => r.replace(/^~\S+\s+/, ''))).toEqual([
    'CLAUDE.md  C:/git/demo/CLAUDE.md',
    'CLAUDE.md (user)  C:/home/.claude/CLAUDE.md',
    'MEMORY.md  C:/home/.claude/projects/C--git-demo/memory/MEMORY.md',
    'memory/entry.md  C:/home/.claude/projects/C--git-demo/memory/entry.md',
  ])
  expect(text).toContain('  line 3 · missing path docs/gone.md')
  expect(text).toContain('  line 5 · no package.json script deploy:prod')
  expect(text).toContain('  line 2 · missing path lost.md')
  expect(writes).toEqual([])

  const ui = await $.ui.mount({ plugin: 'tare', surface: 'terminal', component: 'Pane', requestId: 'lean-audit', props: { ...PANE_PROPS, title: 'Lean audit' } })
  expect((await ui.find({ type: 'Text', text: /instruction files/ }))?.text).toMatch(/^4 instruction files/)
  expect((await ui.find({ type: 'Text', text: /unknown command/ }))?.text).toBe('line 6 · unknown command /frobnicate')
  await ui.unmount()
})

test('/lean demo audit fills the pane with sample files marked (demo)', solo('lean-gate'), async ($, on) => {
  mount(on)
  await $.session.start(START)
  expect((await $.command.run(lean('demo audit'))).text).toContain('(demo)')
  const ui = await $.ui.mount({ plugin: 'tare', surface: 'terminal', component: 'Pane', requestId: 'lean-audit', props: { ...PANE_PROPS, title: 'Lean audit' } })
  expect((await ui.find({ type: 'Text', text: /instruction files/ }))?.text).toContain('(demo)')
  await ui.unmount()
})

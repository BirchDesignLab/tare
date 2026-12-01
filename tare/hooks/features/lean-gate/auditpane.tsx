// /lean audit's engine side: reads the instruction files loaded into every request (the user's and the project's
// CLAUDE.md, CLAUDE.local.md, AGENTS.md, MEMORY.md and the files it links), asks the disk which named paths exist,
// and shows audit.ts's result in a pane. It writes no file and sends nothing to the model.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import { configDir } from '../../shared/paths'
import { slash } from '../../shared/slash'
import { auditHead, auditSources, auditText, fileRow, findingRows, memoryLinks, pathRefs, projectSlug } from './audit'
import type { Facts, Source } from './audit'
import type { AuditView } from './state'

type Engine = EngineInterface

export const AUDIT_PANE = 'lean-audit'
const MAX_CHECKS = 400
const MAX_LINKS = 40

const auditAtom = atom({ plugin: 'tare', key: 'leanGateAudit' } as const, null)

// Sample files for `/lean demo audit`, drawn by the real pane.
const DEMO_AUDIT: AuditView = {
  files: [
    {
      path: '~/repo/CLAUDE.md',
      label: 'CLAUDE.md',
      chars: 9_600,
      findings: [
        { kind: 'path', line: 14, text: 'missing path docs/old-flow.md' },
        { kind: 'command', line: 22, text: 'no package.json script deploy:prod' },
        { kind: 'duplicate', line: 31, text: 'repeats CLAUDE.md (user) line 6' },
      ],
    },
    { path: '~/.claude/CLAUDE.md', label: 'CLAUDE.md (user)', chars: 2_400, findings: [] },
    { path: '~/.claude/projects/repo/memory/MEMORY.md', label: 'MEMORY.md', chars: 800, findings: [{ kind: 'path', line: 3, text: 'missing path lost-note.md' }] },
  ],
  chars: 12_800,
  notes: ['Sample files, not yours: /lean audit reads your own.'],
  isDemo: true,
}

async function readText($: Engine, path: string): Promise<string | null> {
  try {
    return await $.fs.read(path)
  } catch {
    return null
  }
}

/** The instruction files that are there, in the order the CLI loads them. */
async function readSources($: Engine, config: string, root: string, rawRoot: string): Promise<Source[]> {
  const places: [string, string, Source['scope']][] = [
    [`${config}/CLAUDE.md`, 'CLAUDE.md (user)', 'user'],
    [`${root}/CLAUDE.md`, 'CLAUDE.md', 'project'],
    [`${root}/.claude/CLAUDE.md`, '.claude/CLAUDE.md', 'project'],
    [`${root}/CLAUDE.local.md`, 'CLAUDE.local.md', 'project'],
    [`${root}/AGENTS.md`, 'AGENTS.md', 'project'],
  ]
  const memory = `${config}/projects/${projectSlug(rawRoot)}/memory`
  const sources: Source[] = []
  for (const [path, label, scope] of places) {
    const text = await readText($, path)
    if (text !== null) sources.push({ path, label, scope, text })
  }
  const index = await readText($, `${memory}/MEMORY.md`)
  if (index === null) return sources
  sources.push({ path: `${memory}/MEMORY.md`, label: 'MEMORY.md', scope: 'project', text: index })
  for (const link of memoryLinks(index).slice(0, MAX_LINKS)) {
    const path = slash(`${memory}/${link}`)
    const text = await readText($, path)
    if (text !== null && !sources.some(s => s.path === path)) sources.push({ path, label: `memory/${link}`, scope: 'project', text })
  }

  return sources
}

async function readScripts($: Engine, root: string): Promise<Set<string> | null> {
  const text = await readText($, `${root}/package.json`)
  if (text === null) return null
  try {
    const scripts = (JSON.parse(text) as { scripts?: unknown }).scripts

    return new Set(scripts !== null && typeof scripts === 'object' ? Object.keys(scripts) : [])
  } catch {
    return null
  }
}

/** Reads the files and the facts, and audits them. A path past the check cap or that errors is left unknown. */
export async function buildAudit($: Engine): Promise<AuditView> {
  const config = await configDir($)
  const rawRoot = await $.session.root()
  const root = slash(rawRoot)
  const sources = await readSources($, config, root, rawRoot)
  const listed = await $.command.list().catch(() => null)
  const answers = new Map<string, boolean | undefined>()
  for (const path of new Set(sources.flatMap(s => pathRefs(s, root).flatMap(r => r.tries)))) {
    if (answers.size >= MAX_CHECKS) break
    answers.set(path, await $.fs.exists(path).catch(() => undefined))
  }
  const facts: Facts = {
    root,
    exists: path => answers.get(path),
    scripts: await readScripts($, root),
    commands: listed === null ? null : new Set(listed.map(c => c.name.toLowerCase())),
  }

  return auditSources(sources, facts)
}

async function openAudit($: Engine, view: AuditView): Promise<string> {
  await update($, auditAtom, () => view)
  const rows = view.files.reduce((n, f) => n + 1 + findingRows(f).length, 0)
  const opened = await $.ui.open({ id: AUDIT_PANE, title: 'Lean audit', rows: Math.min(rows + 8, 60) }).catch(() => ({ isPlaced: false }))

  return opened.isPlaced ? 'audit pane opened.' : auditText(view)
}

/** `/lean audit`: the audit, in its pane, or as text where no pane opens. Changes no file. */
export async function runAudit($: Engine): Promise<string> {
  return openAudit($, await buildAudit($))
}

/** `/lean demo audit`: the pane with sample files. */
export async function demoAudit($: Engine): Promise<string> {
  const text = await openAudit($, DEMO_AUDIT)

  return text === 'audit pane opened.' ? 'demo: the audit pane is open with sample files (demo).' : text
}

/** The audit pane. `on` is register's own, so validate sees the hook. */
export function registerAuditPane(on: On): void {
  on('ui.render', { component: 'Pane', requestId: AUDIT_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const view = await read($, auditAtom)

    return (
      <Box flexDirection="column" gap={1}>
        <Text weight="bold" wrap="wrap">
          {view === null ? 'No audit yet: /lean audit reads the instruction files.' : auditHead(view)}
        </Text>
        <Box flexDirection="column">
          {(view?.files ?? []).flatMap(file => [
            <Text key={`file-${file.path}`} wrap="truncate">
              {fileRow(file)}
            </Text>,
            ...findingRows(file).map((row, i) => (
              <Text key={`find-${file.path}-${i}`} dimColor wrap="wrap">
                {row}
              </Text>
            )),
          ])}
        </Box>
        <Text dimColor wrap="wrap">
          {(view?.notes ?? []).join(' ')}
        </Text>
        <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: AUDIT_PANE })} />
      </Box>
    )
  })
}

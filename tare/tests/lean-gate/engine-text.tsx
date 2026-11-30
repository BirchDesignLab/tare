// The trims checked against the engine's own descriptions. Those texts are Claude Code's, so they are not kept in
// this repository: `scripts/dump-descriptions.ps1 -Fixture` dumps them from a headless session into
// tests/fixtures/descriptions.local.ts and writes tests/engine-text.local.test.tsx, which runs these (both gitignored).
// Without the dump these tests do not exist; gate.test.tsx still checks each cut's anchors and fingerprints.

import { describe, expect, test } from 'claude-code/testing'

import { fingerprint } from '../../hooks/features/lean-gate/policy'
import { TRIMS, applyCuts } from '../../hooks/features/lean-gate/trims'
import { solo } from '../solo'
import { START, lean, world } from './world'

// Phrases each trim must keep: the rules a tool needs, picked from what its cuts rewrite.
const KEPT: Record<string, string[]> = {
  PowerShell: ['&&', 'if ($?)', '120000', '600000', '7200000', 'run_in_background', "'@", 'New-Item -Force', '--no-verify', 'Glob', 'Select-String', '$env:NAME', 'HKLM:', 'call operator', 'Start-Sleep', 'newlines'],
  Artifact: ['artifact-design', 'artifact-capabilities', 'quickstart', 'try/catch', 'writer', 'first-party', '"should we ship this?"', '.docx', '16MB', '255 files', '`null` removes', 'from_url', 'asset_ids', 'Edit call(s) first', 'action: "read"', '/artifacts', 'ArtifactComments', 'ArtifactData', '`db` capability', 'impersonates'],
  Agent: ['fork', 'in doubt', 'SendMessage', 'run_in_background: false', 'not your conclusion', 'narrow scope'],
  Workflow: ['ultracode', 'export const meta', 'workflow-authoring', 'PURE LITERAL', 'under 10 agents'],
  ScheduleWakeup: ['[60, 3600]', '1200s+', '1200-1800s', '<<autonomous-loop-dynamic>>', 'stop: true', 'noop', '5-minute TTL', 'telemetry'],
}

/** Registers the engine-text checks over `descriptions`, the dump's text per tool. */
export const engineTextTests = (descriptions: Record<string, string>): void => {
  describe('trims against the engine (local dump)', () => {
    for (const [tool, cuts] of Object.entries(TRIMS)) {
      test(`${tool}: every cut applies to the engine's text, it gets shorter, and the rules stay`, solo('lean-gate'), () => {
        const text = descriptions[tool] ?? ''
        const trimmed = applyCuts(text, cuts, fingerprint)
        expect(trimmed.missed).toEqual([])
        expect(trimmed.applied).toBe(cuts.length)
        expect(trimmed.text.length).toBeLessThan(text.length * 0.9)
        for (const phrase of KEPT[tool] ?? []) expect(trimmed.text).toContain(phrase)
      })
    }

    test('a cut whose span changed is left out, and the rest still apply', solo('lean-gate'), () => {
      const cuts = TRIMS.PowerShell ?? []
      const git = cuts.find(cut => cut.start.includes('git'))
      const text = (descriptions.PowerShell ?? '').replace('  - For git commands:', '  - For git commands:\n    - A new rule.')
      const trimmed = applyCuts(text, cuts, fingerprint)
      expect(trimmed.missed).toEqual([git?.start])
      expect(trimmed.text).toContain('A new rule.')
      expect(trimmed.applied).toBe(cuts.length - 1)
    })

    const powershell = {
      tool: 'PowerShell',
      description: descriptions.PowerShell ?? '',
      provider: { plugin: 'engine', tier: 'core' as const },
    }

    test('trims are off until turned on, start with the next session, and a reload answers as the session began', solo('lean-gate'), async ($, on) => {
      let session = 'sess-1'
      world(on, { session: () => session })
      await $.session.start(START)
      expect((await $.tool.describe(powershell)).description).toBe(powershell.description)
      expect((await $.command.run(lean('list'))).text).toMatch(/full\s+trim:builtins\s+1 tool\s+~/)

      const ran = await $.command.run(lean('trim all'))
      expect(ran.text).toContain('Built-in tool descriptions, trimmed on everywhere. From the next session')
      await $.session.start(START)
      expect((await $.tool.describe(powershell)).description).toBe(powershell.description)

      session = 'sess-2'
      await $.session.start(START)
      const trimmed = (await $.tool.describe(powershell)).description
      expect(trimmed.length).toBeLessThan(powershell.description.length)
      expect(trimmed).toContain('No needless `Start-Sleep`')
      expect((await $.command.run(lean('list'))).text).toContain('1 description trimmed')
      // /reload-plugins after /lean untrim: the session keeps what it was sent.
      await $.command.run(lean('untrim all'))
      await $.session.start(START)
      expect((await $.tool.describe(powershell)).description).toBe(trimmed)
    })

    test('one tool trimmed in one repo', solo('lean-gate'), async ($, on) => {
      let session = 'sess-1'
      world(on, { session: () => session })
      await $.session.start(START)
      expect((await $.command.run(lean('trim powershell'))).text).toContain('PowerShell description, trimmed on in this repo.')
      session = 'sess-2'
      await $.session.start(START)
      expect((await $.tool.describe(powershell)).description.length).toBeLessThan(powershell.description.length)
    })
  })
}

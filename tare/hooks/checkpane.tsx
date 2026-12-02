// /tare check's pane: Show brings a surface up (its feature's demo, or its real command), OK or Wrong records what
// the person saw on the surface they pressed it on. Results live in $.state for the pane and in $.store as
// `checkResults`, so a sitting spans sessions; Write results saves a Markdown report and hands it to Claude with the
// next prompt. Always available, whatever the level: a feature that is off says so on its heading.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { CHECK_FEATURES, CHECK_PANE, CHECKS, asResults, headingText, markOf, reportText } from './check'
import type { Check, CheckResult } from './check'
import { answerBoard } from './features/board/index'
import { answerHandoff } from './features/handoff/index'
import { answerInbox } from './features/inbox-batcher/index'
import { answerLean } from './features/lean-gate/index'
import { answerRadar } from './features/radar/index'
import { answerSdd } from './features/sdd/index'
import { answerSessions } from './features/sessions/index'
import { answerSnapback } from './features/shadow-undo/index'
import { answerTiering } from './features/tiering-guard/index'
import { answerMeter } from './features/usage-meter/index'
import { configDir } from './shared/paths'

type Engine = EngineInterface

const resultsAtom = atom({ plugin: 'tare', key: 'checkResults' } as const, {} as Record<string, Record<string, CheckResult>>)

/** The store key the results are kept under across sessions. */
export const RESULTS_KEY = 'checkResults'

/** The written results, for the model beside the next prompt; taken once. */
let note: string | null = null

/** The note for the next prompt, once: undefined when there is none. */
export const takeCheckNote = (): string | undefined => {
  const n = note
  note = null
  return n ?? undefined
}

export async function loadCheckResults($: Engine): Promise<void> {
  const kept = asResults(await $.store.get(RESULTS_KEY))
  await update($, resultsAtom, () => kept)
}

export async function openCheckPane($: Engine): Promise<void> {
  // One row per check, a heading per feature, the hints, the heading and the buttons.
  await $.ui.open({ id: CHECK_PANE, title: 'tare check', rows: CHECKS.length + CHECK_FEATURES.length + 8 })
}

async function record($: Engine, id: string, verdict: CheckResult['verdict'], surface: string): Promise<void> {
  const at = await $.clock.now()
  const next = await update($, resultsAtom, r => ({ ...r, [id]: { ...r[id], [surface]: { verdict, surface, at } } }))
  await $.store.set(RESULTS_KEY, next)
}

/**
 * What tare's own `/command args` answers, by the feature's own function; undefined for a command with no row.
 * Not `$.command.run`: called from a pane button it skips every command.run hook of tare's, and the engine answers
 * "tare registered /X but no command.run hook answered it" (terminal and desktop, CLI 2.1.334). A command with a
 * Show row is added here.
 */
async function answerOwn($: Engine, command: string, args: string): Promise<{ text?: string } | undefined> {
  const e = { args }
  if (command === 'meter') return answerMeter($, e)
  if (command === 'lean') return answerLean($, e)
  if (command === 'tiering') return answerTiering($, e)
  if (command === 'sessions') return answerSessions($, e)
  if (command === 'radar') return answerRadar($, e)
  if (command === 'snapback') return answerSnapback($, e)
  if (command === 'handoff') return answerHandoff($, e)
  if (command === 'inbox') return answerInbox($, e)
  if (command === 'board') return answerBoard($, e)
  if (command === 'sdd') return answerSdd($, e)
  return undefined
}

async function show($: Engine, c: Check): Promise<void> {
  if (c.how.kind === 'look') return
  const typed = `/${c.command} ${c.how.args}`.trimEnd()
  try {
    const answer = await answerOwn($, c.command, c.how.args)
    if (answer === undefined) {
      $.ui.toast(`${typed} did not run: the check pane has no way to run /${c.command}.`)
      return
    }
    // A typed command prints its answer in the transcript; here its first line is the toast.
    const line = (answer.text ?? '').split('\n')[0] ?? ''
    if (line !== '') $.ui.toast(`/${c.command}: ${line}`)
  } catch (err) {
    $.ui.toast(`${typed} did not run: ${String(err)}`)
  }
}

/** Writes the report under `<config>/tare/` and keeps it for the next prompt; resolves the path. */
export async function writeCheckResults($: Engine, on: readonly string[]): Promise<string> {
  const now = await $.clock.now()
  const text = reportText(await read($, resultsAtom), on, now)
  const path = `${await configDir($)}/tare/checks-${new Date(now).toISOString().slice(0, 10)}.md`
  await $.fs.write(path, `${text}\n`)
  note = `tare check: the user's surface check results, written to ${path}:\n\n${text}`
  return path
}

export async function clearCheckResults($: Engine): Promise<void> {
  await update($, resultsAtom, () => ({}))
  await $.store.set(RESULTS_KEY, {})
}

/** The pane's tree. `isOn` says which features are on in this load (a row of an off feature has no Show). */
export async function drawCheckPane($: Engine, e: RenderInput<'Pane'>, isOn: (feature: string) => boolean, onList: readonly string[]) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const results = await read($, resultsAtom)
  const surface = e.surface

  return (
    <Box flexDirection="column">
      <Text weight="bold" wrap="truncate">
        {headingText(results, surface)}
      </Text>
      {CHECK_FEATURES.map(feature => {
        const featureOn = isOn(feature)
        return (
          <Box key={`group-${feature}`} flexDirection="column">
            <Text weight="bold" wrap="truncate">
              {feature}
              {featureOn ? '' : ' · off at this level: /tare level, or set it on in /config'}
            </Text>
            {CHECKS.filter(c => c.feature === feature).map(c => (
              <Box key={`row-${c.id}`} flexDirection="column">
                <Box flexDirection="row" gap={1}>
                  <Text wrap="truncate">
                    {markOf(results, c.id, surface)} {c.label}
                  </Text>
                  {c.how.kind !== 'look' && featureOn && <Button key={`show:${c.id}`} label="Show" plain onPress={() => void show($, c)} />}
                  <Button key={`ok:${c.id}`} label="OK" plain onPress={p => void record($, c.id, 'ok', p.surface)} />
                  <Button key={`wrong:${c.id}`} label="Wrong" plain onPress={p => void record($, c.id, 'wrong', p.surface)} />
                </Box>
                {c.how.kind === 'look' && (
                  <Text dimColor wrap="wrap">
                    {'  '}
                    {c.how.hint}
                  </Text>
                )}
              </Box>
            ))}
          </Box>
        )
      })}
      <Text dimColor wrap="wrap">
        Wrong: tell Claude what you saw. Write results saves them and hands them to Claude with your next prompt.
      </Text>
      <Box flexDirection="row" gap={1}>
        <Button
          key="write"
          label="Write results"
          onPress={() =>
            void writeCheckResults($, onList).then(
              path => $.ui.toast(`results written to ${path}.`),
              err => $.ui.toast(`results not written: ${String(err)}`),
            )
          }
        />
        <Button key="clear" label="Clear" plain onPress={() => void clearCheckResults($)} />
        <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: CHECK_PANE })} />
      </Box>
    </Box>
  )
}

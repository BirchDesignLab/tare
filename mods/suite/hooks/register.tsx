import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Result } from '../types'
import { CHECKS, PLUGINS, type Check } from './catalog'
import { headingText, markOf, reportText, type Results } from './report'

const PANE = 'suite-check'
const TITLE = 'Suite check'

const resultsAtom = atom({ plugin: 'suite', key: 'results' } as const, {} as Results)
const loadedAtom = atom({ plugin: 'suite', key: 'loaded' } as const, [] as string[])

type Config = { resultsDir: string }

let cfg: Config = { resultsDir: '' }
/** The written results, for the model beside the next prompt. */
let note: string | null = null

const log = ($: EngineInterface, text: string): void => $.ui.log(`suite: ${text}`, { to: 'debug' })

const slash = (p: string): string => p.replace(/\\/g, '/')

const configDir = async ($: EngineInterface): Promise<string> => {
  const own = await $.env.get('CLAUDE_CONFIG_DIR')
  if (own !== undefined && own !== '') return own
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'
  return `${home}/.claude`
}

const asResults = (v: unknown): Results => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Results) : {})

/** Which of the suite's plugins have their command listed now (a plugin lean-gate keeps off has none). */
const refreshLoaded = async ($: EngineInterface): Promise<string[]> => {
  const names = new Set((await $.command.list()).map(c => c.name))
  const loaded = PLUGINS.filter(p => CHECKS.some(c => c.plugin === p && names.has(c.command)))
  await update($, loadedAtom, () => loaded)
  return loaded
}

const openPane = async ($: EngineInterface): Promise<void> => {
  await refreshLoaded($)
  // One row per check, a heading per plugin, the hints, the heading and the buttons.
  await $.ui.open({ id: PANE, title: TITLE, rows: CHECKS.length + PLUGINS.length + 8 })
}

const record = async ($: EngineInterface, id: string, verdict: Result['verdict'], surface: string): Promise<void> => {
  const at = await $.clock.now()
  const next = await update($, resultsAtom, r => ({ ...r, [id]: { ...r[id], [surface]: { verdict, surface, at } } }))
  await $.store.set('results', next)
}

const show = async ($: EngineInterface, c: Check): Promise<void> => {
  if (c.how.kind === 'look') return
  try {
    await $.command.run({ command: c.command, args: c.how.args })
  } catch (err) {
    $.ui.toast(`/${c.command} ${c.how.args} did not run: ${String(err)}`)
  }
}

const writeResults = async ($: EngineInterface): Promise<string> => {
  const now = await $.clock.now()
  const text = reportText(await read($, resultsAtom), await refreshLoaded($), now)
  const dir = slash(cfg.resultsDir === '' ? `${await configDir($)}/suite` : cfg.resultsDir)
  const path = `${dir}/checks-${new Date(now).toISOString().slice(0, 10)}.md`
  await $.fs.write(path, `${text}\n`)
  note = `suite: the user's surface check results, written to ${path}:\n\n${text}`
  return path
}

const clearResults = async ($: EngineInterface): Promise<void> => {
  await update($, resultsAtom, () => ({}))
  await $.store.set('results', {})
}

export const register: Register = (on, options) => {
  cfg = { resultsDir: typeof options.resultsDir === 'string' ? options.resultsDir : '' }
  note = null

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    try {
      await $.command.register({
        name: 'suite',
        description: 'Suite check: a pane that shows each surface of the suite on demand and records what you saw',
        argumentHint: '[demo | results | clear]',
      })
      const kept = asResults(await $.store.get('results'))
      await update($, resultsAtom, () => kept)
    } catch (err) {
      log($, `start: ${String(err)}`)
    }
    return started
  })

  on('command.run', { command: 'suite' }, async ($, e) => {
    const sub = e.args.trim().toLowerCase()
    if (sub === 'results') {
      const path = await writeResults($)
      return { text: `results written to ${path}; Claude reads them with your next prompt.` }
    }
    if (sub === 'clear') {
      await clearResults($)
      return { text: 'results cleared.' }
    }
    if (sub !== '' && sub !== 'demo' && sub !== 'check')
      return { text: '/suite (or /suite demo) opens the check pane; /suite results writes what you recorded; /suite clear starts over.' }
    await openPane($)
    return { text: 'check pane open: Show brings each surface up, then OK or Wrong.' }
  }).catch(() => ({ text: 'the command failed; see the debug log.' }))

  on('prompt.submit', async ($, e, next) => {
    if (note === null || e.command !== undefined) return next(e)
    const context = [...(e.context ?? []), note]
    note = null
    return next({ ...e, context })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const results = await read($, resultsAtom)
    const loaded = await read($, loadedAtom)
    const surface = e.surface

    return (
      <Box flexDirection="column">
        <Text weight="bold" wrap="truncate">
          {headingText(results, surface)}
        </Text>
        {PLUGINS.map(plugin => {
          const isLoaded = loaded.includes(plugin)
          return (
            <Box key={`group-${plugin}`} flexDirection="column">
              <Text weight="bold" wrap="truncate">
                {plugin}
                {isLoaded ? '' : ` · not loaded: /lean on ${plugin} all, then /reload-plugins`}
              </Text>
              {CHECKS.filter(c => c.plugin === plugin).map(c => (
                <Box key={`row-${c.id}`} flexDirection="column">
                  <Box flexDirection="row" gap={1}>
                    <Text wrap="truncate">
                      {markOf(results, c.id, surface)} {c.label}
                    </Text>
                    {c.how.kind !== 'look' && isLoaded && (
                      <Button key={`show:${c.id}`} label="Show" plain onPress={() => void show($, c)} />
                    )}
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
              void writeResults($).then(
                path => $.ui.toast(`results written to ${path}.`),
                err => $.ui.toast(`results not written: ${String(err)}`),
              )
            }
          />
          <Button key="refresh" label="Refresh" plain onPress={() => void refreshLoaded($)} />
          <Button key="clear" label="Clear" plain onPress={() => void clearResults($)} />
          <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
        </Box>
      </Box>
    )
  })
}

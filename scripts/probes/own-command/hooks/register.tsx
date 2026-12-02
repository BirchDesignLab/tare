import type { Register } from 'claude-code'

// Can a mod run a slash command it registered itself, from its own code? And does it matter where the call is made:
// a hook registered before the command's hook, one registered after it, or a pane button's onPress?
// Why it exists: /tare check's Show ran tare's commands with $.command.run and every one came back
// "tare registered /X but no command.run hook answered it" (desktop, 1.3.3), while the same commands typed worked.
// Live: at the first turn it calls $.command.run and $.prompt.submit and writes what each came to, and every run of
// its own command.run hook, to OWN_COMMAND_PROBE_OUT (run ../own-command.mjs). By hand: claude --plugin-dir <this
// folder>, /ownpane, press go. tests/own.test.tsx shows what the test harness does with the same calls: every one goes
// to the test's own command.run answer, a hook's too, so the harness cannot tell these cases apart.
// Found 2026-12-01, CLI 2.1.334, headless: from the turn.start hook $.command.run reached the hook and answered;
// $.prompt.submit of "/ownprobe" was refused ("a text beginning with / would run a command as the user").

const lines: string[] = []
let tried = false

export const register: Register = on => {
  on('command.run', { command: 'kickearly' }, async ($, e) => $.command.run({ command: 'ownprobe', args: 'from-early-hook' })).catch(($, e, next, err) => ({ text: `early hook failed: ${String(err)}` }))

  on('ui.render', { component: 'Pane', requestId: 'own-early' }, async ($, e) => {
    const { Box, Button } = $.ui.resolve(e)
    return (
      <Box>
        <Button key="go" label="go" onPress={() => void $.command.run({ command: 'ownprobe', args: 'from-early-button' }).then(r => $.ui.toast(`early button: ${r.text}`))} />
      </Box>
    )
  })

  on('session.start', {}, async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'ownprobe', description: 'own-command probe: says it answered' })
    await $.command.register({ name: 'ownpane', description: 'own-command probe: opens the panes whose buttons run /ownprobe' })
    await $.command.register({ name: 'kickearly', description: 'own-command probe: runs /ownprobe from a hook registered before its hook' })
    await $.command.register({ name: 'kicklate', description: 'own-command probe: runs /ownprobe from a hook registered after its hook' })
    return started
  })

  on('command.run', { command: 'ownprobe' }, async ($, e) => {
    lines.push(`hook ran: args "${e.args}", origin ${JSON.stringify(e.origin)}`)
    const out = await $.env.get('OWN_COMMAND_PROBE_OUT')
    if (out !== undefined) await $.fs.write(out, lines.join('\n'))
    return { text: `ownprobe answered ${e.args}` }
  })

  // By hand, in a terminal or the desktop app: /ownpane, then press go in each pane; a toast says what answered.
  on('command.run', { command: 'ownpane' }, async ($, e) => {
    await $.ui.open({ id: 'own-late', title: 'own-command: button', rows: 3 })
    await $.ui.open({ id: 'own-timer', title: 'own-command: button, by a timer', rows: 3 })
    return { text: 'two panes open: press go in each.' }
  })

  on('command.run', { command: 'kicklate' }, async ($, e) => $.command.run({ command: 'ownprobe', args: 'from-late-hook' }))

  on('ui.render', { component: 'Pane', requestId: 'own-late' }, async ($, e) => {
    const { Box, Button } = $.ui.resolve(e)
    return (
      <Box>
        <Button key="go" label="go" onPress={() => void $.command.run({ command: 'ownprobe', args: 'from-late-button' }).then(r => $.ui.toast(`late button: ${r.text}`))} />
      </Box>
    )
  })

  // The same call from a button, put off to a timer: does the callback's call reach the hook?
  on('ui.render', { component: 'Pane', requestId: 'own-timer' }, async ($, e) => {
    const { Box, Button } = $.ui.resolve(e)
    return (
      <Box>
        <Button
          key="go"
          label="go"
          onPress={() => {
            $.clock.after(0, () => void $.command.run({ command: 'ownprobe', args: 'from-button-timer' }).then(r => $.ui.toast(`timer button: ${r.text}`)))
          }}
        />
      </Box>
    )
  })

  on('turn.start', {}, async ($, e, next) => {
    const started = await next(e)
    const out = await $.env.get('OWN_COMMAND_PROBE_OUT')
    if (tried || e.agentId !== undefined || out === undefined) return started
    tried = true
    try {
      const r = await $.command.run({ command: 'ownprobe', args: 'via-command-run' })
      lines.push(`$.command.run resolved: ${JSON.stringify(r)}`)
    } catch (err) {
      lines.push(`$.command.run threw: ${String(err)}`)
    }
    await $.fs.write(out, lines.join('\n'))
    try {
      const r = await $.prompt.submit({ text: '/ownprobe via-prompt-submit' })
      lines.push(`$.prompt.submit resolved: ${JSON.stringify(r)}`)
    } catch (err) {
      lines.push(`$.prompt.submit threw: ${String(err)}`)
    }
    await $.fs.write(out, lines.join('\n'))
    return started
  })
}

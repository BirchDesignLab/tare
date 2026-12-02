// lean-gate's tests: tare mounted with lean-gate on and every other feature off. tare's own features follow its level,
// not lean-gate's lists; fleet.test.tsx covers the fleet skills and tare's own extensions.

import { describe, expect, test } from 'claude-code/testing'

import {
  DEFAULTS_VERSION,
  agentGroup,
  effective,
  enabledKeys,
  filterInstructions,
  filterSkillListing,
  filterToolNames,
  fingerprint,
  hookEvents,
  hookOwner,
  idLabel,
  instructionsName,
  mcpGroup,
  modGroup,
  DEFAULT_ON,
  migrateDefaults,
  parseOnList,
  withDeferredNames,
  skillGroup,
  withKey,
  mergeLate,
} from '../../hooks/features/lean-gate/policy'
import { TRIMS, applyCuts } from '../../hooks/features/lean-gate/trims'
import { also, solo } from '../solo'
import {
  ARTIFACT,
  BAND,
  CAVEMAN_AGENT,
  CAVEMAN_MANIFEST,
  CAVEMAN_START,
  CLOUDFLARE,
  COMMANDS,
  DEFERRED,
  DESKTOP_INSTRUCTIONS,
  EXPLORE,
  GMAIL_TOOL,
  INSTRUCTIONS,
  PANE_PROPS,
  SKILLS,
  START,
  SUPERPOWERS_START,
  TYPED,
  lean,
  logs,
  toasts,
  world,
} from './world'

describe('policy', () => {
  test("MCP servers group by connector or plugin; the app's own are never gated", solo('lean-gate'), () => {
    expect(mcpGroup('claude_ai_Gmail', { plugin: 'mcp:claude.ai Gmail', tier: 'user' })).toBe('mcp:claude_ai_Gmail')
    expect(mcpGroup('claude.ai Gmail')).toBe('mcp:claude_ai_Gmail')
    expect(mcpGroup('plugin_pdf-viewer_pdf', { plugin: 'pdf-viewer@synced', tier: 'user' })).toBe('plugin:pdf-viewer')
    expect(mcpGroup('plugin:engineering:datadog')).toBe('plugin:engineering')
    expect(mcpGroup('ccd_turn')).toBeNull()
    expect(mcpGroup('Claude_Browser')).toBeNull()
    expect(mcpGroup('acme', { plugin: 'mcp:acme', tier: 'prepend' })).toBeNull()
  })

  test('skills: built-in ones stay; plugin, claude.ai and own skills group', solo('lean-gate'), () => {
    expect(skillGroup('update-config', COMMANDS[2])).toBeNull()
    expect(skillGroup('caveman:caveman-commit', COMMANDS[1])).toBe('plugin:caveman')
    expect(skillGroup('wrangler', COMMANDS[0])).toBe('skills:user')
    expect(skillGroup('anthropic-skills:docx', undefined)).toBe('skills:claude.ai')
    expect(skillGroup('mystery', undefined)).toBeNull()
  })

  test('agents and mods: built-in and managed stay; plugin and own ones group', solo('lean-gate'), () => {
    expect(agentGroup(EXPLORE)).toBeNull()
    expect(agentGroup(CAVEMAN_AGENT)).toBe('plugin:caveman')
    expect(agentGroup({ agent: 'mine', source: 'userSettings', provider: { plugin: 'engine', tier: 'core' } })).toBe('agents:user')
    expect(modGroup({ name: 'other', tier: 'user' })).toBe('mod:other')
    expect(modGroup({ name: 'plugin-authoring', tier: 'builtin' })).toBeNull()
  })

  test('the skill listing loses what is off and keeps the rest', solo('lean-gate'), () => {
    const out = filterSkillListing(SKILLS, name => name === 'update-config')
    expect(out.text).toBe(
      ['The following skills are available for use with the Skill tool:', '', '- update-config: Configure the harness.'].join('\n'),
    )
    expect([...out.dropped.keys()]).toEqual(['wrangler', 'caveman:caveman-commit', 'anthropic-skills:docx'])
    expect(filterSkillListing('no entries here', () => false).text).toBe('no entries here')
  })

  test('the deferred-tools notice loses off tools, and an emptied sign-in list takes its advice along', solo('lean-gate'), () => {
    const out = filterToolNames(DEFERRED, (name, isServer) => !isServer && !name.includes('claude_ai'))
    expect(out.text).toBe(
      [
        'The following deferred tools are now available via ToolSearch. Use ToolSearch to load them:',
        'Monitor',
        'mcp__ccd_turn__wrap_up',
      ].join('\n'),
    )
    expect(out.dropped).toEqual([
      'mcp__claude_ai_Claude_Docs__batch',
      'mcp__claude_ai_Gmail__search_threads',
      'plugin:engineering:datadog',
    ])
  })

  test("MCP instructions lose an off server's section", solo('lean-gate'), () => {
    const out = filterInstructions(INSTRUCTIONS, server => server === 'computer-use')
    expect(out.text).not.toContain('Claude Docs')
    expect(out.text).toContain('## computer-use')
    expect(out.dropped.get('claude.ai Claude Docs')).toContain('make a doc only when asked')
    expect(filterInstructions(INSTRUCTIONS, () => false).text).toBeNull()
  })

  test("a heading inside a server's own instructions stays with that server", solo('lean-gate'), () => {
    const known = new Set([CLOUDFLARE, 'computer-use'])
    const out = filterInstructions(DESKTOP_INSTRUCTIONS, server => server === 'computer-use', name => known.has(name))
    expect([...out.dropped.keys()]).toEqual([CLOUDFLARE])
    expect(out.dropped.get(CLOUDFLARE)).toContain('## Your Cloudflare accounts')
    expect(out.text).toBe(
      [
        '# MCP Server Instructions',
        '',
        'The following MCP servers have provided instructions for how to use their tools and resources:',
        '',
        '## computer-use',
        'Screenshots first.',
      ].join('\n'),
    )
  })

  test('a connector named by an id is labelled from its instructions, else from its tools', solo('lean-gate'), () => {
    expect(instructionsName('## 1a2b3c4d-0000-4000-8000-000000000000\nClaude Docs: living docs you create.')).toBe('Claude Docs')
    expect(instructionsName(`## ${CLOUDFLARE}\nDEPRECATED: This Workers Bindings MCP server is deprecated.`)).toBe(
      'Workers Bindings',
    )
    expect(instructionsName('## computer-use\nScreenshots first.')).toBeNull()
    const tools = ['read', 'query', 'create', 'delete'].map(name => `mcp__${CLOUDFLARE}__${name}`)
    expect(idLabel(CLOUDFLARE, tools)).toBe('MCP ba367d0a (read, query, create, …)')
    expect(idLabel(CLOUDFLARE, [])).toBe('MCP ba367d0a')
  })

  test('the on-list moves a key between everywhere, this repo and off', solo('lean-gate'), () => {
    const empty = { global: [], repos: {}, off: { global: [], repos: {} } }
    const here = withKey(empty, 'plugin:caveman', 'repo', 'C:/git/demo')
    expect(here).toEqual({ ...empty, repos: { 'C:/git/demo': ['plugin:caveman'] } })
    const everywhere = withKey(here, 'plugin:caveman', 'global', 'C:/git/demo')
    expect(everywhere).toEqual({ ...empty, global: ['plugin:caveman'] })
    expect(withKey(everywhere, 'plugin:caveman', 'off', 'C:/git/demo')).toEqual(empty)
  })

  test('off here though on everywhere; a built-in tool is in front until deferred', solo('lean-gate'), () => {
    const empty = { global: [], repos: {}, off: { global: [], repos: {} } }
    const everywhere = withKey(empty, 'plugin:caveman', 'global', 'C:/git/demo')
    const offHere = withKey(everywhere, 'plugin:caveman', 'off-repo', 'C:/git/demo')
    expect(offHere.global).toEqual(['plugin:caveman'])
    expect(effective(offHere, 'C:/git/demo', 'plugin:caveman')).toBe('off-repo')
    expect(effective(offHere, 'C:/git/other', 'plugin:caveman')).toBe('global')
    const caveman = (keys: Set<string>) => [...keys].filter(key => key.includes('caveman'))
    expect(caveman(enabledKeys(offHere, 'C:/git/demo'))).toEqual([])
    expect(caveman(enabledKeys(offHere, 'C:/git/other'))).toEqual(['plugin:caveman'])

    expect(effective(empty, 'C:/git/demo', 'tool:Artifact')).toBe('global')
    const deferred = withKey(empty, 'tool:Artifact', 'off', 'C:/git/demo')
    expect(deferred.off.global).toEqual(['tool:Artifact'])
    expect(effective(deferred, 'C:/git/demo', 'tool:Artifact')).toBe('off')
    const frontHere = withKey(deferred, 'tool:Artifact', 'repo', 'C:/git/demo')
    expect(effective(frontHere, 'C:/git/demo', 'tool:Artifact')).toBe('repo')
    // Fronted everywhere on purpose keeps the word: for a tool the engine defers itself, it means in front.
    expect(withKey(deferred, 'tool:Artifact', 'global', 'C:/git/demo')).toEqual({ ...empty, global: ['tool:Artifact'] })
    expect(parseOnList({ global: ['mod:usage-meter'], repos: {} })).toEqual({ ...empty, global: ['mod:usage-meter'] })
  })

  test("a hook context goes to the plugin it names, among the plugins hooked on that event", solo('lean-gate'), () => {
    expect(hookEvents(CAVEMAN_MANIFEST.hooks)).toEqual(['SessionStart', 'UserPromptSubmit'])
    expect(hookEvents({ hooks: { SessionStart: [{ hooks: [] }] } })).toEqual(['SessionStart'])
    expect(hookEvents({ modules: ['./register.tsx'] })).toEqual([])
    const owners = [
      { plugin: 'caveman', events: ['SessionStart', 'UserPromptSubmit'] },
      { plugin: 'superpowers', events: ['SessionStart'] },
    ]
    expect(hookOwner('CAVEMAN MODE ACTIVE — level: full', 'SessionStart', owners, false)).toBe('caveman')
    expect(hookOwner("the 'superpowers:using-superpowers' skill", 'SessionStart', owners, false)).toBe('superpowers')
    expect(hookOwner('Lint passed.', 'SessionStart', owners, false)).toBeNull()
    expect(hookOwner('Be terse.', 'UserPromptSubmit', owners, false)).toBe('caveman')
    // The person's own settings hook may have written it.
    expect(hookOwner('Be terse.', 'UserPromptSubmit', owners, true)).toBeNull()
    expect(withDeferredNames('Intro:\nRead', ['Artifact'])).toBe(
      'Intro:\nRead\n\nThe following deferred tools are now available via ToolSearch. Use ToolSearch to load them:\nArtifact',
    )
    expect(withDeferredNames(DEFERRED, ['Monitor'])).toBe(DEFERRED)
    expect(fingerprint('abc')).toBe(fingerprint('abc'))
    expect(fingerprint('abc')).not.toBe(fingerprint('abd'))
  })
})

test('off until turned on: an MCP call and a plugin skill are refused, a plugin agent is not offered', solo('lean-gate'), async ($, on) => {
  const statuses = world(on)
  await $.session.start(START)
  // The engine names the plugin in front of the entry.
  expect(statuses.at(-1)).toBe('3 off')
  expect((await $.tool.describe(GMAIL_TOOL)).isDeferred).toBe(true)

  const call = await $.tool.call({ tool: 'mcp__claude_ai_Gmail__search_threads', query: 'invoices' })
  expect(JSON.stringify(call)).toContain('/lean on mcp:claude_ai_Gmail')
  const skill = await $.tool.call({ tool: 'Skill', skill: 'caveman:caveman-commit' })
  expect(JSON.stringify(skill)).toContain('/lean on plugin:caveman')
  const builtin = await $.tool.call({ tool: 'Skill', skill: 'update-config' })
  expect(JSON.stringify(builtin)).not.toContain('lean-gate')

  expect((await $.agent.offer(CAVEMAN_AGENT)).isOffered).toBe(false)
  expect((await $.agent.offer(EXPLORE)).isOffered).toBe(true)

  const listing = await $.prompt.attachment({ type: 'skill_listing', text: SKILLS, origin: { kind: 'engine' } })
  expect(listing.text).toContain('- update-config')
  expect(listing.text).not.toContain('wrangler')
  expect(listing.text).not.toContain('caveman')
})

test('turned on mid-session: the agent is offered and the model is told beside the next prompt', solo('lean-gate'), async ($, on) => {
  world(on)
  await $.session.start(START)
  await $.agent.offer(CAVEMAN_AGENT)

  const ran = await $.command.run(lean('on caveman all'))
  expect(ran.text).toContain('on everywhere')
  expect((await $.agent.offer(CAVEMAN_AGENT)).isOffered).toBe(true)

  const sent = await $.prompt.submit({ text: 'tidy this file', ...TYPED })
  expect(sent.context?.join('\n')).toContain('Now on: caveman (plugin) (plugin:caveman)')
  expect(sent.context?.join('\n')).toContain('Agent type caveman:cavecrew-builder')
  const again = await $.prompt.submit({ text: 'and the next', ...TYPED })
  expect(again.context).toBeUndefined()

  const listed = await $.command.run(lean('list'))
  expect(listed.text).toContain('plugin:caveman')
})

test('joined mid-session: listings stay as sent, what is off is still refused, and the model is told once', solo('lean-gate'), async ($, on) => {
  const statuses = world(on, { turns: 4 })
  await $.session.start(START)
  expect(statuses.at(-1)).toBe('3 off · prompt trimmed from next session')

  const listing = await $.prompt.attachment({ type: 'skill_listing', text: SKILLS, origin: { kind: 'engine' } })
  expect(listing.text).toBe(SKILLS)
  expect((await $.tool.describe(GMAIL_TOOL)).isDeferred).toBeUndefined()
  const skill = await $.tool.call({ tool: 'Skill', skill: 'caveman:caveman-commit' })
  expect(JSON.stringify(skill)).toContain('/lean on plugin:caveman')
  expect((await $.agent.offer(CAVEMAN_AGENT)).isOffered).toBe(false)

  const sent = await $.prompt.submit({ text: 'go on', ...TYPED })
  const told = sent.context?.join('\n') ?? ''
  expect(told).toContain('lean-gate joined this session after it began')
  expect(told).toContain('- caveman (plugin) (plugin:caveman)')
  expect(told).toContain('(mcp:claude_ai_Gmail)')
  const again = await $.prompt.submit({ text: 'and more', ...TYPED })
  expect(again.context).toBeUndefined()
})

test('a reload keeps the way the session began: one that trimmed from the start goes on trimming', solo('lean-gate'), async ($, on) => {
  let turns = 0
  world(on, { turns: () => turns })
  await $.session.start(START)
  turns = 6
  await $.session.start(START)

  const listing = await $.prompt.attachment({ type: 'skill_listing', text: SKILLS, origin: { kind: 'engine' } })
  expect(listing.text).not.toContain('wrangler')
  const sent = await $.prompt.submit({ text: 'next', ...TYPED })
  expect(sent.context).toBeUndefined()
})

test("lean-gate draws no band row: the session open shows nothing of it; what it keeps out is in the status segment and the Meter's list", solo('lean-gate'), async ($, on) => {
  world(on)
  // This hook stands for the engine and any mod beneath.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>beneath</Text>
  })
  await $.session.start(START)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /lean-gate:/ })).toBeUndefined()
    expect(await ui.find({ type: 'Button', key: 'lean-manage' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /beneath/ })).toBeDefined()
    await ui.unmount()
  }
})

test('/lean demo lists audit alone; off says cleared', solo('lean-gate'), async ($, on) => {
  world(on)
  await $.session.start(START)
  expect((await $.command.run(lean('demo off'))).text).toBe('demo cleared.')
  expect((await $.command.run(lean('demo'))).text).toBe('demo ids: audit. /lean demo off clears.')
  expect((await $.command.run(lean('demo nope'))).text).toBe('demo ids: audit. /lean demo off clears.')
  expect((await $.command.run(lean('demo band'))).text).toBe('demo ids: audit. /lean demo off clears.')
})

test('off here though on everywhere: refused and left out in this repo alone', solo('lean-gate'), async ($, on) => {
  world(on)
  await $.session.start(START)
  expect((await $.command.run(lean('on caveman all'))).text).toContain('on everywhere')
  const ran = await $.command.run(lean('off caveman'))
  expect(ran.text).toContain('caveman (plugin) off in this repo.')

  const skill = await $.tool.call({ tool: 'Skill', skill: 'caveman:caveman-commit' })
  expect(JSON.stringify(skill)).toContain('/lean on plugin:caveman')
  expect((await $.agent.offer(CAVEMAN_AGENT)).isOffered).toBe(false)
  expect((await $.command.run(lean('list'))).text).toMatch(/off here\s+plugin:caveman/)
})

test("a classic plugin's hook context goes with its group, and is told when the group is turned on", solo('lean-gate'), async ($, on) => {
  world(on)
  await $.session.start(START)
  const hook = (text: string, event = 'SessionStart') =>
    $.prompt.attachment({ type: 'hook_success', text, origin: { kind: 'hook', event } })

  expect((await hook(CAVEMAN_START)).text).toBeNull()
  expect((await hook(SUPERPOWERS_START)).text).toBeNull()
  // A text no installed plugin's hooks account for is the person's own: it stays.
  expect((await hook('Lint passed.', 'Stop')).text).toBe('Lint passed.')
  expect((await $.command.run(lean('list'))).text).toMatch(/off\s+plugin:superpowers\s+hook context/)

  await $.command.run(lean('on caveman all'))
  const sent = await $.prompt.submit({ text: 'go', ...TYPED })
  expect(sent.context?.join('\n')).toContain(`Its SessionStart hook context:\n${CAVEMAN_START}`)
  // From now on its per-prompt reminder goes through.
  const reminder = await $.prompt.attachment({
    type: 'hook_additional_context',
    text: 'CAVEMAN MODE ACTIVE (full).',
    origin: { kind: 'hook', event: 'UserPromptSubmit' },
  })
  expect(reminder.text).toBe('CAVEMAN MODE ACTIVE (full).')
})

test('a heavy built-in tool stays in front until deferred, and the deferral starts with the next session', solo('lean-gate'), async ($, on) => {
  let session = 'sess-1'
  world(on, { session: () => session })
  await $.session.start(START)
  expect((await $.tool.describe(ARTIFACT)).isDeferred).toBeUndefined()
  expect((await $.command.run(lean('list'))).text).toMatch(/front\s+tool:Artifact\s+built-in tool\s+~5\.4k/)

  const ran = await $.command.run(lean('defer Artifact all'))
  expect(ran.text).toContain('Artifact (built-in tool) deferred everywhere. From the next session')
  // A reload in this session answers as the session began.
  await $.session.start(START)
  expect((await $.tool.describe(ARTIFACT)).isDeferred).toBeUndefined()

  session = 'sess-2'
  await $.session.start(START)
  expect((await $.tool.describe(ARTIFACT)).isDeferred).toBe(true)
  const read = { tool: 'Read', description: 'Reads a file.', provider: { plugin: 'engine', tier: 'core' as const } }
  expect((await $.tool.describe(read)).isDeferred).toBeUndefined()
  // The engine names only what it deferred itself: the first notice also names Artifact, so the model can load it.
  const delta = () => $.prompt.attachment({ type: 'deferred_tools_delta', text: DEFERRED, origin: { kind: 'engine' } })
  expect((await delta()).text).toContain('mcp__ccd_turn__wrap_up\nArtifact')
  expect((await delta()).text).not.toContain('Artifact')
})

test('a reload changes no prompt: listings are answered as before, and held texts are still told', solo('lean-gate'), async ($, on) => {
  world(on)
  await $.session.start(START)
  const listing = () => $.prompt.attachment({ type: 'skill_listing', text: SKILLS, origin: { kind: 'engine' } })
  expect((await listing()).text).not.toContain('wrangler')

  await $.command.run(lean('on skills:user all'))
  // /reload-plugins: lean-gate loads again and the engine asks again for what the conversation holds.
  await $.session.start(START)
  expect((await listing()).text).not.toContain('wrangler')
  expect((await $.tool.describe(GMAIL_TOOL)).isDeferred).toBe(true)

  const sent = await $.prompt.submit({ text: 'use wrangler', ...TYPED })
  const told = sent.context?.join('\n') ?? ''
  expect(told).toContain('Now on: Your skills (skills:user)')
  expect(told).toContain('Skill wrangler: Run Wrangler CLI commands.')
  // A new listing, past what the conversation held, is answered by the list as it stands.
  expect((await listing()).text).toContain('wrangler')
})

test('loaded into a conversation lean-gate v0.1 began: hook contexts and built-in tools stay as sent', solo('lean-gate'), async ($, on) => {
  world(on, { turns: 3 })
  // v0.1 left its view in the session's state, and no answers: the first read of the view finds it.
  let isFirstViewRead = true
  on('state.get', (_, e, next) => {
    if (e.key !== 'view' || !isFirstViewRead) return next(e)
    isFirstViewRead = false
    const view = { repoRoot: null, groups: [], offCount: 0, offChars: 0, isEstimate: false, isLate: false }

    return { value: { value: view, version: 1 } }
  })
  await $.session.start(START)
  await $.command.run(lean('defer Artifact all'))
  expect((await $.tool.describe(ARTIFACT)).isDeferred).toBeUndefined()
  const hook = await $.prompt.attachment({ type: 'hook_success', text: CAVEMAN_START, origin: { kind: 'hook', event: 'SessionStart' } })
  expect(hook.text).toBe(CAVEMAN_START)
  // What v0.1 trimmed it goes on trimming.
  const listing = await $.prompt.attachment({ type: 'skill_listing', text: SKILLS, origin: { kind: 'engine' } })
  expect(listing.text).not.toContain('wrangler')
})

test('the pane offers off here for a group on everywhere, and defer for a heavy built-in tool', solo('lean-gate'), async ($, on) => {
  world(on)
  await $.session.start(START)
  await $.command.run(lean('on caveman all'))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'tare', surface, component: 'Pane', requestId: 'lean-gate', props: PANE_PROPS })
    expect((await ui.find({ type: 'Button', key: 'offhere-plugin:caveman' }))?.props.label).toBe('Off here')
    expect((await ui.find({ type: 'Button', key: 'offhere-tool:Artifact' }))?.props.label).toBe('Defer here')
    expect(await ui.find({ type: 'Button', key: 'all-plugin:caveman' })).toBeUndefined()
    await ui.unmount()
  }
})

test("before the first listing, last session's groups count too, and deferred built-ins are named apart", solo('lean-gate'), async ($, on) => {
  world(on, { store: { 'last:C:/git/demo': [{ key: 'mcp:claude_ai_Slack', label: 'Slack (MCP)', chars: 4000 }] } })
  await $.session.start(START)
  await $.command.run(lean('defer Artifact'))
  const ui = await $.ui.mount({ plugin: 'tare', surface: 'terminal', component: 'Pane', requestId: 'lean-gate', props: PANE_PROPS })
  const head = (await ui.find({ type: 'Text', text: /off/ }))?.text ?? ''
  expect(head).toMatch(/^\d+ extensions off, 1 built-in tool deferred, about [\d.]+k tokens a call kept out \(last session\)\.$/)
  expect((await ui.find({ type: 'Text', text: /Slack/ }))?.text).toBe('off · Slack (MCP) · last session · ~1.0k')
  expect(await ui.find({ type: 'Button', key: 'all-mcp:claude_ai_Slack' })).toBeDefined()
  await ui.unmount()
})

test('tare turns nothing on by default and adds no default to an old store: the old steps named its own features', solo('lean-gate'), () => {
  expect(DEFAULT_ON.global).toEqual([])
  const v1 = { global: ['mod:usage-meter', 'plugin:usage-meter'], repos: {}, off: { global: [], repos: {} } }
  expect(migrateDefaults(v1, 1)).toBe(v1)
  expect(migrateDefaults(v1, DEFAULTS_VERSION)).toBe(v1)
})

const TIERING_AGENT = {
  agent: 'tiering-guard:explore-haiku',
  description: 'Read-only search on Haiku.',
  source: 'plugin',
  provider: { plugin: 'tiering-guard@generic-build-tools', tier: 'user' as const },
}

test('an old v1 store does not turn the old tiering-guard plugin on: tiering is a tare feature now', solo('lean-gate'), async ($, on) => {
  world(on, { store: { on: { global: ['mod:usage-meter', 'plugin:usage-meter'], repos: {} } } })
  await $.session.start(START)
  expect((await $.agent.offer(TIERING_AGENT)).isOffered).toBe(false)
  await $.command.run(lean('on tiering-guard all'))
  expect((await $.agent.offer(TIERING_AGENT)).isOffered).toBe(true)
})

// The store is one file for every session. A session that loaded the list earlier must not write its old copy back.
test("/lean changes the stored list as it stands now: another session's change since this one loaded is kept", solo('lean-gate'), async ($, on) => {
  // Above the store in memory: what another session wrote since, and what this session writes.
  let theirs: unknown
  let written: unknown
  on('store.get', {}, (_, e, next) => (e.key === 'on' && theirs !== undefined ? { value: theirs } : next(e)))
  on('store.set', {}, (_, e, next) => {
    if (e.key === 'on') written = e.value
    return next(e)
  })
  world(on, { store: { on: { global: [], repos: {}, off: { global: [], repos: {} } }, defaults: DEFAULTS_VERSION } })
  await $.session.start(START)
  await $.command.run(lean('list'))
  // Another session turns a plugin on everywhere.
  theirs = { global: ['plugin:other'], repos: {}, off: { global: [], repos: {} } }
  await $.command.run(lean('on plugin:caveman all'))
  expect([...(written as { global: string[] }).global].sort()).toEqual(['plugin:caveman', 'plugin:other'])
})

const oldSiblingAgent = (plugin: string, provenance: string) => ({
  agent: `${plugin}:helper`,
  description: 'A helper.',
  source: 'plugin',
  provider: { plugin: provenance, tier: 'user' as const },
})

test('no siblings in tare: a plugin named like an old sibling is off until turned on, from any marketplace', solo('lean-gate'), async ($, on) => {
  world(on, { store: { on: { global: [], repos: {}, off: { global: [], repos: {} } }, defaults: DEFAULTS_VERSION } })
  await $.session.start(START)
  expect((await $.agent.offer(oldSiblingAgent('radar', 'radar@generic-build-tools'))).isOffered).toBe(false)
  expect((await $.agent.offer(oldSiblingAgent('coach', 'coach@tare'))).isOffered).toBe(false)
  const skill = await $.tool.call({ tool: 'Skill', skill: 'lean-sessions:lean-manager' })
  expect(JSON.stringify(skill)).toContain('/lean on plugin:lean-sessions')
  await $.command.run(lean('on plugin:radar all'))
  expect((await $.agent.offer(oldSiblingAgent('radar', 'radar@generic-build-tools'))).isOffered).toBe(true)
  expect(effective({ global: [], repos: {}, off: { global: [], repos: {} } }, null, 'mod:radar')).toBe('off')
})

test('what lean-gate hides it names once in a toast, with the command to turn it on', solo('lean-gate'), async ($, on) => {
  world(on)
  await $.session.start(START)
  const first = toasts.filter(t => t.startsWith('lean-gate hid'))
  expect(first).toHaveLength(1)
  expect(first[0]).toContain('caveman (plugin)')
  expect(first[0]).toMatch(/\/lean on \S+ all/)
  expect(first[0]).not.toContain('usage-meter')

  // The same session reloaded, then a new one: nothing new, nothing said.
  await $.session.start(START)
  await $.agent.offer(CAVEMAN_AGENT)
  await $.session.start(START)
  expect(toasts.filter(t => t.startsWith('lean-gate hid'))).toHaveLength(1)
})

// The trims hold no engine text: a cut is a few words at each end, its span's fingerprint (`<length>:<hash>`) and
// lean-gate's own replacement. Checks against the engine's real text are in engine-text.tsx, run where a local dump is.
describe('trims', () => {
  const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length
  for (const [tool, cuts] of Object.entries(TRIMS)) {
    test(`${tool}: each cut is short anchors and a fingerprint, and what stands in its place is shorter`, solo('lean-gate'), () => {
      let saved = 0
      for (const cut of cuts) {
        expect(cut.span).toMatch(/^\d+:[0-9a-z]+$/)
        expect(wordCount(cut.start)).toBeGreaterThan(0)
        expect(wordCount(cut.start)).toBeLessThanOrEqual(3)
        expect(wordCount(cut.end)).toBeGreaterThan(0)
        expect(wordCount(cut.end)).toBeLessThanOrEqual(3)
        const spanLength = Number(cut.span.split(':')[0])
        expect(cut.to.length).toBeLessThan(spanLength)
        saved += spanLength - cut.to.length
      }
      expect(saved).toBeGreaterThan(0)
    })
  }

  test('a cut applies only where its span is as fingerprinted; a changed or repeated one is left out', solo('lean-gate'), () => {
    const text = 'Intro.\n\nAlpha one two three omega.\n\nBeta four five end beta.\n\nTail.'
    const cut = (start: string, end: string, to: string) => {
      const at = text.indexOf(start)
      const span = text.slice(at, text.indexOf(end, at) + end.length)

      return { start, end, span: fingerprint(span), to }
    }
    const cuts = [cut('Alpha one', 'three omega.', 'Alpha.'), cut('Beta four', 'end beta.', '')]
    const all = applyCuts(text, cuts, fingerprint)
    expect(all).toEqual({ text: 'Intro.\n\nAlpha.\n\nTail.', applied: 2, missed: [] })

    const changed = applyCuts(text.replace('two', 'TWO'), cuts, fingerprint)
    expect(changed.missed).toEqual(['Alpha one'])
    expect(changed.text).toContain('Alpha one TWO three omega.')
    expect(changed.applied).toBe(1)

    const repeated = applyCuts(`${text}\n\nAlpha one again.`, cuts, fingerprint)
    expect(repeated.missed).toEqual(['Alpha one'])
  })

  test('late loads keep the newest per tool, the last 14 days', solo('lean-gate'), () => {
    const now = 1_792_700_000_000
    const stored = [
      { tool: 'Artifact', tokens: 90_000, at: now - 20 * 86_400_000 },
      { tool: 'Monitor', tokens: 40_000, at: now - 1000 },
    ]
    expect(mergeLate(stored, [{ tool: 'Monitor', tokens: 60_000, at: now }], now)).toEqual([{ tool: 'Monitor', tokens: 60_000, at: now }])
  })
})

// A description the cuts were not written against: lean-gate's answer must be the engine's text, untouched.
const OTHER_POWERSHELL = {
  tool: 'PowerShell',
  description: 'Executes a PowerShell command.\n\n  - For git commands:\n    - Prefer new commits.',
  provider: { plugin: 'engine', tier: 'core' as const },
}

test('trims are opt in by tool and repo, and a text they do not fit is left whole', solo('lean-gate'), async ($, on) => {
  let session = 'sess-1'
  world(on, { session: () => session })
  await $.session.start(START)
  expect((await $.command.run(lean('trim Bash'))).text).toContain('No trim for "Bash". Trims: Artifact, PowerShell')
  expect((await $.command.run(lean('trim powershell'))).text).toContain('PowerShell description, trimmed on in this repo.')
  session = 'sess-2'
  await $.session.start(START)
  expect((await $.tool.describe(OTHER_POWERSHELL)).description).toBe(OTHER_POWERSHELL.description)
  expect(logs.some(line => /trim PowerShell: \d+ of \d+ cuts left out \(text changed\)/.test(line))).toBe(true)
})


test('a late ToolSearch load at a big context is told once, and the next session here tips to put it in front', solo('lean-gate'), async ($, on) => {
  let session = 'sess-1'
  world(on, { session: () => session })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>beneath</Text>
  })
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 120_000, window: 200_000 }, rateLimits: [] } }))
  await $.session.start(START)
  const search = { tool: 'ToolSearch', tool_use_id: 't1', query: 'select:Artifact', max_results: 5 } as const
  await $.tool.call(search)
  await $.tool.call({ ...search, tool_use_id: 't2' })
  expect(toasts.filter(t => t.includes('loaded late'))).toEqual([
    'Artifact loaded late at ~120k tokens of context: the prompt cache is rewritten from the tool list on. If sessions here use it, /lean front Artifact here has it in front from the start.',
  ])

  session = 'sess-2'
  await $.session.start(START)
  expect(toasts.filter(t => t.includes('late through ToolSearch'))).toEqual([
    'lean-gate: sessions here loaded Artifact late through ToolSearch, which rewrites the cache from the tool list on. /lean front Artifact here puts it in front from the start.',
  ])

  // The same list at the next start is not told again; a new tool in it is.
  const told = toasts.filter(t => t.includes('late through ToolSearch')).length
  session = 'sess-3'
  await $.session.start(START)
  expect(toasts.filter(t => t.includes('late through ToolSearch'))).toHaveLength(told)
  await $.tool.call({ ...search, tool_use_id: 't3', query: 'select:Monitor' })
  session = 'sess-4'
  await $.session.start(START)
  expect(toasts.filter(t => t.includes('late through ToolSearch'))).toHaveLength(told + 1)
})

// The guards' `.catch`: refuse where the check failed before `next`; where `next` had run, replay its settle.
test('a Skill check that fails before the call refuses it', solo('lean-gate'), async ($, on) => {
  world(on)
  await $.session.start(START)
  // A malformed input makes the check itself throw: the guard refuses rather than letting the call through.
  const call = await $.tool.call({ tool: 'Skill' } as never).catch((err: unknown) => ({ thrown: String(err) }))
  expect(JSON.stringify(call)).toContain('lean-gate could not check this skill, so it refused it.')
})

// With usage-meter on, its tool.call observer registers first and is outermost: an inner hook's throw reaches its
// `.catch`, not lean-gate's (README section 7). The gate must refuse on its own, without throwing.
test('with usage-meter on too, a Skill check that fails still refuses the call', also(solo('lean-gate'), 'usage-meter'), async ($, on) => {
  let runs = 0
  on('tool.call', { tool: 'Skill' }, () => {
    runs += 1
    return { result: { success: true, commandName: 'x' } } as never
  })
  world(on)
  await $.session.start(START)
  const call = await $.tool.call({ tool: 'Skill' } as never).catch((err: unknown) => ({ thrown: String(err) }))
  expect(JSON.stringify(call)).toContain('lean-gate could not check this skill, so it refused it.')
  expect(runs).toBe(0)
})

test('with usage-meter on too, an off server is refused, an on one runs once though it fails beneath', also(solo('lean-gate'), 'usage-meter'), async ($, on) => {
  let runs = 0
  on('tool.call', { tool: /^mcp__/ }, () => {
    runs += 1
    throw new Error('beneath failed')
  })
  world(on)
  await $.session.start(START)
  const refused = await $.tool.call({ tool: 'mcp__claude_ai_Gmail__search_threads', query: 'x' }).catch((err: unknown) => ({ thrown: String(err) }))
  expect(JSON.stringify(refused)).toContain('/lean on mcp:claude_ai_Gmail')
  expect(runs).toBe(0)
  await $.command.run(lean('on mcp:claude_ai_Gmail all'))
  await $.tool.call({ tool: 'mcp__claude_ai_Gmail__search_threads', query: 'x' }).catch(() => undefined)
  expect(runs).toBe(1)
})

test('a call that fails beneath the guard after next runs once: the catch replays, it does not call again', solo('lean-gate'), async ($, on) => {
  let runs = 0
  // Registered before the world's own: the hook nearest lean-gate.
  on('tool.call', { tool: /^mcp__/ }, () => {
    runs += 1
    throw new Error('beneath failed')
  })
  world(on)
  await $.session.start(START)
  await $.command.run(lean('on mcp:claude_ai_Gmail all'))
  await $.tool.call({ tool: 'mcp__claude_ai_Gmail__search_threads', query: 'x' }).catch(() => undefined)
  expect(runs).toBe(1)
})

test('an MCP tool put in front by its own key is in front from the next session, while its server is on', solo('lean-gate'), async ($, on) => {
  let session = 'sess-1'
  world(on, { session: () => session })
  await $.session.start(START)
  await $.command.run(lean('on mcp:claude_ai_Gmail all'))
  await $.command.run(lean('front mcp__claude_ai_Gmail__search_threads'))
  session = 'sess-2'
  await $.session.start(START)
  expect((await $.tool.describe({ ...GMAIL_TOOL, isDeferred: true })).isDeferred).toBe(false)
  await $.command.run(lean('off mcp:claude_ai_Gmail all'))
  session = 'sess-3'
  await $.session.start(START)
  expect((await $.tool.describe({ ...GMAIL_TOOL, isDeferred: true })).isDeferred).toBe(true)
})

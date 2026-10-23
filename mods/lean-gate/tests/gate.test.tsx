import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import {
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
  migrateDefaults,
  parseOnList,
  withDeferredNames,
  skillGroup,
  withKey,
  mergeLate,
} from '../hooks/policy'
import { TRIMS, applyCuts } from '../hooks/trims'
import { ENGINE_DESCRIPTIONS } from './fixtures/descriptions'

// As caveman ships it: its hooks inline in plugin.json.
const CAVEMAN_MANIFEST = {
  name: 'caveman',
  hooks: {
    SessionStart: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/src/hooks/caveman-activate.js"' }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/src/hooks/caveman-mode-tracker.js"' }] }],
  },
}
const SUPERPOWERS_HOOKS = { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'run-hook.cmd' }] }] } }
const INSTALLED = {
  version: 2,
  plugins: {
    'caveman@caveman': [{ scope: 'user', installPath: 'C:\\home\\.claude\\plugins\\cache\\caveman' }],
    'superpowers@claude-plugins-official': [{ scope: 'user', installPath: 'C:\\home\\.claude\\plugins\\cache\\superpowers' }],
  },
}
const FILES: Record<string, unknown> = {
  'C:/home/.claude/plugins/installed_plugins.json': INSTALLED,
  'C:/home/.claude/plugins/cache/caveman/.claude-plugin/plugin.json': CAVEMAN_MANIFEST,
  'C:/home/.claude/plugins/cache/superpowers/hooks/hooks.json': SUPERPOWERS_HOOKS,
}
const CAVEMAN_START = 'CAVEMAN MODE ACTIVE — level: full\n\nRespond terse like smart caveman.'
const SUPERPOWERS_START = "<EXTREMELY_IMPORTANT>\nYou have superpowers. Read the 'superpowers:using-superpowers' skill."
const ARTIFACT = { tool: 'Artifact', description: 'x'.repeat(21_600), provider: { plugin: 'engine', tier: 'core' as const } }

const SKILLS = [
  'The following skills are available for use with the Skill tool:',
  '',
  '- wrangler: Run Wrangler CLI commands.',
  '- caveman:caveman-commit: Terse commit message',
  '- update-config: Configure the harness.',
  '- anthropic-skills:docx',
].join('\n')

const COMMANDS = [
  { name: 'wrangler', description: 'Run Wrangler CLI commands.', source: 'user' as const },
  { name: 'caveman:caveman-commit', description: 'Terse commit message', source: 'plugin' as const, plugin: 'caveman' },
  { name: 'update-config', description: 'Configure the harness.', source: 'builtin' as const },
]

const DEFERRED = [
  'The following tools just became available and are ready to use:',
  'mcp__claude_ai_Claude_Docs__batch',
  '',
  'The following deferred tools are now available via ToolSearch. Use ToolSearch to load them:',
  'Monitor',
  'mcp__claude_ai_Gmail__search_threads',
  'mcp__ccd_turn__wrap_up',
  '',
  'The following MCP servers require authentication before their tools can be used:',
  'plugin:engineering:datadog',
  '',
  'Claude cannot start the OAuth flow itself. If the request depends on one of these servers, say so.',
].join('\n')

const INSTRUCTIONS = [
  '# MCP Server Instructions',
  '',
  'The following MCP servers have provided instructions for how to use their tools and resources:',
  '',
  '## claude.ai Claude Docs',
  'Docs: make a doc only when asked.',
  '',
  '## computer-use',
  'Screenshots first.',
].join('\n')

// As the desktop app sends it: connectors named by an id, and one server's own `## ` heading inside its text.
const CLOUDFLARE = 'ba367d0a-6bfd-442d-9ae2-5d68a45b7ecb'
const DESKTOP_INSTRUCTIONS = [
  '# MCP Server Instructions',
  '',
  'The following MCP servers have provided instructions for how to use their tools and resources:',
  '',
  `## ${CLOUDFLARE}`,
  'DEPRECATED: This Workers Bindings MCP server is deprecated.',
  '',
  '## Your Cloudflare accounts',
  'Pass `account_id` to choose one.',
  '',
  '## computer-use',
  'Screenshots first.',
].join('\n')

const CAVEMAN_AGENT = {
  agent: 'caveman:cavecrew-builder',
  description: 'Surgical 1-2 file edit.',
  source: 'plugin',
  provider: { plugin: 'caveman@caveman', tier: 'user' as const },
}

const EXPLORE = {
  agent: 'Explore',
  description: 'Read-only search agent.',
  source: 'built-in',
  provider: { plugin: 'engine', tier: 'core' as const },
}

describe('policy', () => {
  test("MCP servers group by connector or plugin; the app's own are never gated", () => {
    expect(mcpGroup('claude_ai_Gmail', { plugin: 'mcp:claude.ai Gmail', tier: 'user' })).toBe('mcp:claude_ai_Gmail')
    expect(mcpGroup('claude.ai Gmail')).toBe('mcp:claude_ai_Gmail')
    expect(mcpGroup('plugin_pdf-viewer_pdf', { plugin: 'pdf-viewer@synced', tier: 'user' })).toBe('plugin:pdf-viewer')
    expect(mcpGroup('plugin:engineering:datadog')).toBe('plugin:engineering')
    expect(mcpGroup('ccd_turn')).toBeNull()
    expect(mcpGroup('Claude_Browser')).toBeNull()
    expect(mcpGroup('acme', { plugin: 'mcp:acme', tier: 'prepend' })).toBeNull()
  })

  test('skills: built-in ones stay; plugin, claude.ai and own skills group', () => {
    expect(skillGroup('update-config', COMMANDS[2])).toBeNull()
    expect(skillGroup('caveman:caveman-commit', COMMANDS[1])).toBe('plugin:caveman')
    expect(skillGroup('wrangler', COMMANDS[0])).toBe('skills:user')
    expect(skillGroup('anthropic-skills:docx', undefined)).toBe('skills:claude.ai')
    expect(skillGroup('mystery', undefined)).toBeNull()
  })

  test('agents and mods: built-in and managed stay; plugin and own ones group', () => {
    expect(agentGroup(EXPLORE)).toBeNull()
    expect(agentGroup(CAVEMAN_AGENT)).toBe('plugin:caveman')
    expect(agentGroup({ agent: 'mine', source: 'userSettings', provider: { plugin: 'engine', tier: 'core' } })).toBe('agents:user')
    expect(modGroup({ name: 'other', tier: 'user' })).toBe('mod:other')
    expect(modGroup({ name: 'plugin-authoring', tier: 'builtin' })).toBeNull()
  })

  test('the skill listing loses what is off and keeps the rest', () => {
    const out = filterSkillListing(SKILLS, name => name === 'update-config')
    expect(out.text).toBe(
      ['The following skills are available for use with the Skill tool:', '', '- update-config: Configure the harness.'].join('\n'),
    )
    expect([...out.dropped.keys()]).toEqual(['wrangler', 'caveman:caveman-commit', 'anthropic-skills:docx'])
    expect(filterSkillListing('no entries here', () => false).text).toBe('no entries here')
  })

  test('the deferred-tools notice loses off tools, and an emptied sign-in list takes its advice along', () => {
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

  test("MCP instructions lose an off server's section", () => {
    const out = filterInstructions(INSTRUCTIONS, server => server === 'computer-use')
    expect(out.text).not.toContain('Claude Docs')
    expect(out.text).toContain('## computer-use')
    expect(out.dropped.get('claude.ai Claude Docs')).toContain('make a doc only when asked')
    expect(filterInstructions(INSTRUCTIONS, () => false).text).toBeNull()
  })

  test("a heading inside a server's own instructions stays with that server", () => {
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

  test('a connector named by an id is labelled from its instructions, else from its tools', () => {
    expect(instructionsName('## 1a59c906-04da-521d-bda7-7f71b9f9e01c\nClaude Docs: living docs you create.')).toBe('Claude Docs')
    expect(instructionsName(`## ${CLOUDFLARE}\nDEPRECATED: This Workers Bindings MCP server is deprecated.`)).toBe(
      'Workers Bindings',
    )
    expect(instructionsName('## computer-use\nScreenshots first.')).toBeNull()
    const tools = ['read', 'query', 'create', 'delete'].map(name => `mcp__${CLOUDFLARE}__${name}`)
    expect(idLabel(CLOUDFLARE, tools)).toBe('MCP ba367d0a (read, query, create, …)')
    expect(idLabel(CLOUDFLARE, [])).toBe('MCP ba367d0a')
  })

  test('the on-list moves a key between everywhere, this repo and off', () => {
    const empty = { global: [], repos: {}, off: { global: [], repos: {} } }
    const here = withKey(empty, 'plugin:caveman', 'repo', 'C:/git/demo')
    expect(here).toEqual({ ...empty, repos: { 'C:/git/demo': ['plugin:caveman'] } })
    const everywhere = withKey(here, 'plugin:caveman', 'global', 'C:/git/demo')
    expect(everywhere).toEqual({ ...empty, global: ['plugin:caveman'] })
    expect(withKey(everywhere, 'plugin:caveman', 'off', 'C:/git/demo')).toEqual(empty)
  })

  test('off here though on everywhere; a built-in tool is in front until deferred', () => {
    const empty = { global: [], repos: {}, off: { global: [], repos: {} } }
    const everywhere = withKey(empty, 'plugin:caveman', 'global', 'C:/git/demo')
    const offHere = withKey(everywhere, 'plugin:caveman', 'off-repo', 'C:/git/demo')
    expect(offHere.global).toEqual(['plugin:caveman'])
    expect(effective(offHere, 'C:/git/demo', 'plugin:caveman')).toBe('off-repo')
    expect(effective(offHere, 'C:/git/other', 'plugin:caveman')).toBe('global')
    expect([...enabledKeys(offHere, 'C:/git/demo')]).toEqual([])
    expect([...enabledKeys(offHere, 'C:/git/other')]).toEqual(['plugin:caveman'])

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

  test("a hook context goes to the plugin it names, among the plugins hooked on that event", () => {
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

// Toasts the last world showed.
const toasts: string[] = []
const logs: string[] = []

// `turns`: the prompts the session had sent when lean-gate loaded; more than none is a mid-session load.
// `session`: the session's id, which a new session or a /clear changes.
const world = (
  on: On,
  {
    turns = 0,
    session = () => 'sess-1',
    store = {},
  }: { turns?: number | (() => number); session?: () => string; store?: Record<string, unknown> } = {},
): string[] => {
  const statuses: string[] = []
  mock.store(on, store)
  mock.clock(on, { now: 1_792_700_000_000 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('session.id', () => ({ value: session() }))
  on('session.turns', () => ({ value: typeof turns === 'function' ? turns() : turns }))
  on('session.repo', () => ({ value: { root: 'C:\\git\\demo', remote: null, internal: false, name: null } }))
  on('command.list', () => ({ value: COMMANDS }))
  on('tool.list', () => ({
    value: [
      { name: 'mcp__claude_ai_Gmail__search_threads', description: 'Search mail', mcp: true },
      { name: 'Artifact', description: ARTIFACT.description, mcp: false },
      { name: 'Read', description: 'Reads a file.', mcp: false },
    ],
  }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\home' : undefined }))
  on('fs.read', (_, e) => {
    // The engine hands the path in the platform's own form.
    const found = FILES[e.path.replace(/\\/g, '/')]
    if (found === undefined) throw new Error(`ENOENT: ${e.path}`)

    return { value: JSON.stringify(found) }
  })
  on('settings.read', () => ({ value: {} }))
  on('tool.describe', (_, e) => ({ description: e.description }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.status', (_, e) => {
    statuses.push(e.text ?? '')

    return { value: undefined }
  })
  toasts.length = 0
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)

    return { value: undefined }
  })
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'test' } }))
  // ToolSearch loads what a select: query names.
  on('tool.call', (_, e) =>
    e.tool === 'ToolSearch'
      ? { result: { matches: e.query.replace(/^select:/, '').split(','), query: e.query, total_deferred_tools: 40 } }
      : { result: {} },
  )
  on('agent.offer', () => ({ isOffered: true }))
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  on('prompt.submit', (_, e) => ({ text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }))

  return statuses
}

const GMAIL_TOOL = {
  tool: 'mcp__claude_ai_Gmail__search_threads',
  description: 'Search mail',
  provider: { plugin: 'mcp:claude.ai Gmail', tier: 'user' as const },
}

const START = { cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true } as const
const TYPED = { origin: { kind: 'composer' }, wait: false } as const

const BAND = {
  plugin: 'lean-gate',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: {
    hasSurvey: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 9 },
    view: {},
  },
} as const

const PANE_PROPS = {
  title: 'Lean gate',
  isFocused: true,
  bodyColumns: 100,
  placement: 'dock',
  scroll: BAND.props.scroll,
  view: {},
} as const

const lean = (args: string) =>
  ({ command: 'lean', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

test('off until turned on: an MCP call and a plugin skill are refused, a plugin agent is not offered', async ($, on) => {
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

test('turned on mid-session: the agent is offered and the model is told beside the next prompt', async ($, on) => {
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

test('joined mid-session: listings stay as sent, what is off is still refused, and the model is told once', async ($, on) => {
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

test('a reload keeps the way the session began: one that trimmed from the start goes on trimming', async ($, on) => {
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

test('the band shows when the session opens, above what lies beneath, and goes at the second prompt', async ($, on) => {
  world(on)
  // This hook stands for the engine and any mod beneath, such as usage-meter's alerts.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>beneath</Text>
  })
  await $.session.start(START)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /lean-gate:/ }))?.text).toContain('extensions off')
    expect(await ui.find({ type: 'Text', text: /beneath/ })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'lean-manage' })).toBeDefined()
    await ui.unmount()
  }

  // The desktop app starts the engine with the first prompt: the band is still up through that turn.
  await $.turn.start({ text: 'hi', turnId: 't1' })
  const first = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await first.find({ type: 'Text', text: /lean-gate:/ })).toBeDefined()
  await first.unmount()

  await $.turn.start({ text: 'next', turnId: 't2' })
  const after = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await after.find({ type: 'Text', text: /lean-gate:/ })).toBeUndefined()
  await after.unmount()
})

test('/lean demo band: the band shows past the second prompt with sample figures; Hide clears it and changes nothing real', async ($, on) => {
  world(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>beneath</Text>
  })
  await $.session.start(START)
  await $.turn.start({ text: 'one', turnId: 't1' })
  await $.turn.start({ text: 'two', turnId: 't2' })
  const quiet = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await quiet.find({ type: 'Text', text: /lean-gate:/ })).toBeUndefined()
  await quiet.unmount()

  const before = (await $.command.run(lean('list'))).text
  const ran = await $.command.run(lean('demo band'))
  expect(ran.text).toMatch(/^demo: /)
  expect(ran.text).not.toContain('\n')
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, hasSurvey: true } })
    const text = (await ui.find({ type: 'Text', text: /lean-gate:/ }))?.text ?? ''
    expect(text).toBe('lean-gate: 5 extensions off, about 8.2k tokens a call kept out. (demo)')
    expect(await ui.find({ type: 'Button', key: 'lean-manage' })).toBeDefined()
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'lean-hide' })
  expect(toasts).toEqual(['demo: Hide would hide the band for this session'])
  await ui.unmount()
  const gone = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await gone.find({ type: 'Text', text: /lean-gate:/ })).toBeUndefined()
  await gone.unmount()
  // Nothing real moved.
  expect((await $.command.run(lean('list'))).text).toBe(before)
})

test('/lean demo off clears the demo band; demo alone or an unknown id lists the ids', async ($, on) => {
  world(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>beneath</Text>
  })
  await $.session.start(START)
  await $.turn.start({ text: 'one', turnId: 't1' })
  await $.turn.start({ text: 'two', turnId: 't2' })
  await $.command.run(lean('demo band'))
  expect((await $.command.run(lean('demo off'))).text).toBe('demo cleared.')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /lean-gate:/ })).toBeUndefined()
  await ui.unmount()
  expect((await $.command.run(lean('demo'))).text).toBe('demo ids: band. /lean demo off clears.')
  expect((await $.command.run(lean('demo nope'))).text).toBe('demo ids: band. /lean demo off clears.')
})

test('off here though on everywhere: refused and left out in this repo alone', async ($, on) => {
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

test("a classic plugin's hook context goes with its group, and is told when the group is turned on", async ($, on) => {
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

test('a heavy built-in tool stays in front until deferred, and the deferral starts with the next session', async ($, on) => {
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

test('a reload changes no prompt: listings are answered as before, and held texts are still told', async ($, on) => {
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

test('loaded into a conversation lean-gate v0.1 began: hook contexts and built-in tools stay as sent', async ($, on) => {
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

test('the pane offers off here for a group on everywhere, and defer for a heavy built-in tool', async ($, on) => {
  world(on)
  await $.session.start(START)
  await $.command.run(lean('on caveman all'))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'lean-gate', surface, component: 'Pane', requestId: 'lean-gate', props: PANE_PROPS })
    expect((await ui.find({ type: 'Button', key: 'offhere-plugin:caveman' }))?.props.label).toBe('Off here')
    expect((await ui.find({ type: 'Button', key: 'offhere-tool:Artifact' }))?.props.label).toBe('Defer here')
    expect(await ui.find({ type: 'Button', key: 'all-plugin:caveman' })).toBeUndefined()
    await ui.unmount()
  }
})

test("before the first listing, last session's groups count too, and deferred built-ins are named apart", async ($, on) => {
  world(on, { store: { 'last:C:/git/demo': [{ key: 'mcp:claude_ai_Slack', label: 'Slack (MCP)', chars: 4000 }] } })
  await $.session.start(START)
  await $.command.run(lean('defer Artifact'))
  const ui = await $.ui.mount({ plugin: 'lean-gate', surface: 'terminal', component: 'Pane', requestId: 'lean-gate', props: PANE_PROPS })
  const head = (await ui.find({ type: 'Text', text: /off/ }))?.text ?? ''
  expect(head).toMatch(/^\d+ extensions off, 1 built-in tool deferred, about [\d.]+k tokens a call kept out \(last session\)\.$/)
  expect((await ui.find({ type: 'Text', text: /Slack/ }))?.text).toBe('off · Slack (MCP) · last session · ~1.0k')
  expect(await ui.find({ type: 'Button', key: 'all-mcp:claude_ai_Slack' })).toBeDefined()
  await ui.unmount()
})

test('defaults added since a store was made turn on once, unless turned off somewhere', () => {
  const v1 = { global: ['mod:usage-meter', 'plugin:usage-meter'], repos: {}, off: { global: [], repos: {} } }
  expect(migrateDefaults(v1, 1).global).toEqual([
    'mod:usage-meter',
    'plugin:usage-meter',
    'mod:tiering-guard',
    'plugin:tiering-guard',
  ])
  expect(migrateDefaults(v1, 2)).toBe(v1)
  const offHere = { ...v1, off: { global: [], repos: { 'C:/git/demo': ['plugin:tiering-guard'] } } }
  expect(migrateDefaults(offHere, 1).global).toEqual(['mod:usage-meter', 'plugin:usage-meter', 'mod:tiering-guard'])
})

const TIERING_AGENT = {
  agent: 'tiering-guard:explore-haiku',
  description: 'Read-only search on Haiku.',
  source: 'plugin',
  provider: { plugin: 'tiering-guard@generic-build-tools', tier: 'user' as const },
}

test('a store from before tiering-guard was a default gets it on everywhere, once', async ($, on) => {
  world(on, { store: { on: { global: ['mod:usage-meter', 'plugin:usage-meter'], repos: {} } } })
  await $.session.start(START)
  expect((await $.agent.offer(TIERING_AGENT)).isOffered).toBe(true)
  // Turned off afterwards, it stays off: the store now says its defaults are current.
  await $.command.run(lean('off tiering-guard all'))
  await $.session.start(START)
  expect((await $.agent.offer(TIERING_AGENT)).isOffered).toBe(false)
})

// Phrases each trim must keep: the rules a tool needs, picked from what its cuts rewrite.
const KEPT: Record<string, string[]> = {
  PowerShell: ['&&', 'if ($?)', '120000', '600000', '7200000', 'run_in_background', "'@", 'New-Item -Force', '--no-verify', 'Glob', 'Select-String', '$env:NAME', 'HKLM:', 'call operator', 'Start-Sleep', 'newlines'],
  Artifact: ['artifact-design', 'artifact-capabilities', 'quickstart', 'try/catch', 'writer', 'first-party', '"should we ship this?"', '.docx', '16MB', '255 files', '`null` removes', 'from_url', 'asset_ids', 'Edit call(s) first', 'action: "read"', '/artifacts', 'ArtifactComments', 'ArtifactData', '`db` capability', 'impersonates'],
  Agent: ['fork', 'in doubt', 'SendMessage', 'run_in_background: false', 'not your conclusion', 'narrow scope'],
  Workflow: ['ultracode', 'export const meta', 'workflow-authoring', 'PURE LITERAL', 'under 10 agents'],
  ScheduleWakeup: ['[60, 3600]', '1200s+', '1200-1800s', '<<autonomous-loop-dynamic>>', 'stop: true', 'noop', '5-minute TTL', 'telemetry'],
}

describe('trims', () => {
  for (const [tool, cuts] of Object.entries(TRIMS)) {
    test(`${tool}: every cut applies to the engine's text, it gets shorter, and the rules stay`, () => {
      const text = ENGINE_DESCRIPTIONS[tool] ?? ''
      const trimmed = applyCuts(text, cuts, fingerprint)
      expect(trimmed.missed).toEqual([])
      expect(trimmed.applied).toBe(cuts.length)
      expect(trimmed.text.length).toBeLessThan(text.length * 0.9)
      for (const phrase of KEPT[tool] ?? []) expect(trimmed.text).toContain(phrase)
    })
  }

  test('a cut whose span changed is left out, and the rest still apply', () => {
    const text = (ENGINE_DESCRIPTIONS.PowerShell ?? '').replace('  - For git commands:', '  - For git commands:\n    - A new rule.')
    const trimmed = applyCuts(text, TRIMS.PowerShell ?? [], fingerprint)
    expect(trimmed.missed).toEqual(['  - For git commands:'])
    expect(trimmed.text).toContain('A new rule.')
    expect(trimmed.applied).toBe((TRIMS.PowerShell ?? []).length - 1)
  })

  test('late loads keep the newest per tool, the last 14 days', () => {
    const now = 1_792_700_000_000
    const stored = [
      { tool: 'Artifact', tokens: 90_000, at: now - 20 * 86_400_000 },
      { tool: 'Monitor', tokens: 40_000, at: now - 1000 },
    ]
    expect(mergeLate(stored, [{ tool: 'Monitor', tokens: 60_000, at: now }], now)).toEqual([{ tool: 'Monitor', tokens: 60_000, at: now }])
  })
})

const POWERSHELL = {
  tool: 'PowerShell',
  description: ENGINE_DESCRIPTIONS.PowerShell ?? '',
  provider: { plugin: 'engine', tier: 'core' as const },
}

test('trims are off until turned on, start with the next session, and a reload answers as the session began', async ($, on) => {
  let session = 'sess-1'
  world(on, { session: () => session })
  await $.session.start(START)
  expect((await $.tool.describe(POWERSHELL)).description).toBe(POWERSHELL.description)
  expect((await $.command.run(lean('list'))).text).toMatch(/full\s+trim:builtins\s+1 tool\s+~/)

  const ran = await $.command.run(lean('trim all'))
  expect(ran.text).toContain('Built-in tool descriptions, trimmed on everywhere. From the next session')
  await $.session.start(START)
  expect((await $.tool.describe(POWERSHELL)).description).toBe(POWERSHELL.description)

  session = 'sess-2'
  await $.session.start(START)
  const trimmed = (await $.tool.describe(POWERSHELL)).description
  expect(trimmed.length).toBeLessThan(POWERSHELL.description.length)
  expect(trimmed).toContain('No needless `Start-Sleep`')
  expect((await $.command.run(lean('list'))).text).toContain('1 description trimmed')
  // /reload-plugins after /lean untrim: the session keeps what it was sent.
  await $.command.run(lean('untrim all'))
  await $.session.start(START)
  expect((await $.tool.describe(POWERSHELL)).description).toBe(trimmed)
})

test('one tool trimmed in one repo, and an unknown name says which trims exist', async ($, on) => {
  let session = 'sess-1'
  world(on, { session: () => session })
  await $.session.start(START)
  expect((await $.command.run(lean('trim Bash'))).text).toContain('No trim for "Bash". Trims: Artifact, PowerShell')
  expect((await $.command.run(lean('trim powershell'))).text).toContain('PowerShell description, trimmed on in this repo.')
  session = 'sess-2'
  await $.session.start(START)
  expect((await $.tool.describe(POWERSHELL)).description.length).toBeLessThan(POWERSHELL.description.length)
})

test('a late ToolSearch load at a big context is told once, and the next session here tips to put it in front', async ($, on) => {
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
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /late through ToolSearch/ }))?.text).toContain(
    'sessions here loaded Artifact late through ToolSearch',
  )
  await band.unmount()
})

test('an MCP tool put in front by its own key is in front from the next session, while its server is on', async ($, on) => {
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

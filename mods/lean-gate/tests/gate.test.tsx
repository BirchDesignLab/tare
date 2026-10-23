import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import {
  agentGroup,
  filterInstructions,
  filterSkillListing,
  filterToolNames,
  mcpGroup,
  modGroup,
  skillGroup,
  withKey,
} from '../hooks/policy'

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

  test('the on-list moves a key between everywhere, this repo and off', () => {
    const empty = { global: [], repos: {} }
    const here = withKey(empty, 'plugin:caveman', 'repo', 'C:/git/demo')
    expect(here).toEqual({ global: [], repos: { 'C:/git/demo': ['plugin:caveman'] } })
    const everywhere = withKey(here, 'plugin:caveman', 'global', 'C:/git/demo')
    expect(everywhere).toEqual({ global: ['plugin:caveman'], repos: {} })
    expect(withKey(everywhere, 'plugin:caveman', 'off', 'C:/git/demo')).toEqual(empty)
  })
})

const world = (on: On) => {
  mock.store(on)
  mock.clock(on, { now: 1_792_700_000_000 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('session.repo', () => ({ value: { root: 'C:\\git\\demo', remote: null, internal: false, name: null } }))
  on('command.list', () => ({ value: COMMANDS }))
  on('tool.list', () => ({ value: [{ name: 'mcp__claude_ai_Gmail__search_threads', description: 'Search mail', mcp: true }] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'test' } }))
  on('tool.call', () => ({ result: {} }))
  on('agent.offer', () => ({ isOffered: true }))
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  on('prompt.submit', (_, e) => ({ text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }))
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

const lean = (args: string) =>
  ({ command: 'lean', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

test('off until turned on: an MCP call and a plugin skill are refused, a plugin agent is not offered', async ($, on) => {
  world(on)
  await $.session.start(START)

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

test('the band shows when the session opens, above what lies beneath, and goes at the first prompt', async ($, on) => {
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

  await $.turn.start({ text: 'hi', turnId: 't1' })
  const after = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await after.find({ type: 'Text', text: /lean-gate:/ })).toBeUndefined()
  await after.unmount()
})

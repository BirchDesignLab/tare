// The test world lean-gate's tests share: the engine beneath tare (lean-gate on, every other feature off), faked,
// and the inputs the tests feed it.

import { mock } from 'claude-code/testing'
import type { On } from 'claude-code'

// As caveman ships it: its hooks inline in plugin.json.
export const CAVEMAN_MANIFEST = {
  name: 'caveman',
  hooks: {
    SessionStart: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/src/hooks/caveman-activate.js"' }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/src/hooks/caveman-mode-tracker.js"' }] }],
  },
}
export const SUPERPOWERS_HOOKS = { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'run-hook.cmd' }] }] } }
export const INSTALLED = {
  version: 2,
  plugins: {
    'caveman@caveman': [{ scope: 'user', installPath: 'C:\\home\\.claude\\plugins\\cache\\caveman' }],
    'superpowers@claude-plugins-official': [{ scope: 'user', installPath: 'C:\\home\\.claude\\plugins\\cache\\superpowers' }],
  },
}
export const FILES: Record<string, unknown> = {
  'C:/home/.claude/plugins/installed_plugins.json': INSTALLED,
  'C:/home/.claude/plugins/cache/caveman/.claude-plugin/plugin.json': CAVEMAN_MANIFEST,
  'C:/home/.claude/plugins/cache/superpowers/hooks/hooks.json': SUPERPOWERS_HOOKS,
}
export const CAVEMAN_START = 'CAVEMAN MODE ACTIVE — level: full\n\nRespond terse like smart caveman.'
export const SUPERPOWERS_START = "<EXTREMELY_IMPORTANT>\nYou have superpowers. Read the 'superpowers:using-superpowers' skill."
export const ARTIFACT = { tool: 'Artifact', description: 'x'.repeat(21_600), provider: { plugin: 'engine', tier: 'core' as const } }

export const SKILLS = [
  'The following skills are available for use with the Skill tool:',
  '',
  '- wrangler: Run Wrangler CLI commands.',
  '- caveman:caveman-commit: Terse commit message',
  '- update-config: Configure the harness.',
  '- anthropic-skills:docx',
].join('\n')

export const COMMANDS = [
  { name: 'wrangler', description: 'Run Wrangler CLI commands.', source: 'user' as const },
  { name: 'caveman:caveman-commit', description: 'Terse commit message', source: 'plugin' as const, plugin: 'caveman' },
  { name: 'update-config', description: 'Configure the harness.', source: 'builtin' as const },
]

export const DEFERRED = [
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

export const INSTRUCTIONS = [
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
export const CLOUDFLARE = 'ba367d0a-6bfd-442d-9ae2-5d68a45b7ecb'
export const DESKTOP_INSTRUCTIONS = [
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

export const CAVEMAN_AGENT = {
  agent: 'caveman:cavecrew-builder',
  description: 'Surgical 1-2 file edit.',
  source: 'plugin',
  provider: { plugin: 'caveman@caveman', tier: 'user' as const },
}

export const EXPLORE = {
  agent: 'Explore',
  description: 'Read-only search agent.',
  source: 'built-in',
  provider: { plugin: 'engine', tier: 'core' as const },
}

// Toasts the last world showed.
export const toasts: string[] = []
export const logs: string[] = []

// `turns`: the prompts the session had sent when lean-gate loaded; more than none is a mid-session load.
// `session`: the session's id, which a new session or a /clear changes.
export const world = (
  on: On,
  {
    turns = 0,
    session = () => 'sess-1',
    store = {},
    files = {},
  }: { turns?: number | (() => number); session?: () => string; store?: Record<string, unknown>; files?: Record<string, unknown> } = {},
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
    const path = e.path.replace(/\\/g, '/')
    const found = files[path] ?? FILES[path]
    if (found === undefined) throw new Error(`ENOENT: ${e.path}`)

    // Text files (the instruction files /lean audit reads) as they are; the rest as JSON.
    return { value: typeof found === 'string' ? found : JSON.stringify(found) }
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

export const GMAIL_TOOL = {
  tool: 'mcp__claude_ai_Gmail__search_threads',
  description: 'Search mail',
  provider: { plugin: 'mcp:claude.ai Gmail', tier: 'user' as const },
}

export const START = { cwd: 'C:\\git\\demo', surface: 'desktop', isInteractive: true } as const
export const TYPED = { origin: { kind: 'composer' }, wait: false } as const

export const BAND = {
  plugin: 'tare',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 9 },
    view: {},
  },
} as const

export const PANE_PROPS = {
  title: 'Lean gate',
  isFocused: true,
  bodyColumns: 100,
  placement: 'dock',
  scroll: BAND.props.scroll,
  view: {},
} as const

export const lean = (args: string) =>
  ({ command: 'lean', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } }) as const

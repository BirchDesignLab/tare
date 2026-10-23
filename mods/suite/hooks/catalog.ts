// Every surface the suite's mods draw, and how the check pane brings each one up.
// `demo`: Show runs `/<command> demo <id>` (the mod draws it with sample data); `open`: Show runs the real command;
// `look`: nothing to run, the hint says where to look or what to do.

export type How = { kind: 'demo'; args: string } | { kind: 'open'; args: string } | { kind: 'look'; hint: string }

export type Check = {
  /** `<plugin>/<surface>`, the key results are kept by. */
  id: string
  plugin: string
  /** The slash command that serves it; the plugin counts as loaded when this command is listed. */
  command: string
  label: string
  how: How
}

const demo = (plugin: string, command: string, id: string, label: string): Check => ({
  id: `${plugin}/${id}`,
  plugin,
  command,
  label,
  how: { kind: 'demo', args: `demo ${id}` },
})

const open = (plugin: string, command: string, id: string, label: string, args = ''): Check => ({
  id: `${plugin}/${id}`,
  plugin,
  command,
  label,
  how: { kind: 'open', args },
})

const look = (plugin: string, command: string, id: string, label: string, hint: string): Check => ({
  id: `${plugin}/${id}`,
  plugin,
  command,
  label,
  how: { kind: 'look', hint },
})

export const CHECKS: readonly Check[] = [
  look('usage-meter', 'meter', 'status', 'Status entry', 'the footer: context, cost, month, limits, cache; its popover shows it whole'),
  demo('usage-meter', 'meter', 'band-handover', 'Handover band, Hand off'),
  demo('usage-meter', 'meter', 'band-cache', 'Cache band, Keep warm and Let it go'),
  demo('usage-meter', 'meter', 'band-limit', 'Rate-limit band'),
  demo('usage-meter', 'meter', 'band-budget', 'Over-budget band'),
  demo('usage-meter', 'meter', 'ask-price', 'Price tag before a rebuild'),
  demo('usage-meter', 'meter', 'ask-cold', 'Cold-send ask, Hand off instead'),
  demo('usage-meter', 'meter', 'toast-rebuild', 'Rebuild toast'),
  demo('usage-meter', 'meter', 'receipt', 'Turn receipt line'),
  demo('usage-meter', 'meter', 'notify', 'Budget-stop notice (notification, else toast)'),
  open('usage-meter', 'meter', 'pane', '/meter pane and switchboard buttons'),
  open('usage-meter', 'meter', 'waste', '/meter waste pane', 'waste'),

  look('lean-gate', 'lean', 'status', 'Status entry', 'the footer: N off · ~Xk tok kept out'),
  demo('lean-gate', 'lean', 'band', 'Session-open band, Manage and Hide'),
  open('lean-gate', 'lean', 'pane', '/lean pane and its buttons'),

  look('tiering-guard', 'tiering', 'status', 'Status entry and routed tag', 'ask Claude to dispatch an Explore agent with no model: the footer gains agents haiku 1, the agent row a [lookup: haiku] tag'),
  demo('tiering-guard', 'tiering', 'dialog', 'Effort dialog with the price line'),

  demo('handoff', 'handoff', 'pane', 'Handoff pane, Start fresh fills the box'),
  demo('handoff', 'handoff', 'toast-saved', 'Saved toast'),
  demo('handoff', 'handoff', 'toast-cold', 'Cold-resume toast'),

  demo('radar', 'radar', 'status', 'Status entry with a PR and CI'),
  demo('radar', 'radar', 'notify', 'Native notification (says whether it showed)'),
  open('radar', 'radar', 'answer', '/radar answer'),

  demo('shadow-undo', 'snapback', 'pane', 'Snapshot list pane'),
  demo('shadow-undo', 'snapback', 'ask', 'Snap back question'),

  demo('inbox-batcher', 'inbox', 'band', 'Held-messages band, Deliver now'),
  demo('inbox-batcher', 'inbox', 'status', 'Manager status entry'),

  look('lean-sessions', 'lean', 'skills', 'Skills listed', 'run /lean on lean-sessions, then type /lean-: five lean-* skills in the typeahead'),
]

export const PLUGINS: readonly string[] = [...new Set(CHECKS.map(c => c.plugin))]

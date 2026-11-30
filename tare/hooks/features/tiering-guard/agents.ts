// The tiered agent types. They are registered (not shipped as agents/*.md) with $.agent.register at
// session.start, only while the feature is on (a plugin's agents/ folder loads whatever the level). Each spec is the
// file's frontmatter plus its body as `prompt`, unchanged: no `tools` (every tool the parent has), as the files had.
// Their full names are `tare:<name>`.

/** The fields an agent file carried: what $.agent.register takes (a subset of AgentSpec). */
export type TierSpec = { name: string; description: string; model: string; effort?: string; prompt: string }

const TIERED_PROMPT = `You are one subagent in a tiered fleet. The caller chose your model and effort on purpose; the dispatch prompt is your whole task.

Rules:

- Do exactly the task in the dispatch prompt. Read the files it names; read nothing else unless the task needs it.
- Never push, open a pull request or merge.
- Report what you found or did in your final message, briefly. Quote commit shas only from git output.`

const SESSION_PROMPT = `You are a subagent given the session's own model on purpose: the caller wants its best thinking, not its cheapest.

- The dispatch prompt is the task. Where it leaves room, use it: read around the task, try more than one approach, and say so if you think the ask itself is wrong.
- Say what you checked and what you did not. Label a guess as a guess.
- Never push, open a pull request or merge.
- Report in your final message. Quote commit shas only from git output.`

const tier = (model: string, effort: string): TierSpec => ({
  name: `${model}-${effort}`,
  description: `${model} at effort ${effort}. The dispatch prompt carries the whole task.`,
  model,
  effort,
  prompt: TIERED_PROMPT,
})

export const AGENTS: readonly TierSpec[] = [
  {
    name: 'haiku',
    description: 'haiku, no effort level. Enumeration, extraction, file search, short summaries.',
    model: 'haiku',
    prompt: TIERED_PROMPT,
  },
  tier('sonnet', 'low'),
  tier('sonnet', 'medium'),
  tier('sonnet', 'high'),
  tier('opus', 'low'),
  tier('opus', 'medium'),
  tier('opus', 'high'),
  tier('opus', 'xhigh'),
  {
    name: 'session',
    description:
      "the session's own model, on purpose. Design, open questions, critique: anything that should think as well as the session does. Give effort in the call if you want one; none is set here.",
    model: 'inherit',
    prompt: SESSION_PROMPT,
  },
]

/** The plugin that owns the types now; `tiering-guard:` names (from the standalone plugin) are still recognised as tiered. */
export const PLUGIN_PREFIX = 'tare:'
export const OLD_PREFIX = 'tiering-guard:'

/** `tare:haiku`, ..., `tare:session`: the full names the engine gives the registered types. */
export const TIERED_TYPES: ReadonlySet<string> = new Set(AGENTS.map(a => `${PLUGIN_PREFIX}${a.name}`))

// The Tare palette, levels and feature table: the one place a colour or a promise line is edited.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

export const THEME = {
  light: { ink: '#0E1116', ink2: '#3D434C', bg: '#FAFAF7', line: '#DEDED6', strip: '#F3F3ED', accent: '#B45309' },
  dark: { ink: '#E6E6E1', ink2: '#AEB2B8', bg: '#0E1116', line: '#2A2F37', strip: '#161B22', accent: '#E8A33D' },
}

// Glyphs on icon tiles are this tinted white, never pure #fff.
export const GLYPH = '#FAFAF7'

// The hairline at the edge of the mark's ink tile: clears 3:1 against the tile and GitHub's dark page.
export const MARK_EDGE = '#6B7280'

// One colour per level. light / dark are the pair for text and lines on each page theme; tile is the
// icon tile's mid tone, chosen so the glyph clears 4.5:1 on it and the tile clears 3:1 against both
// GitHub page themes (#ffffff, #0d1117).
export const LEVELS = {
  core: { name: 'core', light: '#0F766E', dark: '#2DD4BF', tile: '#0F766E' },
  flow: { name: 'flow', light: '#7C3AED', dark: '#A78BFA', tile: '#7C3AED' },
  fleet: { name: 'fleet', light: '#2563EB', dark: '#60A5FA', tile: '#2563EB' },
}
export const LEVEL_ORDER = ['core', 'flow', 'fleet']

// The ten features in level order. Output goes to docs/features/assets/<name>/.
// Promise lines are shortened from each feature's description; 60 characters at most.
export const FEATURES = [
  { name: 'usage-meter', level: 'core', promise: 'Every model call priced, live in your status line' },
  { name: 'lean-gate', level: 'core', promise: 'A hard off switch for MCP servers, skills and hooks' },
  { name: 'tiering-guard', level: 'core', promise: 'Every subagent on the right model and effort' },
  { name: 'radar', level: 'flow', promise: 'Watches git, the PR and CI for zero tokens' },
  { name: 'papercut', level: 'flow', promise: 'Guards against repeat errors, a hint where waste starts' },
  { name: 'shadow-undo', level: 'flow', promise: 'A snapshot before every write, restored on request' },
  { name: 'handoff', level: 'flow', promise: 'Hand off at the line, written from the prompt cache' },
  { name: 'inbox-batcher', level: 'fleet', promise: 'Lane messages held while idle, delivered as one digest' },
  { name: 'fleet-skills', level: 'fleet', promise: 'Skills for a lean manager, its lanes and its planner' },
  { name: 'sdd', level: 'fleet', promise: 'Subagent-driven development: task, wave, branch review' },
]

for (const f of FEATURES) {
  if (f.promise.length > 60) throw new Error(`${f.name}: promise is ${f.promise.length} chars (max 60)`)
  if (LEVELS[f.level] === undefined) throw new Error(`${f.name}: unknown level ${f.level}`)
}

export const featureDir = name => join(ROOT, 'docs', 'features', 'assets', name)

export const SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
export const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"

// WCAG 2 contrast ratio between two hex colours.
const lum = h => {
  const v = h.replace('#', '')
  const [r, g, b] = [0, 2, 4].map(i => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255

    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })

  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)

  return (x + 0.05) / (y + 0.05)
}

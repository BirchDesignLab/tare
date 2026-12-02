// One-off, applied once for the Balance docs redesign: writes docs/README.md, the numbered catalogue, from the
// catalogue in lib/palette.mjs so the numbers match each page's plate. After this, docs/README.md is edited by hand;
// rerun it (it overwrites) only if you want the catalogue table regenerated from scratch, and re-apply any hand edits.
// Usage: node scripts/brand/migrations/docs-catalogue.mjs
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BY_ID, FEATURES, nn } from '../lib/palette.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const icon = id => `<picture><source media="(prefers-color-scheme: dark)" srcset="features/assets/${id}/icon-dark.svg"><img src="features/assets/${id}/icon-light.svg" width="40" alt="${id} icon"></picture>`
const row = (id, extra = '') => `| ${icon(id)} | **[${id}](features/${id}.md)**<br>No. ${nn(BY_ID[id].no)} | ${BY_ID[id].line}${extra} |`
const table = ids => ['| | Page | What it does |', '|---|---|---|', ...ids.map(i => row(i, i === 'check-and-doctor' ? ' `/tare check`, `/tare doctor`.' : ''))].join('\n')
const of = level => FEATURES.filter(f => f.level === level).map(f => f.id)

const md = `# docs

**Every page of Tare's docs, in the order of the scale.** The front page is the [root README](../README.md); the plugin's own page, with every command and option, is [tare/README.md](../tare/README.md).

Each feature page opens on a plate: the scale below is the whole catalogue, and its needle marks the page. The numbers below are the plates'. They change when a feature is added, so no page quotes one in prose.

## Features

One page each: what it does, what you see, its command, options and limits.

### core: see the spend

${table(of('core'))}

### flow: fewer wasted round trips

${table(of('flow'))}

### fleet: run a manager and its lanes

${table(of('fleet'))}

### every level

${table(['check-and-doctor'])}

## Other pages

| File | What it is |
|---|---|
| [desktop-check-steps.md](desktop-check-steps.md) | What each row of the \`/tare check\` pane tests in the Claude desktop app, and when to mark it Wrong. |
| [../scripts/probes/handoff-fork/RESULTS.md](../scripts/probes/handoff-fork/RESULTS.md) | The measured run behind handoff's cache-written handoff. |

Repo-level pages live at the root: [README](../README.md), [CONTRIBUTING](../CONTRIBUTING.md), [SECURITY](../SECURITY.md), [CHANGELOG](../CHANGELOG.md).
`
writeFileSync(join(ROOT, 'docs', 'README.md'), md)
console.log('wrote docs/README.md')

// One-off, 2026-12-04: shape the GitHub project "tare" (BirchDesignLab, #11) into a triaged board.
// Rewrites each draft item's title and body and sets Kind, Area, Priority, Size, Surface and Evidence.
// The project is public: nothing from private/ goes in here.
//
//   node scripts/project/populate-board.mjs          # apply
//   node scripts/project/populate-board.mjs --dry    # print what would change
//
// Needs gh signed in as an account that can write the project. Safe to run again: it edits by draft id.

import { execFileSync } from 'node:child_process'

const OWNER = 'BirchDesignLab'
const NUMBER = '11'
const DRY = process.argv.includes('--dry')

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' })
const json = (...args) => JSON.parse(gh(...args, '--format', 'json'))

const body = (o) =>
  [
    o.symptom && `### Symptom\n${o.symptom}`,
    o.lead && `### Lead\n${o.lead}`,
    o.why && `### Why it matters\n${o.why}`,
    o.first && `### First step\n${o.first}`,
    o.done && `### Done when\n${o.done}`,
  ]
    .filter(Boolean)
    .join('\n\n')

// id: the draft's content id (DI_...), as created on 2026-12-04.
const ITEMS = [
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aUA',
    title: 'The band draws another look\'s gauge',
    kind: 'Bug', area: 'look', priority: 'P0 Now', size: 'M', surface: 'Desktop', evidence: 'Seen by owner',
    symptom: 'The meter band above the prompt shows the wrong bar: the gauge of a look that is not the one on screen. Seen in normal use, with two or three sessions open.',
    lead: [
      '- The band asks `themeGauge` (`tare/hooks/features/look/active.ts`), which reads `lookShowing`. `publishShowing` (`look/actions.ts`) sets that to this session\'s `S.applied` whenever the theme\'s owner is `tare`.',
      '- The owner comes from the `theme.set` hook, which records only the plugin (`next.origin.plugin`). It cannot tell **which session\'s** Tare set the theme. If session B sets Meniscus, session A still believes its own Balance is showing and draws Balance\'s gauge under Meniscus\'s backdrop.',
      '- A Try is never mirrored to `$.store`; only Keep is. Other sessions follow a Keep on a 30 s tick (`TICK_MS`), so there is a window even on the happy path.',
      '- Unknown: whether `$.theme.set` on the desktop is per session or per window. That decides the fix.',
    ].join('\n'),
    first: 'Two desktop sessions, different looks (Keep in one, Try in the other). Note which backdrop and which gauge each draws. Then a failing test: a `theme.set` from another session with a different look must change what `lookShowing` reports.',
    done: 'The gauge always matches the backdrop on screen, in every open session, within one redraw of a change.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aT4',
    title: 'The look\'s backdrop drifts from the real numbers',
    kind: 'Bug', area: 'look', priority: 'P0 Now', size: 'M', surface: 'Desktop', evidence: 'Seen by owner',
    symptom: 'The theme background (level, warmth) stops matching the real context and cache figures.',
    lead: [
      '- The look\'s state is derived from usage-meter\'s ledger (`look/derive.ts`, `deriveState`) and is published only when `stepKey` changes: a 5k step of context, the warmth, the line. Small moves are dropped by design.',
      '- It is rebuilt on `session.measure`, `turn.complete`, `session.compact` and a 30 s tick. Between those, nothing moves it.',
      '- `$.theme.set` runs again only when `setKey` (warmth and mode) changes, and at most once a minute (`SET_MIN_MS`). A change inside that minute waits for the next tick.',
      '- After a compaction the ledger\'s context figure (`engine.ctxTokens`, else `last.mainCtx`) may hold the pre-compaction number until the next call. To confirm.',
      '- With several sessions: see "The band draws another look\'s gauge". One session\'s backdrop may be showing another session\'s numbers.',
    ].join('\n'),
    first: 'Catch it once with numbers: the backdrop\'s level, the band\'s figure, `/meter`, and the app\'s own context reading, plus how many sessions were open and whether a compaction had just run.',
    done: 'Backdrop, band and `/meter` agree to within one 5k step, also right after a compaction and with three sessions open.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aUE',
    title: 'Compact from Tare does not behave like /compact',
    kind: 'Bug', area: 'usage-meter', priority: 'P0 Now', size: 'M', surface: 'Both', evidence: 'Seen by owner',
    symptom: 'The Compact button on the band, the cold-send guard\'s "Compact first", and the compaction hooks do not do what typing `/compact` does.',
    lead: [
      '- The band\'s button calls `$.session.compact()` and throws the result away (`usage-meter/band.tsx`, the `compact` action): a `skip` answer shows nothing, so a refused compaction looks like a dead button. No toast, no progress.',
      '- "Compact first" (`usage-meter/index.tsx`, the `prompt.submit` hook) only logs a `skip`, then sends the prompt anyway.',
      '- A plugin\'s compaction reaches three `session.compact` hooks in handoff (the guide, the rulings block, the loop breaker). The loop breaker tells a manual compaction by its `trigger`: check what trigger `$.session.compact()` carries, and whether it is counted as automatic.',
      '- `/compact <instructions>` takes instructions; the button passes none.',
    ].join('\n'),
    first: 'Probe: run `/compact` and the button in the same state and diff the `session.compact` event (trigger, instructions, result, skip) and what the person sees.',
    done: 'The button and "Compact first" compact exactly as `/compact` does, say so when they finish, and say why when they are refused.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aUQ',
    title: 'Two or three sessions side by side',
    kind: 'Feature', area: 'sessions', priority: 'P1 Next', size: 'L', surface: 'Both', evidence: 'Seen by owner',
    symptom: 'The owner runs two or three sessions at once, most days. Tare was built one session at a time, and it shows: looks and gauges cross, and each session knows little of the others.',
    lead: [
      'What is shared and what is not, today:',
      '- **Per session:** module state (`S` in each feature), `$.state` atoms, the ledger.',
      '- **Shared by every live session:** `$.store` (one file per plugin), the presence files behind `/sessions`, the board, the weekly and 5-hour usage windows, the working tree and git.',
      '- **Unknown:** the desktop theme (`$.theme.set`): per session or per window?',
      '',
      'Open questions:',
      '- Should a look be per session (tell them apart at a glance) or one for the app?',
      '- Should each band say what the other sessions are costing, and which is nearest its line or about to go cold?',
      '- The usage forecast is per session; the window is shared. Whose forecast is right?',
      '- turf and the board cover files and rulings. What else clashes: git, test runs sharing a worktree, cache keepers pinging at once?',
    ].join('\n'),
    first: 'Write down a real day of it: what was confusing, what was missed, what clashed. Then one design round on "three at once" before any build.',
    done: 'A written model of per-session and shared state, the bugs it explains fixed, and a design the owner has ruled on.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aUU',
    title: 'The fancy terminal: a full treatment per look',
    kind: 'Feature', area: 'look', priority: 'P1 Next', size: 'L', surface: 'Terminal', evidence: 'Known limit',
    symptom: 'On the desktop a look is a scene, a gauge and sound. In a terminal it is plain text. The ruling: the terminal must be as fancy as the desktop.',
    lead: 'Terminal-only sites to design for: StatusLine, TurnDuration, Welcome, Placeholder, Underlay (under the fullscreen UI), Raster (a truecolor cell grid repainted at frame rate with `$.ui.blit`), Image (kitty, Ghostty and iTerm2 only: not Windows Terminal) and Client.',
    first: 'Round one: three designers, one per look (Balance, Meniscus, Thermal), shown side by side; then a huddle with the owner. Nothing is built before a pick.',
    done: 'Each look has a terminal treatment the owner calls as good as its desktop one, and it degrades cleanly in Windows Terminal.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aUY',
    title: 'radar missed a PR\'s CI finish',
    kind: 'Bug', area: 'radar', priority: 'P1 Next', size: 'M', surface: 'Both', evidence: 'Seen by owner',
    symptom: 'The session that pushed PR #25 was not woken when its CI finished.',
    lead: 'Guess: the plugin reloaded mid-run (an option write reloads the module; so does Keep on a look) and the pusher\'s stake did not survive it.',
    first: 'A failing test: stake a PR, reload the module, finish CI, expect the wake.',
    done: 'A stake survives a reload, and the session that pushed is woken once when CI ends.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aV0',
    title: 'Open sessions keep old plugin code after an update',
    kind: 'Bug', area: 'sessions', priority: 'P1 Next', size: 'M', surface: 'Both', evidence: 'Seen by owner',
    symptom: 'An update does not reach a running session; only a restart does. With several sessions open, each can be on a different version, writing the same shared files. Seen: stray radar wakes from a session still on 1.0.0.',
    lead: 'Each session publishes a presence file. It could carry the plugin version, so `/sessions`, `/tare` and `/tare doctor` can name a session that is behind.',
    first: 'Add the version to the presence record and a line in `/sessions` for a session on older code.',
    done: 'A session on old code is named, with how to bring it up to date; shared files stay readable across the versions in use.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aVw',
    title: 'CHANGELOG: 1.5 and 1.6 have no headings',
    kind: 'Chore', area: 'docs', priority: 'P1 Next', size: 'S', surface: 'Both', evidence: 'Known limit',
    symptom: 'The headings go from Unreleased straight to 1.4.1. Everything shipped in 1.6.0 and 1.6.1 sits under Unreleased.',
    first: 'Split Unreleased into dated version headings, as was done for 1.1.2.',
    done: 'Every released version has its own heading and Unreleased holds only what is unreleased.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aUc',
    title: 'turf: the ask never shows in the desktop app',
    kind: 'Bug', area: 'turf', priority: 'P2 Later', size: 'M', surface: 'Desktop', evidence: 'Seen by owner',
    symptom: 'With `turfGit: ask`, the desktop app answers the ask unseen, with the first option. A `git stash` ran and stashed a peer\'s change.',
    lead: 'The CLI does send the ask to its host and holds the call (probe: `scripts/probes/turf-ask-stdio.mjs`). The app is what answers it. Since 1.3.3 the safe choice is listed first, so an unseen answer is the safe one.',
    first: 'Report it upstream. Until the ask shows, turf stays notes-only.',
    done: 'The ask shows in the desktop app, or turf has a guard there that does not depend on it.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aUg',
    title: 'fanout: the concurrency cap ignores background agents',
    kind: 'Known gap', area: 'fanout', priority: 'P2 Later', size: 'M', surface: 'Desktop', evidence: 'Known limit',
    symptom: '`fanoutMaxConcurrent` does not count background agents, and the desktop app runs every agent in the background. The cap never applies there.',
    lead: 'Since 1.4.0 fanout keeps a launched agent\'s id and sizes its report on `agent.report`. The same ids can count what is running.',
    done: 'The cap counts background agents; a launch over it is warned about in the desktop app.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aUs',
    title: 'turf: a peer\'s edit can go unseen for 20 seconds',
    kind: 'Known gap', area: 'turf', priority: 'P2 Later', size: 'S', surface: 'Both', evidence: 'Known limit',
    symptom: 'Presence is read from a 20-second cache, so an edit within 20 s of a peer\'s is not warned about.',
    first: 'Read fresh before a write to a file, and keep the cache for everything else.',
    done: 'A write is checked against presence no more than a second or two old.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aWE',
    title: 'Assumptions nobody has checked',
    kind: 'Verify', area: 'repo', priority: 'P2 Later', size: 'M', surface: 'Both', evidence: 'Unverified',
    symptom: [
      '- [ ] `checks` on Windows: must `npx` be written `npx.cmd`?',
      '- [ ] board: a worktree and its main checkout resolve to the same repo key (tests mock it).',
      '- [ ] `claude --resume` restores the desktop sidebar entry.',
      '- [ ] The model copies rulings into a compaction summary.',
      '- [ ] `promptCache` and `breakPromptCache` on a newer CLI.',
      '- [ ] turf with several real sessions at once.',
    ].join('\n'),
    done: 'Each line is checked, and what failed has its own item.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aVc',
    title: 'Desktop look-see: what nobody has looked at yet',
    kind: 'Verify', area: 'look', priority: 'P2 Later', size: 'S', surface: 'Desktop', evidence: 'Unverified',
    symptom: [
      '- [ ] The scene fill with no viewBox.',
      '- [ ] Gauge mode: the app\'s light or dark against the OS\'s.',
      '- [ ] Sound, per look, warm to cold.',
      '- [ ] The mobile app.',
      '- [ ] The README as GitHub renders it.',
    ].join('\n'),
    done: 'Each line seen by eye in the real app, with a screenshot.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aV8',
    title: 'Tests: the full suite times out under load',
    kind: 'Bug', area: 'repo', priority: 'P2 Later', size: 'S', surface: 'Both', evidence: 'Seen by owner',
    symptom: 'Several agents running `claude plugin test` in one worktree hit 5-second timeouts. A green gate needs a quiet machine.',
    first: 'Find the slow tests (the hour-long timer walks already have 15 s) and whether they share files.',
    done: 'Three runs at once pass.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aVo',
    title: 'The plugin icon, the social card and a docs site',
    kind: 'Chore', area: 'docs', priority: 'P2 Later', size: 'S', surface: 'Both', evidence: 'Known limit',
    symptom: '`tare/.claude-plugin/icon.svg` predates the redesign and needs a Balance mark. The GitHub social card was deleted. Undecided: a GitHub Pages site with a live theme switcher.',
    done: 'An icon and a social card in Balance; a ruling on the site.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aU4',
    title: 'condense: a condensed run loses its read-only flag',
    kind: 'Known gap', area: 'condense', priority: 'P3 Someday', size: 'S', surface: 'Both', evidence: 'Known limit',
    symptom: 'Claude Code sets the read-only flag only on its own results, never on a hook\'s. So radar counts a condensed call as a write.',
    done: 'radar is told another way, or the limit is accepted and closed.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aU8',
    title: 'sdd: a foreign commit under an agent\'s own is not caught',
    kind: 'Known gap', area: 'sdd', priority: 'P3 Someday', size: 'M', surface: 'Both', evidence: 'Known limit',
    symptom: 'If someone else commits beneath an agent\'s commit during a task, sdd does not notice. Known since 1.1.2.',
    done: 'A commit sdd did not make, anywhere in the task\'s range, stops the task with its sha.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aVI',
    title: 'shadow-undo: nested repos, submodules and the HEAD race',
    kind: 'Known gap', area: 'shadow-undo', priority: 'P3 Someday', size: 'M', surface: 'Both', evidence: 'Known limit',
    symptom: 'A nested repository or a submodule with changes is reported but left out of a snapshot, so a snap back cannot restore it. The HEAD race is unhandled. Known since 1.1.2.',
    done: 'Nested contents are snapshotted, or the docs say plainly what a snap back will not bring back.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aVM',
    title: 'inbox-batcher: a hard kill can lose a message',
    kind: 'Known gap', area: 'inbox-batcher', priority: 'P3 Someday', size: 'S', surface: 'Both', evidence: 'Known limit',
    symptom: 'A kill between receiving a message and writing the store loses that message. Known since 1.1.2.',
    done: 'The message is on disk before it is acknowledged.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aVY',
    title: 'tiering-guard can upgrade an agent pinned to a cheap model',
    kind: 'Known gap', area: 'tiering-guard', priority: 'P3 Someday', size: 'S', surface: 'Both', evidence: 'Known limit',
    symptom: 'Found in review. Left as is by the owner\'s ruling; kept here so it is not found again as news.',
    done: 'Ruled again, or fixed.',
  },
  {
    id: 'DI_lAHOEksGhs4Bt5vozgL_aWI',
    title: 'Cleanup: merged branches and the handoffs folder',
    kind: 'Chore', area: 'repo', priority: 'P3 Someday', size: 'S', surface: 'Both', evidence: 'Known limit',
    symptom: 'Merged branches still in the working clone: `redesign`, `redline-300k`, `node24-sdd`. `docs/handoffs/` is untracked at the repo root: track it, move it or ignore it.',
    done: 'No merged branches left; `git status` is clean.',
  },
]

const README = `# Tare

What is wrong, what is missing and what is next for [Tare](https://github.com/${OWNER}/tare).

## How to read it

| Field | Says |
| --- | --- |
| **Priority** | \`P0 Now\` is wrong on screen today. \`P1 Next\` is the next wave. \`P2 Later\` is real but waits. \`P3 Someday\` is a known limit, written down. |
| **Kind** | Bug, Feature, Known gap (a limit Tare shipped with, said in its docs), Verify (nobody has checked), Chore. |
| **Area** | The feature it lives in, as in \`tare/hooks/features/\`. |
| **Evidence** | Seen by owner, Lead in code, Known limit, Unverified. |
| **Surface** | Desktop, Terminal or Both. |
| **Size** | S: an hour or two. M: a session. L: a design round first. |

## The thread through the top of it

Tare was built one session at a time; it is used two or three at a time. The three P0 bugs and the first P1 item are
likely one story: what is per session, what is shared, and what the desktop app shares that Tare assumes it does not.

## Rules

A fix starts with a failing test. Each item says what done looks like; it is not done until that is seen.
`

const fields = json('project', 'field-list', NUMBER, '--owner', OWNER).fields
const field = (name) => {
  const f = fields.find((x) => x.name === name)
  if (!f) throw new Error(`no field ${name}`)
  return f
}
const option = (name, value) => {
  const o = field(name).options.find((x) => x.name === value)
  if (!o) throw new Error(`no option ${value} in ${name}`)
  return o.id
}
const project = json('project', 'view', NUMBER, '--owner', OWNER).id
const items = json('project', 'item-list', NUMBER, '--owner', OWNER, '--limit', '200').items
const itemOf = (draft) => {
  const it = items.find((x) => x.content?.id === draft)
  if (!it) throw new Error(`no item for ${draft}`)
  return it.id
}

for (const o of ITEMS) {
  const item = itemOf(o.id)
  if (DRY) {
    console.log(`${o.priority}  ${o.kind.padEnd(9)} ${o.area.padEnd(13)} ${o.title}`)
    continue
  }
  gh('project', 'item-edit', '--id', o.id, '--title', o.title, '--body', body(o))
  for (const [name, value] of [['Kind', o.kind], ['Area', o.area], ['Priority', o.priority], ['Size', o.size], ['Surface', o.surface], ['Evidence', o.evidence]]) {
    gh('project', 'item-edit', '--id', item, '--project-id', project, '--field-id', field(name).id, '--single-select-option-id', option(name, value))
  }
  console.log(`ok  ${o.title}`)
}

if (!DRY) {
  gh('project', 'edit', NUMBER, '--owner', OWNER, '--description', 'What is wrong, what is missing and what is next for Tare.', '--readme', README)
  console.log('ok  readme')
}

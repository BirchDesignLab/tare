// One-off, 2026-12-04: turn the draft items of the GitHub project "tare" (BirchDesignLab, #11) into issues in
// BirchDesignLab/tare, label them, and name the pull requests each one comes from in a "Related" section (a `#n` in an
// issue body puts a cross-reference on that pull request's timeline).
//
//   node scripts/project/drafts-to-issues.mjs          # apply
//   node scripts/project/drafts-to-issues.mjs --dry    # print what would change
//
// Safe to run again: an item that is already an issue is not converted twice, and a body that already has a Related
// section is left alone. After this, populate-board.mjs (which edits drafts by id) no longer applies.

import { execFileSync } from 'node:child_process'

const OWNER = 'BirchDesignLab'
const REPO = 'tare'
const NUMBER = '11'
const DRY = process.argv.includes('--dry')

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' })
const gql = (query, vars = {}) =>
  JSON.parse(gh('api', 'graphql', '-f', `query=${query}`, ...Object.entries(vars).flatMap(([k, v]) => ['-f', `${k}=${v}`]))).data

// Title -> the pull requests it comes from, with why.
const RELATED = {
  "The band draws another look's gauge": [[25, 'added the looks and the look-aware gauge']],
  "The look's backdrop drifts from the real numbers": [[25, 'added the looks and their state']],
  'Compact from Tare does not behave like /compact': [[25, 'the Compact button on the band'], [15, 'the compaction-loop breaker']],
  'Two or three sessions side by side': [[15, 'sessions, turf and the board'], [9, 'earlier cross-session fixes'], [25, "a look's Keep is mirrored to other sessions"]],
  'The fancy terminal: a full treatment per look': [[25, 'the looks, desktop first']],
  "radar missed a PR's CI finish": [[25, 'the PR whose CI finish was missed'], [10, 'stakes'], [18, "a PR stakes its own branch"]],
  'Open sessions keep old plugin code after an update': [[15, 'presence files'], [10, 'the stake that ended stray wakes']],
  'CHANGELOG: 1.5 and 1.6 have no headings': [[25, '1.6.0'], [26, '1.6.1']],
  'turf: the ask never shows in the desktop app': [[21, 'the safe choice listed first; the desktop probe'], [15, 'turf']],
  'fanout: the concurrency cap ignores background agents': [[23, 'background reports are sized'], [15, 'fanout']],
  "turf: a peer's edit can go unseen for 20 seconds": [[23, 'cut the lag from 35 s to the 20 s read cache']],
  'Assumptions nobody has checked': [[15, 'where most of them were made']],
  'Desktop look-see: what nobody has looked at yet': [[25, 'the redesign and its look-see list']],
  'Tests: the full suite times out under load': [[25, 'timer-walk tests raised to 15 s'], [15, 'first seen']],
  'The plugin icon, the social card and a docs site': [[25, 'the docs redesign'], [8, 'the current mark']],
  'condense: a condensed run loses its read-only flag': [[15, 'condense, with the limit noted']],
  "sdd: a foreign commit under an agent's own is not caught": [[12, 'the review that left this gap']],
  'shadow-undo: nested repos, submodules and the HEAD race': [[12, 'nested contents are reported since then']],
  'inbox-batcher: a hard kill can lose a message': [[12, 'the review that left this gap']],
  'tiering-guard can upgrade an agent pinned to a cheap model': [[12, 'the review that found it']],
  'Cleanup: merged branches and the handoffs folder': [[25, 'branch `redesign`'], [26, 'branch `node24-sdd`']],
}

const LABEL = { Bug: 'bug', Feature: 'enhancement' }

const repo = JSON.parse(gh('repo', 'view', `${OWNER}/${REPO}`, '--json', 'id')).id
const items = JSON.parse(gh('project', 'item-list', NUMBER, '--owner', OWNER, '--limit', '200', '--format', 'json')).items

for (const it of items) {
  const title = it.title
  const related = RELATED[title]
  if (related === undefined) {
    console.log(`skip (no mapping): ${title}`)
    continue
  }
  let number = it.content?.number
  if (it.content?.type === 'DraftIssue') {
    if (DRY) {
      console.log(`convert  ${title}  -> ${related.map(([n]) => `#${n}`).join(' ')}`)
      continue
    }
    const out = gql(
      'mutation($item:ID!,$repo:ID!){ convertProjectV2DraftIssueItemToIssue(input:{itemId:$item, repositoryId:$repo}){ item { content { ... on Issue { number } } } } }',
      { item: it.id, repo },
    )
    number = out.convertProjectV2DraftIssueItemToIssue.item.content.number
  }
  if (number === undefined || DRY) continue
  const ref = `${OWNER}/${REPO}`
  const body = JSON.parse(gh('issue', 'view', String(number), '-R', ref, '--json', 'body')).body ?? ''
  if (!body.includes('### Related')) {
    const lines = related.map(([n, why]) => `- #${n}: ${why}`).join('\n')
    gh('issue', 'edit', String(number), '-R', ref, '--body', `${body.trimEnd()}\n\n### Related\n${lines}\n`)
  }
  const labels = [LABEL[it.kind], it.area === 'docs' ? 'documentation' : undefined].filter(Boolean)
  if (labels.length > 0) gh('issue', 'edit', String(number), '-R', ref, '--add-label', labels.join(','))
  console.log(`#${number}  ${title}  -> ${related.map(([n]) => `#${n}`).join(' ')}${labels.length ? `  [${labels.join(', ')}]` : ''}`)
}

// Prints a compact outline of the mod (function hooks) API from the engine's claude-code.d.ts:
// every hookable event with the first sentence of its doc, then every `$` call by noun.
// Why: the declaration file is ~850 KB; idea and design sessions need the surface, not the file.
// Re-run after an engine update to see what moved.
// Usage: node scripts/probes/api-surface.mjs [path to claude-code.d.ts]
//   With no path, the newest one the plugin-authoring skill wrote under %TEMP%\claude\bundled-skills is used.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

function newestDts() {
  const base = join(process.env.TEMP ?? '', 'claude', 'bundled-skills');
  const found = [];
  for (const version of existsSync(base) ? readdirSync(base) : []) {
    for (const hash of readdirSync(join(base, version))) {
      const file = join(base, version, hash, 'plugin-authoring', 'types', 'claude-code.d.ts');
      if (existsSync(file)) found.push({ file, at: statSync(file).mtimeMs });
    }
  }
  found.sort((a, b) => b.at - a.at);
  if (!found[0]) throw new Error('No claude-code.d.ts found: load the plugin-authoring skill in a session first.');
  return found[0].file;
}

const file = process.argv[2] ?? newestDts();
const lines = readFileSync(file, 'utf8').split(/\r?\n/);

// First sentence of a doc comment, joined from its lines.
function firstSentence(doc) {
  const text = doc.join(' ').replace(/\s+/g, ' ').trim();
  const cut = text.search(/\.\s|\.$/);
  return cut === -1 ? text : text.slice(0, cut + 1);
}

// Walks the block opened at `start` (a line ending in `{`), yielding members at the wanted depths
// with the doc comment that precedes each one. Braces inside comments are ignored.
function* members(start, maxDepth) {
  let depth = 0;
  let inDoc = false;
  let doc = [];
  const path = [];
  for (let i = start; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (inDoc) {
      if (line.includes('*/')) inDoc = false;
      else if (!line.startsWith('* @')) doc.push(line.replace(/^\*\s?/, ''));
      continue;
    }
    if (line.startsWith('/**')) {
      doc = [];
      if (!line.includes('*/')) inDoc = true;
      else doc.push(line.replace(/^\/\*\*|\*\/$/g, '').trim());
      continue;
    }
    if (line.startsWith('//')) continue;
    const m = line.match(/^(?:readonly\s+)?'?([A-Za-z_$][\w$.]*)'?\??\s*[:(]/);
    if (m && depth >= 1 && depth <= maxDepth) {
      path.length = depth - 1;
      path.push(m[1]);
      yield { depth, name: path.join('.'), doc: firstSentence(doc) };
      doc = [];
    }
    for (const ch of line.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '')) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
    if (depth === 0 && i > start) return;
  }
}

function lineOf(pattern) {
  const i = lines.findIndex((l) => pattern.test(l));
  if (i === -1) throw new Error(`Not found in ${file}: ${pattern}`);
  return i;
}

console.log(`# Mod API surface (${lines[0].replace(/^\/\/\s*/, '')})\n`);

// The event input map: the type whose keys are every hookable event (it holds 'turn.step': TurnStepInput).
const inputMapKey = lineOf(/^\s*'turn\.step': TurnStepInput;/);
let mapStart = inputMapKey;
while (!/=\s*\{\s*$|interface \w+ \{\s*$/.test(lines[mapStart])) mapStart--;
console.log('## Events (on(pattern, hook))\n');
for (const m of members(mapStart, 1)) console.log(`- \`${m.name}\`: ${m.doc}`);

console.log('\n## `$` calls (CoreEngineInterface)\n');
for (const m of members(lineOf(/export interface CoreEngineInterface \{/), 2)) {
  if (m.depth === 1) console.log(`\n### $.${m.name}\n${m.doc ? `${m.doc}\n` : ''}`);
  else console.log(`- \`$.${m.name}\`: ${m.doc}`);
}

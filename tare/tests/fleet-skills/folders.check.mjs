// node tare/tests/fleet-skills/folders.check.mjs: the skill folders under tare/skills/ are exactly the fleet-skills
// feature's list (feature.json `skills` and SKILLS in its index.ts), and each SKILL.md names its folder.
// Exit 0 when they agree, 1 naming each difference. Node only, no dependencies.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const tare = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const feature = join(tare, 'hooks', 'features', 'fleet-skills')
const folders = readdirSync(join(tare, 'skills'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()
const listed = [...JSON.parse(readFileSync(join(feature, 'feature.json'), 'utf8')).skills].sort()
const src = readFileSync(join(feature, 'index.ts'), 'utf8')
const m = /export const SKILLS[^=]*=\s*\[([^\]]*)\]/.exec(src)
const constant = m ? [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]).sort() : []
const errors = []
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
if (!same(folders, listed)) errors.push(`feature.json skills [${listed}] != folders [${folders}]`)
if (!same(folders, constant)) errors.push(`index.ts SKILLS [${constant}] != folders [${folders}]`)
for (const f of folders) {
  const file = join(tare, 'skills', f, 'SKILL.md')
  if (!existsSync(file)) errors.push(`${f}: no SKILL.md`)
  else if (!new RegExp(`^name: ${f}\s*$`, 'm').test(readFileSync(file, 'utf8'))) errors.push(`${f}/SKILL.md: name is not ${f}`)
}
for (const e of errors) console.error(`fleet-skills: ${e}`)
console.log(errors.length ? `fleet-skills folders: ${errors.length} problem(s)` : `fleet-skills folders: ${folders.length} skills agree`)
process.exit(errors.length ? 1 : 0)

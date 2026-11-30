// Regenerates every Tare brand asset: the contrast check first, then the feature icons and the plugin
// mark, the brand files in assets/brand/, the levels picture and the ten feature banners.
// Dependency-free; needs only node.
// Usage: node scripts/brand/build-all.mjs
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const steps = ['check-contrast.mjs', 'make-icons.mjs', 'make-brand.mjs', 'make-levels.mjs', 'make-banners.mjs'].map(s => join(HERE, s))
for (const script of steps) {
  console.log(`> node ${script.slice(join(HERE, '..', '..').length + 1).replace(/\\/g, '/')}`)
  try {
    execFileSync(process.execPath, [script], { stdio: 'inherit' })
  } catch {
    console.error(`stopped: ${script} failed`)
    process.exit(1)
  }
}

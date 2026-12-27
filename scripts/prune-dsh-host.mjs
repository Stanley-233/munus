// Only prune the hoisted production tree created by pnpm deploy, never the workspace or store.
import { existsSync, lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { basename, join } from 'node:path'

const host = realpathSync(process.argv[2])
const modules = join(host, 'node_modules')
if (basename(host) !== 'dsh-host' || !existsSync(join(host, 'scripts/dsh-host-bridge.mjs')) ||
    !lstatSync(modules).isDirectory() || !existsSync(join(modules, '@deepseek-ai/dsh/lib/profile-boot.js'))) {
  throw new Error('Expected the published DSH host directory')
}

function isBuildOnly(path) {
  if (/(\.d\.[cm]?ts|\.(?:[cm]?[jt]sx?|css)\.map)$/.test(path)) return true
  // Some dependencies (e.g. node-fetch, debug) run directly from src.
  return /^(?:@deepseek-ai\/dsh[^/]*|zod|openai|@anthropic-ai\/sdk)\/src\//.test(path) ||
    /^(?:@[^/]+\/)?[^/]+\/(?:tests?|__tests__|examples)\//.test(path) ||
    path.startsWith('@deepseek-ai/dsh/docs/') ||
    path === '.modules.yaml' || path === '.pnpm/lock.yaml'
}

let removed = 0
let kept = 0
function prune(dir, prefix) {
  const before = kept
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name)
    const path = prefix + entry.name
    if (entry.isDirectory()) {
      prune(file, entry.name === 'node_modules' ? '' : path + '/')
    } else if (entry.isFile() && isBuildOnly(path)) {
      unlinkSync(file)
      removed++
    } else {
      kept++
    }
  }
  if (before === kept && dir !== modules) rmdirSync(dir)
}

prune(modules, '')
console.log('DSH node_modules: %d files kept, %d build-only files removed', kept, removed)

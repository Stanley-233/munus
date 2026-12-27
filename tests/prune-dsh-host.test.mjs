import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

test('prune only build files from the deployed host, including nested packages', () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'munus-prune-'))
  const host = join(temp.path, 'dsh-host')
  const modules = join(host, 'node_modules')
  const keep = [
    '@deepseek-ai/dsh/lib/profile-boot.js', '@deepseek-ai/dsh/locale/zh.json',
    '@deepseek-ai/dsh-tool/README.md', '@deepseek-ai/dsh-tool/lib/client.js',
    'node-fetch/src/index.js', 'dep/node_modules/debug/src/index.js',
    'dep/node_modules/zod/index.cjs', 'dep/node_modules/zod/LICENSE',
    'native/addon.node', 'native/data.map', 'yaml/dist/doc/index.js',
  ]
  const drop = [
    '@deepseek-ai/dsh/src/boot.ts', '@deepseek-ai/dsh/lib/client.js.map',
    'dep/index.d.ts', 'dep/index.d.mts', 'dep/index.d.cts', 'dep/test/fixture.js',
    'dep/node_modules/zod/src/index.ts', 'dep/node_modules/zod/index.d.cts.map',
  ]
  for (const file of ['../scripts/dsh-host-bridge.mjs', ...keep, ...drop]) {
    const path = join(modules, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '')
  }
  const prune = target => execFileSync(process.execPath, ['scripts/prune-dsh-host.mjs', target],
    { windowsHide: true, stdio: 'pipe' })
  assert.throws(() => prune(temp.path), /Expected the published DSH host/)
  prune(host)
  prune(host)
  for (const file of keep) assert.ok(existsSync(join(modules, file)), file)
  for (const file of drop) assert.ok(!existsSync(join(modules, file)), file)
})

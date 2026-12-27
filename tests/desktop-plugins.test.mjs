import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'

test('desktop plugins validate manifests, persist local data and isolate display port', async t => {
  execFileSync('dotnet', ['build', 'tests/desktop-plugin', '-v:q'], { windowsHide: true })
  execFileSync('dotnet', ['build', 'apps/Munus.Desktop', '-c', 'Debug', '-v:q'], { windowsHide: true })

  const root = await mkdtemp(join(tmpdir(), 'munus-desktop-plugins-'))
  const pluginsDir = join(root, 'plugins')
  const dataDir = join(root, 'data')
  await mkdir(pluginsDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })

  const probeDll = 'tests/desktop-plugin/bin/Debug/net10.0/DesktopProbe.dll'
  async function add(folder, manifest) {
    const dir = join(pluginsDir, folder)
    await mkdir(dir, { recursive: true })
    await copyFile(probeDll, join(dir, 'DesktopProbe.dll'))
    if (manifest) {
      await writeFile(join(dir, 'plugin.json'), JSON.stringify({
        id: folder,
        name: folder,
        version: '0.1.0',
        minDesktopVersion: '0.3.0',
        workbench: [{ id: 'main', label: 'Probe', entry: 'index.html', icon: 'landmark' }],
        munusDataScopes: ['conference.read', 'timeline.read'],
        ...manifest,
      }))
    }
  }

  await add('alpha', {})
  await add('missing-manifest', null)
  await add('future', { minDesktopVersion: '999.0.0' })
  await add('bad-entry', { workbench: [{ id: 'main', label: 'Bad', entry: '../escape.html' }] })
  await add('bad-scope', { munusDataScopes: ['unknown.scope'] })
  await add('dup1', { id: 'dup' })
  await add('dup2', { id: 'dup' })

  const proc = spawn('dotnet', ['apps/Munus.Desktop/bin/Debug/net10.0/Munus.Desktop.dll', '--headless-host'], {
    env: {
      ...process.env,
      MUNUS_DESKTOP_WEB_PORT: '0',
      MUNUS_DESKTOP_DISPLAY_PORT: '0',
      MUNUS_DESKTOP_PLUGINS_DIR: pluginsDir,
      MUNUS_DESKTOP_DATA_DIR: dataDir,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  })
  const exited = once(proc, 'exit')
  t.after(async () => {
    proc.kill()
    await exited
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  let ready
  const lines = createInterface({ input: proc.stdout })
  for await (const line of lines) {
    if (line.startsWith('MUNUS_DESKTOP_HOST_READY:')) {
      ready = JSON.parse(line.slice('MUNUS_DESKTOP_HOST_READY:'.length))
      break
    }
  }
  lines.close()
  proc.stdout.resume()
  assert.ok(ready?.mainUrl && ready?.displayUrl, 'desktop host started')
  const { mainUrl, displayUrl } = ready

  // Catalog lists only valid loaded plugin and exposes display origin.
  const catalogRes = await fetch(`${mainUrl}/_munus/desktop-plugins`)
  assert.equal(catalogRes.status, 200)
  const catalog = await catalogRes.json()
  assert.deepEqual(catalog.plugins.map(p => p.id), ['alpha'])
  assert.equal(catalog.displayOrigin, displayUrl)

  // UI endpoint serves static asset with CORS for opaque sandboxed iframe.
  const uiRes = await fetch(`${mainUrl}/_munus/plugins/alpha/ui/index.html`)
  assert.equal(uiRes.status, 200)
  assert.equal(uiRes.headers.get('access-control-allow-origin'), '*')
  assert.match(await uiRes.text(), /probe-ui/)

  // Local API reads initialized state and guards mutations by Origin.
  const initial = await (await fetch(`${mainUrl}/_munus/plugins/alpha/api/state`)).json()
  assert.equal(initial.value, 'initialized:alpha')

  const forbidden = await fetch(`${mainUrl}/_munus/plugins/alpha/api/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ value: 'hacked' }),
  })
  assert.equal(forbidden.status, 403)

  const updatedRes = await fetch(`${mainUrl}/_munus/plugins/alpha/api/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: mainUrl },
    body: JSON.stringify({ value: 'updated-by-host' }),
  })
  assert.equal(updatedRes.status, 200)
  assert.deepEqual(await updatedRes.json(), { value: 'updated-by-host' })

  // Dual-port isolation: main port rejects display routes, display port rejects all non-display routes.
  assert.equal((await fetch(`${mainUrl}/_munus/plugins/alpha/display/state`)).status, 404)
  assert.equal((await fetch(`${displayUrl}/_munus/desktop-plugins`)).status, 404)
  assert.equal((await fetch(`${displayUrl}/_munus/plugins/alpha/api/state`)).status, 404)
  assert.equal((await fetch(`${displayUrl}/_munus/plugins/alpha/ui/index.html`)).status, 404)

  // Display port serves read-only display routes cleanly.
  const displayRes = await fetch(`${displayUrl}/_munus/plugins/alpha/display/state`)
  assert.equal(displayRes.status, 200)
  assert.deepEqual(await displayRes.json(), { publicValue: 'updated-by-host' })
})

async function buildZipBuffer(folderPath, zipPath) {
  execFileSync('pwsh', ['-NoProfile', '-Command', `Compress-Archive -Path '${folderPath}' -DestinationPath '${zipPath}' -Force`], {
    windowsHide: true,
  })
  return await readFile(zipPath)
}

async function launchHost(env) {
  const proc = spawn('dotnet', ['apps/Munus.Desktop/bin/Debug/net10.0/Munus.Desktop.dll', '--headless-host'], {
    env: {
      ...process.env,
      MUNUS_DESKTOP_WEB_PORT: '0',
      MUNUS_DESKTOP_DISPLAY_PORT: '0',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  })
  const exited = once(proc, 'exit')
  let ready
  const lines = createInterface({ input: proc.stdout })
  for await (const line of lines) {
    if (line.startsWith('MUNUS_DESKTOP_HOST_READY:')) {
      ready = JSON.parse(line.slice('MUNUS_DESKTOP_HOST_READY:'.length))
      break
    }
  }
  lines.close()
  proc.stdout.resume()
  assert.ok(ready?.mainUrl && ready?.displayUrl)
  return {
    ...ready,
    stop: async () => {
      proc.kill()
      await exited
    },
  }
}

test('desktop plugin manager installs, upgrades and uninstalls plugins from GitHub Releases and local zips', async t => {
  execFileSync('dotnet', ['build', 'tests/desktop-plugin', '-v:q'], { windowsHide: true })
  execFileSync('dotnet', ['build', 'apps/Munus.Desktop', '-c', 'Debug', '-v:q'], { windowsHide: true })

  const root = await mkdtemp(join(tmpdir(), 'munus-desktop-gh-install-'))
  const dataDir = join(root, 'data')
  await mkdir(dataDir, { recursive: true })
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }))

  const probeDll = 'tests/desktop-plugin/bin/Debug/net10.0/DesktopProbe.dll'
  async function makePluginZip(version) {
    const stage = join(root, `pkg-${version}`, 'probe-gh')
    await mkdir(stage, { recursive: true })
    await copyFile(probeDll, join(stage, 'DesktopProbe.dll'))
    await writeFile(join(stage, 'plugin.json'), JSON.stringify({
      id: 'probe-gh',
      name: 'GitHub Probe',
      version,
      minDesktopVersion: '0.3.0',
      workbench: [{ id: 'main', label: 'GH Probe', entry: 'index.html', icon: 'landmark' }],
      munusDataScopes: ['conference.read'],
    }))
    return await buildZipBuffer(stage, join(root, `probe-gh-v${version}.zip`))
  }

  const zipV1 = await makePluginZip('0.1.0')
  const zipV2 = await makePluginZip('0.2.0')
  let currentRelease = { tag: 'v0.1.0', assetName: 'probe-gh-v0.1.0.zip', buffer: zipV1 }

  const mockGitHub = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${mockGitHub.address().port}`
    if (req.url === '/repos/demo/munus-probe/releases/latest') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        tag_name: currentRelease.tag,
        html_url: `https://github.com/demo/munus-probe/releases/tag/${currentRelease.tag}`,
        assets: [{
          name: currentRelease.assetName,
          browser_download_url: `${base}/download/${currentRelease.assetName}`,
        }],
      }))
      return
    }
    if (req.url === `/download/${currentRelease.assetName}`) {
      res.writeHead(200, { 'Content-Type': 'application/zip' })
      res.end(currentRelease.buffer)
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise(resolve => mockGitHub.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => mockGitHub.close(() => resolve())))
  const ghApiUrl = `http://127.0.0.1:${mockGitHub.address().port}`

  const env = { MUNUS_DESKTOP_DATA_DIR: dataDir, MUNUS_TEST_GITHUB_API_URL: ghApiUrl }

  // 1. Fresh install from GitHub URL
  const host1 = await launchHost(env)
  try {
    const badRepo = await fetch(`${host1.mainUrl}/_munus/desktop-plugins/install-github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: host1.mainUrl },
      body: JSON.stringify({ repository: 'https://evil.example/a/b' }),
    })
    assert.equal(badRepo.status, 400)

    const installRes = await fetch(`${host1.mainUrl}/_munus/desktop-plugins/install-github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: host1.mainUrl },
      body: JSON.stringify({ repository: 'https://github.com/demo/munus-probe' }),
    })
    assert.equal(installRes.status, 200)
    const installed = await installRes.json()
    assert.equal(installed.metadata.id, 'probe-gh')
    assert.equal(installed.metadata.version, '0.1.0')
    assert.equal(installed.action, 'installed')
  } finally {
    await host1.stop()
  }

  // 2. Restart loads v0.1.0, check update finds v0.2.0, stage upgrade while v0.1.0 is loaded!
  const host2 = await launchHost(env)
  try {
    const cat = await (await fetch(`${host2.mainUrl}/_munus/desktop-plugins`)).json()
    assert.equal(cat.plugins.length, 1)
    assert.equal(cat.plugins[0].id, 'probe-gh')
    assert.equal(cat.plugins[0].version, '0.1.0')
    assert.equal(cat.sources['probe-gh'].repository, 'demo/munus-probe')

    currentRelease = { tag: 'v0.2.0', assetName: 'probe-gh-v0.2.0.zip', buffer: zipV2 }
    const checkRes = await fetch(`${host2.mainUrl}/_munus/desktop-plugins/probe-gh/check-update`, {
      method: 'POST',
      headers: { Origin: host2.mainUrl },
    })
    assert.equal(checkRes.status, 200)
    const check = await checkRes.json()
    assert.equal(check.hasUpdate, true)
    assert.equal(check.latestTag, 'v0.2.0')

    const upgradeRes = await fetch(`${host2.mainUrl}/_munus/desktop-plugins/install-github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: host2.mainUrl },
      body: JSON.stringify({ repository: 'demo/munus-probe' }),
    })
    assert.equal(upgradeRes.status, 200)
    assert.equal((await upgradeRes.json()).action, 'upgraded')
  } finally {
    await host2.stop()
  }

  // 3. Restart applies staged upgrade -> v0.2.0 is active; then uninstall stages removal!
  const host3 = await launchHost(env)
  try {
    const cat = await (await fetch(`${host3.mainUrl}/_munus/desktop-plugins`)).json()
    assert.equal(cat.plugins.length, 1)
    assert.equal(cat.plugins[0].version, '0.2.0')

    const delRes = await fetch(`${host3.mainUrl}/_munus/desktop-plugins/probe-gh`, {
      method: 'DELETE',
      headers: { Origin: host3.mainUrl },
    })
    assert.equal(delRes.status, 200)
    assert.equal((await delRes.json()).pendingRestart, true)
  } finally {
    await host3.stop()
  }

  // 4. Final restart applies staged removal -> plugin gone cleanly!
  const host4 = await launchHost(env)
  try {
    const cat = await (await fetch(`${host4.mainUrl}/_munus/desktop-plugins`)).json()
    assert.deepEqual(cat.plugins, [])
  } finally {
    await host4.stop()
  }
})

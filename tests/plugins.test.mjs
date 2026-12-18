import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { MunusClient } from '../apps/desktop-web/src/api/munusClient.ts'
import { startMeetingServer } from './meeting-server.mjs'

test('directory plugins validate manifests, enforce dependencies and gate routes', async t => {
  execFileSync('dotnet', ['build', 'tests/plugin', '-v:q'], { windowsHide: true })
  const { request, password } = await startMeetingServer(t, async root => {
    async function add(folder, overrides, dll = 'tests/plugin/bin/Debug/net10.0/Probe.dll') {
      const dir = join(root, folder)
      await mkdir(dir)
      await copyFile(dll, join(dir, 'Probe.dll'))
      if (overrides) await writeFile(join(dir, 'plugin.json'), JSON.stringify({
        id: folder, name: folder, version: '1.2.3', minServerVersion: '0.2.0', ...overrides,
      }))
    }
    // Folder order is the reverse of the dependency order.
    await add('a', { id: 'leaf', dependencies: ['middle'] })
    await add('z', { id: 'middle', dependencies: ['registration'] })
    await add('missing-manifest')
    for (const field of ['name', 'id', 'version', 'minServerVersion']) {
      await add('missing-' + field.toLowerCase(), { [field]: undefined })
    }
    await add('future', { minServerVersion: '999.0.0' })
    await add('invalid', { version: 'x' })
    await add('orphan', { dependencies: ['future'] })
    await add('cycle1', { dependencies: ['cycle2'] })
    await add('cycle2', { dependencies: ['cycle1'] })
    await add('copy1', { id: 'duplicate' })
    await add('copy2', { id: 'duplicate' })
    await add('collision', { id: 'conference-audit' })
    await add('bad-dll', {}, join(root, 'registration', 'plugin.json'))
  })
  const { accessToken: admin } = await request(null, 'POST', '/auth/login', { username: 'chair', password })
  const list = async () => Object.fromEntries((await request(admin, 'GET', '/admin/plugins')).map(p => [p.key, p]))
  const set = (id, enabled, status = 204) => request(admin, 'PUT', '/admin/plugins/' + id, { enabled }, status)
  const initial = await list()
  assert.deepEqual(Object.keys(initial).sort(), ['attachments', 'conference-audit', 'file', 'leaf', 'middle', 'registration'])
  assert.deepEqual(initial.file.dependents.sort(), ['attachments', 'registration'])
  assert.deepEqual(initial.registration.dependencies, ['file'])
  assert.deepEqual(initial.attachments.dependencies, ['file'])
  assert.equal(initial.registration.external, true)
  assert.equal(initial.leaf.version, '1.2.3')
  assert.deepEqual(initial.registration.dependents, ['middle'])
  assert.deepEqual(initial.leaf.dependencies, ['middle'])
  assert.ok(initial.middle.blockedReason)
  await set('leaf', true, 409)
  await set('middle', true, 409)
  await set('registration', true, 409)
  await set('file', true)
  await set('file', false, 409)
  await set('registration', true)
  assert.ok((await list()).registration.blockedReason)
  await set('registration', false, 409)
  await set('middle', true)
  await request(admin, 'GET', '/leaf/ping', undefined, 403)
  await set('leaf', true)
  await request(null, 'GET', '/leaf/ping', undefined, 401)
  assert.deepEqual(await request(admin, 'GET', '/leaf/ping'), { ok: true })
  const meeting = await request(admin, 'POST', '/workspaces', { name: 'Test' }, 201)
  const base = '/workspaces/' + meeting.id
  assert.deepEqual(await request(admin, 'GET', base + '/leaf/ping'), { ok: true })
  assert.ok((await request(admin, 'GET', base + '/access')).enabledPlugins.includes('leaf'))
  await set('middle', false, 409)
  await set('leaf', false)
  await set('middle', false, 409)
  await request(admin, 'GET', base + '/leaf/ping', undefined, 403)
})

test('ordinary clients can discover installed plugins before joining a meeting', async t => {
  const { request, password, url } = await startMeetingServer(t)
  await request(null, 'GET', '/plugins', undefined, 401)
  const { accessToken } = await request(null, 'POST', '/auth/register', { username: 'reader', password }, 201)
  await request(accessToken, 'GET', '/admin/plugins', undefined, 403)
  const client = new MunusClient()
  client.setSession(accessToken)
  const fetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (path, options) => fetch(new URL(path, url), options))
  const installed = await client.listPlugins()
  assert.deepEqual(installed.map(p => p.id).sort(), ['attachments', 'conference-audit', 'file', 'registration'])
  const registration = installed.find(p => p.id === 'registration')
  assert.equal(registration.enabled, false)
  assert.equal(registration.external, true)
  assert.ok(registration.version)
  assert.equal(installed.find(p => p.id === 'conference-audit').version, null)
  assert.ok(installed.every(p => !('blockedReason' in p) && !('dependents' in p)))
  const { accessToken: admin } = await request(null, 'POST', '/auth/login', { username: 'chair', password })
  await request(admin, 'PUT', '/admin/plugins/file', { enabled: true }, 204)
  await request(admin, 'PUT', '/admin/plugins/registration', { enabled: true }, 204)
  assert.deepEqual((await client.listPlugins()).filter(p => p.enabled).map(p => p.id), ['file', 'registration'])
})

test('without the file plugin both dependent plugins are skipped and the host still starts', async t => {
  const { request, password } = await startMeetingServer(t, async root => {
    const deps = await readFile(join(root, '..', 'Munus.Server.deps.json'), 'utf8')
    assert.ok(!deps.includes('Munus.Registration'))
    assert.ok(!deps.includes('Munus.Attachments'))
    assert.ok(!deps.includes('Munus.File/'))
    await rm(join(root, 'file'), { recursive: true })
  })
  const { accessToken } = await request(null, 'POST', '/auth/login', { username: 'chair', password })
  const plugins = await request(accessToken, 'GET', '/admin/plugins')
  assert.deepEqual(plugins.map(p => p.key), ['conference-audit'])
  assert.deepEqual((await request(accessToken, 'GET', '/plugins')).map(p => p.id), ['conference-audit'])
  await request(accessToken, 'PUT', '/admin/plugins/registration', { enabled: true }, 404)
  await request(accessToken, 'PUT', '/admin/plugins/attachments', { enabled: true }, 404)
})

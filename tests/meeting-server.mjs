import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

// Build Munus.Server before running this file. Each run owns its database and port.
export async function startMeetingServer(t, preparePlugins) {
  const dir = await mkdtemp(join(tmpdir(), 'munus-conference-test-'))
  let dll = process.env.MUNUS_TEST_SERVER_DLL ??
    fileURLToPath(new URL('../server/Munus.Server/bin/Debug/net10.0/Munus.Server.dll', import.meta.url))
  if (preparePlugins) {
    const app = join(dir, 'app')
    try {
      await cp(dirname(dll), app, { recursive: true })
      await preparePlugins(join(app, 'plugins'))
      dll = join(app, 'Munus.Server.dll')
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      throw error
    }
  }
  const password = crypto.randomUUID()
  const server = spawn('dotnet', [dll, '--urls', 'http://127.0.0.1:0'], {
    cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, Munus__DataDirectory: dir, Munus__Bootstrap__Username: 'chair',
      Munus__Bootstrap__Password: password, Munus__Registration__DailyLimitPerUser: '3', Logging__LogLevel__Default: 'Warning',
      'Logging__LogLevel__Microsoft.Hosting.Lifetime': 'Information' },
  })
  const exited = once(server, 'exit')
  t.after(async () => {
    server.kill()
    await exited
    await rm(dir, { recursive: true, force: true })
  })
  let url
  const lines = createInterface({ input: server.stdout })
  for await (const line of lines) {
    url = line.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/)?.[1]
    if (url) break
  }
  assert.ok(url, 'server started')
  server.stdout.resume()
  const request = async (token, method, path, body, expected = 200, source = 'api') => {
    const response = await fetch(url + '/api/v1' + path, {
      method, headers: { 'Content-Type': 'application/json', 'X-Munus-Client': source,
        ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body),
    })
    const text = await response.text()
    if (Array.isArray(expected)) {
      assert.ok(expected.includes(response.status), method + ' ' + path + ' ' + text)
      return response.status
    }
    assert.equal(response.status, expected, method + ' ' + path + ' ' + text)
    return text && JSON.parse(text)
  }
  return { dir, url, request, password }
}

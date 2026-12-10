import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { bindInstructionTools, conferenceRpcFetch } from '../apps/desktop-web/src/dsh/instructionTools.ts'
import { MunusClient } from '../apps/desktop-web/src/api/munusClient.ts'

const require = createRequire(new URL('../apps/desktop-web/package.json', import.meta.url))
const fromApp = specifier => import(pathToFileURL(require.resolve(specifier)).href)

// Run the production web profile and browser RPC hook. Only model output and
// the browser's same-origin proxy are simulated; tool dispatch and SQLite are real.
export async function checkDshTools({ dir, url, conference, other, chair, delegate, request }) {
  process.env.DSH_HOME = join(dir, 'dsh')
  await mkdir(process.env.DSH_HOME)
  const scripts = new URL('../apps/desktop-web/scripts/', import.meta.url)
  process.env.MUNUS_SKILLS_DIR = fileURLToPath(new URL('skills/', scripts))
  const { runProfile } = await fromApp('@deepseek-ai/dsh/profile-boot')
  const { loadLayeredEnv } = await fromApp('@deepseek-ai/dsh-app-boot')
  const { ctx } = await runProfile({ environment: loadLayeredEnv('dsh'), profile: 'web',
    patchFiles: [fileURLToPath(new URL('munus.patch.yml', scripts))], args: ['--no-open', '--host', '127.0.0.1', '--port', '0'] })
  const nativeFetch = globalThis.fetch
  const nativeSocket = globalThis.WebSocket
  const ws = require('ws')
  const credential = crypto.randomUUID()
  let unbind
  try {
    await ctx.get('loader')?.await()
    const origin = ctx.webServer.getOrigin()
    const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
    ctx.connection.authentication.register({ authenticate: req =>
      req.headers['x-test-owner'] === credential ? peer : undefined })
    globalThis.document = { baseURI: origin + '/' }
    globalThis.location = new URL(origin)
    globalThis.WebSocket = class extends ws {
      constructor(address) { super(address, { headers: { 'x-test-owner': credential } }) }
    }
    globalThis.fetch = (input, init) => {
      const target = new URL(input, origin)
      if (target.origin !== new URL(origin).origin) return nativeFetch(input, init)
      if (target.pathname.startsWith('/api/v1/')) return nativeFetch(url + target.pathname + target.search, init)
      return nativeFetch(target, { ...init, headers: { ...init?.headers, 'x-test-owner': credential } })
    }
    const { sessionId } = await ctx.sessionController.create({ cwd: dir, agentPreset: 'standard' }, new AbortController().signal)
    const agent = ctx.agents.get(sessionId)
    agent.model.select({ provider: 'munus-test', model: 'scripted' })
    const tools = ['list_instruction', 'get_instruction', 'submit_instruction', 'resubmit_instruction', 'review_instruction']
    let steps, catalogs, beforeReply
    const outcomes = new Map()
    ctx.on('tools/result', (exec, result) => outcomes.set(exec.name, result))
    ctx.on('llm/stream', async function* (options) {
      catalogs.push(options.tools.map(tool => tool.name).filter(name => tools.includes(name)).sort())
      const next = steps.shift()
      if (beforeReply) { beforeReply(); beforeReply = undefined }
      if (next) {
        const [name, args] = next
        const block = { type: 'tool-call', id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: block.id, name, argumentsDelta: block.arguments }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: 'Done' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Done' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    })
    const prompt = async (...calls) => {
      steps = calls
      catalogs = []
      const response = await conferenceRpcFetch('api/session/prompt', { method: 'POST',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request',
          method: 'session/prompt', rpcId: crypto.randomUUID(), payload: { args: { request: {
            sessionId, requestId: crypto.randomUUID(), mode: 'queue', content: [{ type: 'text', text: 'Test instruction tools' }] } } } }) })
      assert.equal((await response.json()).result.ok, true)
      await agent.whenIdle()
      assert.ok(catalogs.length > 0, 'model received tool declarations')
      return catalogs[0]
    }
    const client = new MunusClient()
    const select = (account, room = conference) => {
      unbind?.()
      client.setSession(account.accessToken)
      unbind = bindInstructionTools(client, room.id, room.name, account.user.username)
    }
    assert.deepEqual(await prompt(), [])
    select(delegate)
    const draft = { title: 'DSH integration', content: 'First proposal' }
    assert.deepEqual(await prompt(['submit_instruction', draft]), tools.slice(0, 4).sort())
    const base = '/workspaces/' + conference.id + '/instructions'
    const created = (await request(delegate.accessToken, 'GET', base + '/search?query=DSH+integration')).items[0]
    assert.ok(created, 'DSH submitted instruction into the selected conference')
    select(chair)
    assert.deepEqual(await prompt(['list_instruction', { query: draft.title, statuses: ['submitted'], mode: 'count' }],
      ['get_instruction', { id: created.id }],
      ['review_instruction', { id: created.id, expectedVersion: created.version, decision: 'returned',
        feedback: 'Please revise', internalNote: 'Chair only' }]), [...tools].sort())
    assert.deepEqual(outcomes.get('list_instruction').value, { total: 1 })
    assert.equal(outcomes.get('get_instruction').value.revisions[0].content, draft.content)
    await prompt(['review_instruction', { id: created.id, expectedVersion: created.version, decision: 'approved' }])
    assert.match(JSON.stringify(outcomes.get('review_instruction').error), /409/)
    select(delegate)
    const returned = await request(delegate.accessToken, 'GET', base + '/' + created.id)
    assert.equal(returned.status, 'returned')
    await prompt(['get_instruction', { id: created.id }],
      ['resubmit_instruction', { id: created.id, expectedVersion: returned.version, ...draft, content: 'Revised' }])
    assert.ok(!JSON.stringify(outcomes.get('get_instruction').value).includes('Chair only'))
    const revised = await request(delegate.accessToken, 'GET', base + '/' + created.id)
    assert.equal(revised.revisionNumber, 2)
    assert.ok(!JSON.stringify(revised).includes('Chair only'))
    const audit = await request(chair.accessToken, 'GET', '/workspaces/' + conference.id + '/audit?targetId=' + created.id)
    assert.deepEqual(audit.map(x => [x.source, x.actorId]), [
      ['agent', delegate.user.id], ['agent', chair.user.id], ['agent', delegate.user.id],
    ])
    select(chair)
    beforeReply = () => select(chair, other)
    await prompt(['submit_instruction', { title: 'Stale call', content: 'Should not be submitted' }])
    for (const room of [conference, other]) {
      const counts = await request(chair.accessToken, 'GET', '/workspaces/' + room.id + '/instructions/search?query=Stale+call&mode=count')
      assert.equal(counts.total, 0)
    }
    unbind()
    assert.deepEqual(await prompt(), [])
  } finally {
    unbind?.()
    globalThis.fetch = nativeFetch
    globalThis.WebSocket = nativeSocket
    delete globalThis.document
    delete globalThis.location
    await ctx.fiber.dispose()
  }
}

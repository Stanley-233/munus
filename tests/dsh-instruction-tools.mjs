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
    const designTools = ['list_instruction_templates', 'get_instruction_template', 'list_message_tags', 'list_messages', 'get_message',
      'list_message_templates', 'save_message_template', 'archive_message_template',
      'get_instruction_intake', 'set_instruction_intake',
      'get_timeline', 'list_time_anchors', 'update_timeline', 'get_round_state', 'get_round_plan', 'publish_round_plan', 'control_round',
      'publish_instruction_template', 'archive_instruction_template', 'set_default_instruction_template', 'manage_message_tag', 'publish_message', 'list_message_recipients']
    let designCatalog, registrationCatalog
    let steps, catalogs, beforeReply
    const outcomes = new Map()
    ctx.on('tools/result', (exec, result) => outcomes.set(exec.name, result))
    ctx.on('llm/stream', async function* (options) {
      registrationCatalog = options.tools.map(tool => tool.name).filter(name => name.includes('registration')).sort()
      designCatalog = options.tools.map(tool => tool.name).filter(name => designTools.includes(name)).sort()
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
    await prompt(['get_round_state', {}], ['get_round_plan', {}])
    assert.equal(outcomes.get('get_round_state').value.status, 'manual')
    const planVersion = outcomes.get('get_round_plan').value.version
    await prompt(['publish_round_plan', { expectedVersion: planVersion, steps: [{ key: 'draft', name: '测试', intake: 'all' }], loop: { firstKey: 'draft', lastKey: 'draft', cycles: 3 } }],
      ['control_round', { expectedVersion: planVersion + 1, action: 'start' }],
      ['control_round', { expectedVersion: planVersion + 2, action: 'advance' }], ['get_round_state', {}],
      ['control_round', { expectedVersion: planVersion + 3, action: 'exitLoop' }],
      ['publish_round_plan', { expectedVersion: planVersion + 4, steps: [] }])
    assert.equal(outcomes.get('get_round_state').value.current.cycleNumber, 2)
    assert.equal(outcomes.get('publish_round_plan').value.version, planVersion + 5)
    await prompt(['get_timeline', {}])
    const timeline = outcomes.get('get_timeline').value
    assert.equal(timeline.anchor, null)
    await prompt(['update_timeline', { expectedVersion: timeline.version, action: 'setTime', rate: 0,
      time: { era: 'BCE', year: 450, month: 7, day: 28, hour: 8 } }], ['list_time_anchors', {}])
    assert.equal(outcomes.get('list_time_anchors').value.items[0].simulationAtMs, -76318300800000)
    assert.deepEqual(await prompt(['list_instruction', { query: draft.title, statuses: ['submitted'], mode: 'count' }],
      ['get_instruction', { id: created.id }],
      ['review_instruction', { id: created.id, expectedVersion: created.version, decision: 'returned',
        feedback: 'Please revise', internalNote: 'Chair only' }]), [...tools].sort())
    assert.deepEqual(outcomes.get('list_instruction').value, { total: 1 })
    assert.equal(outcomes.get('get_instruction').value.revisions[0].content, draft.content)
    await prompt(['review_instruction', { id: created.id, expectedVersion: created.version, decision: 'approved' }])
    assert.match(JSON.stringify(outcomes.get('review_instruction').error), /409/)
    await prompt(['set_instruction_intake', { paused: true }])
    assert.deepEqual(outcomes.get('set_instruction_intake').value, { paused: true })
    select(delegate)
    const returned = await request(delegate.accessToken, 'GET', base + '/' + created.id)
    assert.equal(returned.status, 'returned')
    await prompt(['get_instruction_intake', {}], ['submit_instruction', draft],
      ['resubmit_instruction', { id: created.id, expectedVersion: returned.version, ...draft }])
    assert.ok(designCatalog.includes('get_round_state') && !designCatalog.includes('get_round_plan') && !designCatalog.includes('control_round') && !designCatalog.includes('publish_round_plan'))
    assert.ok(!designCatalog.includes('set_instruction_intake'))
    assert.ok(designCatalog.includes('get_timeline') && !designCatalog.includes('update_timeline') && !designCatalog.includes('list_time_anchors'))
    assert.deepEqual(outcomes.get('get_instruction_intake').value, { paused: true })
    for (const tool of ['submit_instruction', 'resubmit_instruction'])
      assert.match(JSON.stringify(outcomes.get(tool).error), /已暂停指令提交/)
    select(chair)
    await prompt(['set_instruction_intake', { paused: false }])
    select(delegate)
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
    select(chair)
    const definition = { name: '照会', titleMode: 'fixed', titlePattern: '【{席位}】{subject}', allowAttachments: true,
      fields: [{ key: 'subject', label: '事由', description: '简述来函目的。', kind: 'text', required: true },
        { key: 'field1', label: 'field1', kind: 'text' }] }
    await prompt(['publish_instruction_template', { definition }], ['manage_message_tag', { action: 'create', name: '简报' }],
      ['save_message_template', { name: '简报', title: '每日{1}', content: '{议程}' }], ['list_message_templates', {}])
    assert.deepEqual(designCatalog, [...designTools].sort())
    const template = outcomes.get('publish_instruction_template').value
    const tag = outcomes.get('manage_message_tag').value
    assert.ok(template.id && tag.id)
    const brief = outcomes.get('list_message_templates').value.items[0]
    assert.equal(brief.id, outcomes.get('save_message_template').value.id)
    await prompt(['publish_message', { templateId: brief.id, templateVersion: brief.version, fieldValues: { 1: '简报', 议程: '议程安排' },
      tagIds: [tag.id], audience: 'conference' }])
    const message = outcomes.get('publish_message').value
    assert.equal(message.title, '每日简报')
    assert.equal(message.content, '议程安排')
    select(delegate)
    await prompt(['get_instruction_template', { id: template.id }], ['list_messages', { tagId: tag.id }], ['get_message', { id: message.id }])
    assert.ok(!designCatalog.includes('publish_instruction_template') && !designCatalog.includes('manage_message_tag'))
    assert.ok(!designCatalog.some(tool => tool.includes('message_template')))
    assert.equal(outcomes.get('get_instruction_template').value.definition.name, '照会')
    assert.equal(outcomes.get('get_instruction_template').value.definition.allowAttachments, true)
    assert.equal(outcomes.get('get_instruction_template').value.definition.fields[0].description, '简述来函目的。')
    assert.equal(outcomes.get('list_messages').value.items[0].id, message.id)
    assert.equal(outcomes.get('get_message').value.tags[0].id, tag.id)
    await prompt(['submit_instruction', { templateId: template.id, templateVersion: 1, fieldValues: { subject: '延长会期' } }])
    assert.ok(outcomes.get('submit_instruction').value.id)
    select(chair)
    await prompt(['get_instruction_template', { id: template.id }])
    const current = outcomes.get('get_instruction_template').value
    const updatedDefinition = { ...current.definition, titlePattern: '【{席位简称}】{席位} · {会期}：{field1} / field{1}',
      fields: current.definition.fields.map(f => f.key === 'field1'
        ? { ...f, label: '议题', required: true, description: '填写讨论的议题全称。' } : f) }
    await prompt(['publish_instruction_template', { id: template.id, expectedVersion: current.version, definition: updatedDefinition }])
    const update = outcomes.get('publish_instruction_template')
    assert.ok(update.value, JSON.stringify(update.error))
    assert.equal(update.value.version, current.version + 1)
    select(delegate)
    await prompt(['get_instruction_template', { id: template.id }])
    const revisedTemplate = outcomes.get('get_instruction_template').value
    assert.deepEqual(revisedTemplate.definition.fields.map(f => f.label), ['事由', '议题'])
    assert.equal(revisedTemplate.definition.fields[1].description, '填写讨论的议题全称。')
    await prompt(['submit_instruction', { templateId: template.id, templateVersion: revisedTemplate.version, fieldValues: { subject: '大会', field1: '预算' } }])
    await prompt(['get_instruction', { id: outcomes.get('submit_instruction').value.id }])
    assert.equal(outcomes.get('get_instruction').value.revisions[0].title, '【FR】France · 整场会议：预算 / 预算')
    select(chair)
    await prompt(['archive_instruction_template', { id: template.id }])
    assert.ok(outcomes.get('archive_instruction_template').value.archived)
    assert.deepEqual(registrationCatalog, [])
    const local = '/workspaces/' + conference.id + '/registration'
    await request(chair.accessToken, 'PUT', '/admin/plugins/file', { enabled: true }, 204)
    await request(chair.accessToken, 'PUT', '/admin/plugins/registration', { enabled: true }, 204)
    await request(chair.accessToken, 'PUT', local + '/enabled', { enabled: true }, 204)
    await prompt(['get_registration_form', {}])
    assert.deepEqual(registrationCatalog, ['analyze_registration', 'get_registration_form', 'save_registration_form'])
    const signup = { title: '报名表', fields: [
      { key: 'first', label: '第一志愿', kind: 'select', options: ['A', 'B'], required: true },
      { key: 'why', label: '动机', kind: 'textarea' }, { key: 'upload', label: '报名材料', kind: 'file' },
    ] }
    const version = outcomes.get('get_registration_form').value.version
    await prompt(['save_registration_form', { definition: signup, expectedVersion: version, publish: false }])
    const draftForm = outcomes.get('save_registration_form').value
    assert.equal(draftForm.published, false)
    await prompt(['save_registration_form', { definition: signup, expectedVersion: draftForm.version, publish: true }])
    const publicForm = outcomes.get('save_registration_form').value
    assert.equal(publicForm.published, true)
    await prompt(['save_registration_form', { definition: signup, expectedVersion: publicForm.version, publish: false }])
    assert.match(JSON.stringify(outcomes.get('save_registration_form').error), /报名表已发布/)
    const body = new FormData()
    body.set('data', JSON.stringify({ version: publicForm.version, values: { first: 'A', why: '关注气候变化' } }))
    assert.equal((await nativeFetch(url + '/api/v1/registration/' + publicForm.publicId, { method: 'POST', body })).status, 200)
    await prompt(['analyze_registration', { fields: ['why'], mode: 'rows' }])
    assert.deepEqual(outcomes.get('analyze_registration').value.rows[0].values, { why: ['关注气候变化'] })
    await prompt(['analyze_registration', { fields: ['first'] }])
    assert.equal(outcomes.get('analyze_registration').value.counts[0].items[0].count, 1)
    const log = await request(chair.accessToken, 'GET', '/workspaces/' + conference.id + '/audit?targetId=' + conference.id)
    assert.ok(log.some(row => row.action === 'registration.analyzed' && row.source === 'agent'))
    assert.ok(!JSON.stringify(log).includes('关注气候变化'))
    select(delegate)
    await prompt()
    assert.deepEqual(registrationCatalog, [])
    await request(chair.accessToken, 'PUT', '/admin/plugins/registration', { enabled: false }, 204)
    select(chair)
    await prompt()
    assert.deepEqual(registrationCatalog, [])
    unbind()
    assert.deepEqual(await prompt(), [])
    assert.deepEqual(designCatalog, [])
  } finally {
    unbind?.()
    globalThis.fetch = nativeFetch
    globalThis.WebSocket = nativeSocket
    delete globalThis.document
    delete globalThis.location
    await ctx.fiber.dispose()
  }
}

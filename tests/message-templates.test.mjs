import assert from 'node:assert/strict'
import test from 'node:test'
import { MunusClient } from '../apps/desktop-web/src/api/munusClient.ts'
import { previewMessage } from '../apps/desktop-web/src/api/messageTemplate.ts'
import { startMeetingServer } from './meeting-server.mjs'

test('a publisher can send a battle report from the current conference template', async t => {
  const { url, request, password } = await startMeetingServer(t)
  const original = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (path, init) => original(new URL(path, url), init))
  const owner = await request(null, 'POST', '/auth/login', { username: 'chair', password })
  const admin = owner.accessToken
  const meeting = await request(admin, 'POST', '/workspaces', { name: 'Council' }, 201)
  const other = await request(admin, 'POST', '/workspaces', { name: 'Other' }, 201)
  const base = '/workspaces/' + meeting.id
  const join = async username => {
    const login = await request(null, 'POST', '/auth/register', { username, password }, 201)
    const { token } = await request(admin, 'POST', base + '/invitations', {}, 201)
    await request(login.accessToken, 'POST', '/invitations/accept', { token })
    return login
  }
  const chair = await join('publisher')
  const delegate = await join('reader')
  const group = await request(admin, 'POST', base + '/groups', { name: 'Press',
    permissionKeys: ['conference.messages.publish'] }, 201)
  await request(admin, 'PUT', base + '/groups/' + group.id + '/members/' + chair.user.id, undefined, 204)
  function api(session, room = meeting) {
    const client = new MunusClient()
    client.setSession(session.accessToken)
    return client.conference(room.id)
  }
  const manager = api(owner)
  const publisher = api(chair)
  const reader = api(delegate)
  const draft = { name: '战报', title: '战报 · {1}', content: '{胜方}在{1}获胜。\n{2} {{原文}} {胜方}' }
  const fieldValues = { 1: '北港', 2: '损失 3 艘船。{胜方} $&', 胜方: '蓝方' }
  await assert.rejects(publisher.saveMessageTemplate(draft), { status: 403 })
  await assert.rejects(reader.messageTemplates(), { status: 403 })
  await assert.rejects(manager.saveMessageTemplate({ ...draft, title: ' ' }), { status: 400 })
  const template = await manager.saveMessageTemplate(draft)
  await assert.rejects(manager.saveMessageTemplate(draft), { status: 409 })
  assert.deepEqual(await publisher.messageTemplates(), [template])
  assert.deepEqual(await api(owner, other).messageTemplates(), [])
  await assert.rejects(api(owner, other).saveMessageTemplate(draft, template), { status: 404 })
  const foreign = await api(owner, other).saveMessageTemplate(draft)

  const tag = await manager.saveTag('海战')
  const input = { templateId: template.id, templateVersion: template.version, fieldValues, tagIds: [tag.id],
    audience: 'recipients', recipients: [{ userId: delegate.user.id }] }
  await assert.rejects(manager.publish(input), { status: 403 })
  await assert.rejects(publisher.publish({ ...input, templateId: foreign.id }), { status: 404 })
  await assert.rejects(publisher.publish({ ...input, fieldValues: { 1: '北港' } }), { status: 400 })
  await assert.rejects(publisher.publish({ ...input, title: '手写' }), { status: 400 })
  await assert.rejects(publisher.publish({ ...input, fieldValues: { ...fieldValues, 1: 'a'.repeat(250) } }), { status: 400 })
  assert.deepEqual(await publisher.messages(), [])

  const preview = previewMessage(template, fieldValues)
  assert.deepEqual(preview.fields, ['1', '胜方', '2'])
  assert.equal(preview.complete, true)
  assert.equal(previewMessage(template).complete, false)
  const sent = await publisher.publish(input)
  assert.equal(sent.title, '战报 · 北港')
  assert.equal(sent.content, '蓝方在北港获胜。\n损失 3 艘船。{胜方} $& {原文} 蓝方')
  assert.equal(sent.title, preview.title)
  assert.equal(sent.content, preview.content)
  await assert.rejects(manager.message(sent.id), { status: 404 })
  const received = await reader.message(sent.id)
  assert.equal(received.tags[0].id, tag.id)
  assert.ok(!('fieldValues' in received))

  const edited = await manager.saveMessageTemplate({ ...draft, content: '最新战况' }, template)
  await assert.rejects(manager.saveMessageTemplate(draft, template), { status: 409 })
  await assert.rejects(publisher.publish(input), { status: 409 })
  const latest = await publisher.publish({ templateId: edited.id, fieldValues: { 1: '北港' }, audience: 'conference' })
  assert.equal(latest.content, '最新战况')
  await assert.rejects(publisher.archiveMessageTemplate(template.id), { status: 403 })
  await manager.archiveMessageTemplate(template.id)
  assert.deepEqual(await publisher.messageTemplates(), [])
  await assert.rejects(publisher.publish(input), { status: 404 })
  assert.equal((await reader.message(sent.id)).content, sent.content)
  const fixed = await manager.saveMessageTemplate({ name: '战报', title: '休战', content: '战斗结束' })
  assert.equal((await publisher.publish({ templateId: fixed.id, audience: 'conference' })).content, '战斗结束')
  const repeated = await manager.saveMessageTemplate({ name: '重复', title: '结果', content: '{1}'.repeat(500) })
  const long = { 1: 'x'.repeat(5000) }
  assert.equal(previewMessage(repeated, long).content, null)
  await assert.rejects(publisher.publish({ templateId: repeated.id, fieldValues: long, audience: 'conference' }), { status: 400 })
})

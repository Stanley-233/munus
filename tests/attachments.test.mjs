import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { MunusClient } from '../apps/desktop-web/src/api/munusClient.ts'
import { startMeetingServer } from './meeting-server.mjs'

test('attachment plugin uses the same delivery, revision and membership rules as the parent', async t => {
  const { dir, url, request, password } = await startMeetingServer(t)
  const original = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (path, init) => original(new URL(path, url), init))
  const chair = await request(null, 'POST', '/auth/login', { username: 'chair', password })
  const admin = chair.accessToken
  const meeting = await request(admin, 'POST', '/workspaces', { name: 'Council' }, 201)
  const other = await request(admin, 'POST', '/workspaces', { name: 'Other' }, 201)
  const base = '/workspaces/' + meeting.id
  const group = await request(admin, 'POST', base + '/groups', { name: 'Chair',
    permissionKeys: ['conference.messages.publish', 'conference.instructions.review'] }, 201)
  await request(admin, 'PUT', base + '/groups/' + group.id + '/members/' + chair.user.id, undefined, 204)
  const joinMeeting = async username => {
    const login = await request(null, 'POST', '/auth/register', { username, password }, 201)
    const { token } = await request(admin, 'POST', base + '/invitations', {}, 201)
    await request(login.accessToken, 'POST', '/invitations/accept', { token })
    return login
  }
  const alice = await joinMeeting('alice')
  const bob = await joinMeeting('bob')
  function api(session, workspace = meeting) {
    const client = new MunusClient()
    client.setSession(session.accessToken)
    return client.conference(workspace.id)
  }
  const publisher = api(chair)
  const author = api(alice)
  const reader = api(bob)
  const toggle = enabled => request(admin, 'PUT', '/admin/plugins/attachments', { enabled }, 204)
  const pdf = new File(['%PDF-1.4 sample'], '提案.pdf')
  const draft = { title: 'Draft', content: 'Details', roundId: null }
  const direct = { ...draft, audience: 'recipients', recipients: [{ userId: alice.user.id }] }
  await assert.rejects(author.submit(draft, [pdf]), { status: 403 })
  await request(admin, 'PUT', '/admin/plugins/attachments', { enabled: true }, 409)
  await request(admin, 'PUT', '/admin/plugins/file', { enabled: true }, 204)
  await assert.rejects(author.submit(draft, [pdf]), { status: 403 })
  await toggle(true)
  assert.ok((await request(admin, 'GET', base + '/access')).enabledPlugins.includes('attachments'))
  await assert.rejects(author.publish(direct, [pdf]), { status: 403 })
  const denied = { status: 400, code: 'instruction_attachments_not_allowed' }
  await assert.rejects(author.submit(draft, [pdf]), denied)
  const definition = { name: '方案', titleMode: 'manual', fields: [{ key: 'text', label: '正文', kind: 'text' }] }
  const enabled = { ...definition, allowAttachments: true }
  const template = await publisher.saveTemplate(enabled)
  const input = { title: '方案', templateId: template.id, templateVersion: 1, fieldValues: { text: '草案' } }
  const closed = await publisher.saveTemplate({ ...definition, name: '照会' })
  const closedInput = { ...input, templateId: closed.id }
  assert.equal((await author.template(closed.id, null)).definition.allowAttachments, false)
  await assert.rejects(author.submit({ ...closedInput, allowAttachments: true, hasAttachments: false }, [pdf]), denied)
  await assert.rejects(author.submit(input, [pdf, new File(['no'], 'fake.pdf')]), { status: 400 })
  await assert.rejects(author.submit(input, Array(6).fill(pdf)), { status: 400 })
  await assert.rejects(author.submit(input, [new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.pdf')]), { status: 400 })
  assert.deepEqual(await request(admin, 'GET', base + '/instructions'), [])
  const folder = join(dir, 'attachments', meeting.id.replaceAll('-', ''))
  const db = new DatabaseSync(join(dir, 'munus.db'))
  try {
    db.exec(`CREATE TRIGGER interrupted BEFORE INSERT ON ConferenceAttachments
      WHEN NEW.Name = 'fail.pdf' BEGIN SELECT RAISE(ABORT, 'test rollback'); END;`)
    await assert.rejects(author.submit(input, [pdf, new File(['%PDF-test'], 'fail.pdf')]), { status: 500 })
    db.exec('DROP TRIGGER interrupted')
    assert.equal(db.prepare('SELECT count(*) AS total FROM ConferenceAttachments').get().total, 0)
    assert.deepEqual(await request(admin, 'GET', base + '/instructions'), [])
    for (let i = 0; i < 50 && (await readdir(folder)).length; i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert.deepEqual(await readdir(folder), [])
  } finally { db.close() }
  const message = await publisher.publish(direct, [pdf])
  const [file] = await author.attachments('messages', message.id)
  assert.equal(file.name, pdf.name)
  assert.equal(file.size, pdf.size)
  assert.equal(await readFile(join(folder, file.id.replaceAll('-', '')), 'utf8'), await pdf.text())
  assert.equal(await (await author.downloadAttachment('messages', message.id, file.id)).text(), await pdf.text())
  const quota = new DatabaseSync(join(dir, 'munus.db'))
  try {
    quota.exec('UPDATE ConferenceAttachments SET Size = 268435456')
    await assert.rejects(author.submit(input, [pdf]), { status: 409 })
    const otherApi = api(chair, other)
    const otherTemplate = await otherApi.saveTemplate(enabled)
    await otherApi.submit({ ...input, templateId: otherTemplate.id }, [pdf])
    quota.prepare('UPDATE ConferenceAttachments SET Size = ? WHERE Size = 268435456').run(pdf.size)
  } finally { quota.close() }
  await assert.rejects(reader.attachments('messages', message.id), { status: 404 })
  await assert.rejects(reader.downloadAttachment('messages', message.id, file.id), { status: 404 })
  await assert.rejects(api(chair, other).downloadAttachment('messages', message.id, file.id), { status: 404 })
  await assert.rejects(api(alice, other).attachments('messages', message.id), { status: 403 })
  const delayed = await publisher.publish({ ...direct, recipients: [{ userId: alice.user.id, readableAt: Date.now() + 60000 }] }, [pdf])
  const [pending] = await publisher.attachments('messages', delayed.id)
  await assert.rejects(author.downloadAttachment('messages', delayed.id, pending.id), { status: 404 })
  const bulletin = await publisher.saveMessageTemplate({ name: '通告', title: '通告', content: '请查阅{1}' })
  const broadcast = await publisher.publish({ templateId: bulletin.id, fieldValues: { 1: '战报' }, audience: 'conference' }, [pdf])
  assert.equal(broadcast.content, '请查阅战报')
  assert.equal((await reader.attachments('messages', broadcast.id)).length, 1)
  await assert.rejects(reader.downloadAttachment('messages', broadcast.id, file.id), { status: 404 })
  await publisher.revoke(message.id)
  await assert.rejects(author.downloadAttachment('messages', message.id, file.id), { status: 404 })

  const instruction = await author.submit(input, [pdf, new File(['%PDF-document'], 'other.pdf')])
  const id = instruction.id
  const [first] = await publisher.attachments('instructions', id)
  await assert.rejects(reader.attachments('instructions', id), { status: 404 })
  await assert.rejects(reader.downloadAttachment('instructions', id, first.id), { status: 404 })
  await publisher.review(id, { decision: 'returned', feedback: 'revise', expectedVersion: 1 })
  await assert.rejects(author.revise(id, { ...input, expectedVersion: 1 }, [pdf]), { status: 409 })
  await publisher.saveTemplate({ ...definition, allowAttachments: false }, template)
  assert.equal((await author.template(template.id, 1)).definition.allowAttachments, true)
  await assert.rejects(author.submit({ ...input, templateVersion: 2 }, [pdf]), denied)
  await assert.rejects(author.submit(input, [pdf]), { status: 409 })
  await author.revise(id, { expectedVersion: 2, title: input.title, fieldValues: input.fieldValues }, [new File(['%PDF-new'], 'new.pdf')])
  const history = await author.attachments('instructions', id)
  assert.deepEqual(history.map(f => f.revisionNumber), [1, 1, 2])
  assert.equal(await (await publisher.downloadAttachment('instructions', id, first.id)).text(), await pdf.text())
  await toggle(false)
  await assert.rejects(author.downloadAttachment('instructions', id, first.id), { status: 403 })
  await assert.rejects(publisher.publish(direct, [pdf]), { status: 403 })
  const noFiles = await author.submit(closedInput, [])
  await toggle(true)
  assert.deepEqual(await author.attachments('instructions', id), history)
  await publisher.review(noFiles.id, { decision: 'returned', feedback: 'revise', expectedVersion: 1 })
  await publisher.saveTemplate({ ...enabled, name: '照会' }, closed)
  const updated = { ...closedInput, templateVersion: 2 }
  await assert.rejects(author.revise(noFiles.id, { expectedVersion: 2, title: '照会', fieldValues: input.fieldValues }, [pdf]), denied)
  await assert.rejects(author.revise(noFiles.id, { ...updated, expectedVersion: 2 }, [pdf]), { status: 400 })
  await author.revise(noFiles.id, { ...closedInput, expectedVersion: 2 })
  await publisher.setSubmissionPaused(true)
  await assert.rejects(author.submit(updated, [pdf]), { status: 409, code: 'instruction_submission_paused' })
  await publisher.setSubmissionPaused(false)
  const templated = await author.submit(updated, [pdf])
  assert.equal((await publisher.attachments('instructions', templated.id))[0].name, pdf.name)
})

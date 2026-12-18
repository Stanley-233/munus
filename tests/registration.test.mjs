import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startMeetingServer } from './meeting-server.mjs'

test('registration plugin lifecycle, applications and admissions', { timeout: 60_000 }, async t => {
  const { url, request, password, dir } = await startMeetingServer(t)
  const chair = await request(null, 'POST', '/auth/login', { username: 'chair', password })
  const admin = chair.accessToken
  const conference = await request(admin, 'POST', '/workspaces', { name: 'Council' }, 201)
  const base = '/workspaces/' + conference.id
  const local = base + '/registration'
  const toggle = enabled => request(admin, 'PUT', '/admin/plugins/registration', { enabled }, 204)
  const state = () => request(admin, 'GET', local)
  await request(admin, 'GET', local, undefined, 403)
  await request(admin, 'PUT', '/admin/plugins/file', { enabled: true }, 204)
  await toggle(true)
  assert.deepEqual(await state(), { enabled: false })
  const member = await request(null, 'POST', '/auth/register', { username: 'reader', password }, 201)
  const reader = member.accessToken
  const invite = await request(admin, 'POST', base + '/invitations', {}, 201)
  await request(reader, 'POST', '/invitations/accept', { token: invite.token })
  await request(reader, 'PUT', local + '/enabled', { enabled: true }, 403)
  await request(admin, 'PUT', local + '/enabled', { enabled: true }, 204)
  await request(reader, 'GET', local, undefined, 403)
  const initial = await state()
  const path = '/registration/' + initial.publicId
  assert.equal((await fetch(url + '/apply/' + initial.publicId)).status, 200)
  await request(null, 'GET', path, undefined, 404)
  const definition = { title: '报名', fields: [
    { key: 'name', kind: 'text', label: '姓名', required: true },
    { key: 'choice', kind: 'multiselect', label: '志愿', required: true, options: ['A','B、C'] },
    { key: 'file1', kind: 'file', label: '报名表', required: true },
    { key: 'second', kind: 'select', label: '第二志愿', options: ['D', 'E'] },
  ] }
  const upload = async (route, data, file, expected = 200, token) => {
    const body = new FormData()
    body.set('data', JSON.stringify(data))
    if (file) body.set('file1', new Blob([file]), '报名表.pdf')
    const response = await fetch(url + '/api/v1' + route, { method: token ? 'PUT' : 'POST', body,
      headers: token ? { Authorization: 'Bearer ' + token } : {} })
    const text = await response.text()
    assert.equal(response.status, expected, route + text)
    return text && JSON.parse(text)
  }
  const publish = { version: initial.version, publish: true, definition }
  await upload(local + '/form', { ...publish, closesAt: 1 }, null, 400, admin)
  await upload(local + '/form', publish, '%PDF-template', 204, admin)
  await upload(local + '/form', publish, null, 409, admin)
  const view = await request(null, 'GET', path)
  assert.equal(view.version, 1)
  assert.equal(await (await fetch(url + '/api/v1' + path + '/template')).text(), '%PDF-template')
  // A failed replacement must roll back the metadata and leave the original readable.
  await upload(local + '/form', { ...publish, version: view.version }, 'invalid', 400, admin)
  assert.equal(await (await fetch(url + '/api/v1' + path + '/template')).text(), '%PDF-template')
  const submission = { version: view.version, values: { name: 'Private-name', choice: ['A'] } }
  await upload(path, submission, null, 400)
  await upload(path, submission, 'not a pdf', 400)
  await upload(path, { ...submission, values: { ...submission.values, second: 'invalid' } }, '%PDF-rolled-back', 400)
  await upload(path, { ...submission, values: { name: 'Test', choice: ['C'] } }, '%PDF-x', 400)
  const one = (await upload(path, submission, '%PDF-private')).receipt
  const two = (await upload(path, { ...submission, values: { name: 'Private-name', choice: ['A','B、C'], second: 'D' } }, '%PDF-second')).receipt
  const analyze = (input, status) => request(reader, 'POST', local + '/analysis', input, status)
  await analyze({ fields: ['choice'] }, 403)
  await request(null, 'GET', local + '/entries', undefined, 401)
  await request(reader, 'GET', local + '/entries', undefined, 403)
  const group = await request(admin, 'POST', base + '/groups', { name: 'Review', permissionKeys: ['registration.entries.review'] }, 201)
  await request(admin, 'PUT', base + '/groups/' + group.id + '/members/' + member.user.id, undefined, 204)
  await upload(local + '/form', publish, null, 403, reader)
  definition.fields[0].label = '新姓名'
  definition.fields[1].label = '第一志愿'
  await upload(local + '/form', { ...publish, version: view.version }, null, 204, admin)
  await upload(path, submission, '%PDF-x', 409)
  const entries = () => request(reader, 'GET', local + '/entries')
  const list = await entries()
  assert.equal((await request(reader, 'GET', local + '/entries?receipt=' + one)).total, 1)
  assert.equal(list.total, 2)
  const answers = list.items.find(e => e.id === one).answers
  assert.equal(answers[0].label, '姓名')
  const filePath = '/registration/files/' + answers[2].fileId
  const folder = join(dir, 'registration', conference.id.replaceAll('-', ''))
  const diskFile = join(folder, answers[2].fileId.replaceAll('-', ''))
  assert.equal(await readFile(diskFile, 'utf8'), '%PDF-private')
  assert.equal((await readdir(folder)).length, 3)
  const db = new DatabaseSync(join(dir, 'munus.db'), { readOnly: true })
  try {
    assert.ok(!db.prepare('pragma table_info(SignupFile)').all().some(c => c.name === 'Bytes'))
    assert.equal(db.prepare('select count(*) n from SignupFile where Size > 0').get().n, 3)
  } finally { db.close() }
  await analyze({ fields: ['file1'] }, 400)
  await analyze({ fields: ['choice', '第一志愿'] }, 400)
  const stats = await analyze({ fields: ['第一志愿', 'second'], mode: 'cross', version: 1 })
  assert.equal(stats.total, 2)
  assert.equal(stats.counts[1].missing, 1)
  assert.deepEqual(stats.counts[0].items, [{ value: 'A', count: 2 }, { value: 'B、C', count: 1 }])
  assert.equal(stats.cross.length, 2)
  assert.equal(stats.cross.find(x => x.first === 'B、C' && x.second === 'D').count, 1)
  const rows = { fields: ['choice'], mode: 'rows', limit: 1 }
  const firstPage = await analyze(rows)
  assert.equal(firstPage.nextOffset, 1)
  assert.doesNotMatch(JSON.stringify(firstPage), /Private-name|fileId|\.pdf|receipt/)
  const lastPage = await analyze({ ...rows, offset: firstPage.nextOffset })
  assert.equal(lastPage.nextOffset, null)
  assert.equal(lastPage.rows.length, 1)
  assert.equal((await analyze({ fields: ['choice'], decision: 'accepted' })).total, 0)
  await request(null, 'GET', base + filePath, undefined, 401)
  assert.equal(await (await fetch(url + '/api/v1' + base + filePath, { headers: { Authorization: 'Bearer ' + reader } })).text(), '%PDF-private')
  const other = await request(admin, 'POST', '/workspaces', { name: 'Other' }, 201)
  await request(admin, 'PUT', '/workspaces/' + other.id + '/registration/enabled', { enabled: true }, 204)
  await request(admin, 'GET', '/workspaces/' + other.id + filePath, undefined, 404)
  const invitation = local + '/entries/' + one + '/invitation'
  await request(admin, 'POST', invitation, undefined, 409)
  await request(reader, 'POST', local + '/review', { ids: [one, two], decision: 'accepted' }, 204)
  assert.equal((await analyze({ fields: ['choice'], decision: 'accepted' })).total, 2)
  assert.equal((await request(reader, 'POST', local + '/export', { ids: [one, two] })).length, 2)
  await request(reader, 'POST', invitation, undefined, 403)
  const token = (await request(admin, 'POST', invitation, undefined, 201)).token
  await request(admin, 'POST', local + '/remove', { ids: [one] }, 409)
  await request(admin, 'POST', invitation, undefined, 409)
  await request(reader, 'POST', local + '/review', { ids: [two, one], decision: 'rejected' }, 409)
  await request(null, 'POST', '/invitations/register', { token, username: 'existing', password }, 201)
  const admit = { ids: [two], rows: [{ username: 'newuser', password }] }
  await request(reader, 'POST', local + '/admit', admit, 403)
  await request(admin, 'POST', local + '/admit', admit, 204)
  await request(admin, 'POST', local + '/admit', { ...admit, confirm: true }, 204)
  await request(admin, 'POST', local + '/admit', { ...admit, confirm: true }, 409)
  assert.deepEqual((await entries()).items.map(e => e.username).sort(), ['existing', 'newuser'])
  await request(admin, 'PUT', '/admin/plugins/conference-audit', { enabled: true }, 204)
  const audit = JSON.stringify(await request(admin, 'GET', '/admin/audit/conferences'))
  assert.ok(audit.includes('registration.admitted') && !audit.includes('Private-name') && !audit.includes(token))
  await toggle(false)
  await request(null, 'GET', path, undefined, 403)
  await request(admin, 'GET', local + '/entries', undefined, 403)
  await toggle(true)
  await request(null, 'GET', path, undefined, 404)
  assert.equal((await entries()).total, 2)
  await request(reader, 'POST', local + '/remove', { ids: [one] }, 403)
  await request(admin, 'POST', local + '/remove', { ids: [one] }, 204)
  await request(reader, 'GET', base + filePath, undefined, 404)
  await assert.rejects(readFile(diskFile), { code: 'ENOENT' })
  assert.equal((await entries()).total, 1)
  assert.ok((await request(admin, 'GET', base + '/members')).some(m => m.username === 'existing'))
  await request(admin, 'PUT', local + '/enabled', { enabled: false }, 204)
  await request(admin, 'GET', local + '/entries', undefined, 409)
})

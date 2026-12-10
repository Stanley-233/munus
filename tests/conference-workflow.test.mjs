import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// Build Munus.Server before running this file. Each run owns its database and port.
test('conference workflow through authenticated HTTP endpoints', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'munus-conference-test-'))
  const dll = fileURLToPath(new URL('../server/Munus.Server/bin/Debug/net10.0/Munus.Server.dll', import.meta.url))
  const password = crypto.randomUUID()
  const server = spawn('dotnet', [dll, '--urls', 'http://127.0.0.1:0'], {
    cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, Munus__DataDirectory: dir, Munus__Bootstrap__Username: 'chair',
      Munus__Bootstrap__Password: password, Logging__LogLevel__Default: 'Warning',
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
  const chair = await request(null, 'POST', '/auth/login', { username: 'chair', password })
  const admin = chair.accessToken
  const conference = await request(admin, 'POST', '/workspaces', { name: 'Council' }, 201)
  const base = '/workspaces/' + conference.id
  const other = await request(admin, 'POST', '/workspaces', { name: 'Other council' }, 201)
  const otherBase = '/workspaces/' + other.id
  const joinDelegate = async name => {
    const session = await request(null, 'POST', '/auth/register', { username: name, password }, 201)
    const invitation = await request(admin, 'POST', base + '/invitations', {}, 201)
    await request(session.accessToken, 'POST', '/invitations/accept', { token: invitation.token })
    return session
  }
  const alice = await joinDelegate('alice')
  const bob = await joinDelegate('bob')
  const delegate = alice.accessToken
  const seat = base + '/members/' + alice.user.id + '/seat'
  await request(admin, 'PUT', seat, { representation: 'France', roleName: 'Delegate' }, 204)
  const members = await request(admin, 'GET', base + '/members')
  assert.equal(members.find(x => x.userId === alice.user.id).representation, 'France')
  const permissions = ['conference.instructions.review', 'conference.rounds.manage',
    'conference.messages.publish', 'conference.audit.read']
  for (const workspace of [base, otherBase]) {
    const group = await request(admin, 'POST', workspace + '/groups', { name: 'Chairs', permissionKeys: permissions }, 201)
    await request(admin, 'PUT', workspace + '/groups/' + group.id + '/members/' + chair.user.id, undefined, 204)
  }
  const round = await request(admin, 'POST', base + '/rounds', {}, 201)
  const foreign = await request(admin, 'POST', otherBase + '/rounds', {}, 201)
  const content = { title: 'Supplies', content: 'First draft' }
  const instructions = base + '/instructions'
  const item = await request(delegate, 'POST', instructions, { ...content, roundId: round.id }, 201)
  const path = instructions + '/' + item.id
  await request(delegate, 'POST', instructions, { ...content, roundId: foreign.id }, 400)
  const standalone = await request(bob.accessToken, 'POST', instructions, content, 201)
  assert.equal(standalone.roundId, null)
  assert.equal((await request(delegate, 'GET', instructions)).length, 1)
  assert.equal((await request(admin, 'GET', instructions + '?status=submitted')).length, 2)
  await request(bob.accessToken, 'GET', path, undefined, 404)
  await request(delegate, 'GET', otherBase + '/rounds', undefined, 403)
  await request(delegate, 'POST', path + '/reviews', {}, 403)
  await request(admin, 'POST', base + '/rounds', {}, 409)
  const second = await request(admin, 'POST', base + '/rounds', { previousRoundId: round.id }, 201)
  assert.equal(second.number, 2)
  const review = await request(admin, 'POST', path + '/reviews', { expectedVersion: 1, decision: 'returned',
    feedback: 'Identify a supplier', internalNote: 'Chair eyes only' }, 200, 'agent')
  await request(admin, 'POST', path + '/reviews', { expectedVersion: 2, internalNote: 'Internal discussion' })
  const before = await request(delegate, 'GET', path)
  assert.equal(before.roundId, round.id)
  assert.equal(before.reviews.length, 1)
  assert.equal(before.reviews[0].feedback, 'Identify a supplier')
  assert.ok(!Object.hasOwn(before.reviews[0], 'internalNote'))
  const revised = { expectedVersion: before.version, title: 'Supplies', content: 'Second draft' }
  await request(bob.accessToken, 'POST', path + '/revisions', revised, 404)
  await request(delegate, 'POST', path + '/revisions', revised)
  await request(delegate, 'POST', path + '/revisions', revised, 409)
  await request(admin, 'POST', path + '/reviews', { expectedVersion: 1, decision: 'approved' }, 409)
  await request(admin, 'POST', path + '/reviews', { expectedVersion: 4, decision: 'approved', feedback: 'Proceed' })
  const detail = await request(admin, 'GET', path)
  assert.deepEqual(detail.revisions.map(x => x.content), ['First draft', 'Second draft'])
  assert.deepEqual(detail.reviews.map(x => x.revisionNumber), [1, 1, 2])
  assert.equal(detail.reviews[1].internalNote, 'Internal discussion')
  assert.equal(detail.id, item.id)
  const search = instructions + '/search'
  assert.deepEqual(await request(admin, 'GET', search + '?query=first+draft&mode=count'), { total: 1 })
  assert.deepEqual(await request(delegate, 'GET', search + '?query=first+draft&mode=count'), { total: 0 })
  const found = await request(admin, 'GET', search + '?query=second&statuses=approved&statuses=inProgress&round=' + round.id)
  assert.deepEqual(found.items.map(row => [row.id, row.submitter, row.roundName]), [[item.id, 'France', round.name]])
  assert.equal(found.items[0].content, undefined)
  assert.deepEqual(await request(admin, 'GET', search + '?round=current&mode=count'), { total: 0 })
  assert.deepEqual(await request(admin, 'GET', search + '?round=none&mode=count'), { total: 1 })
  assert.deepEqual(await request(delegate, 'GET', search + '?submitterId=' + bob.user.id + '&mode=count'), { total: 0 })
  const brief = await request(delegate, 'GET', path + '?includeHistory=false')
  assert.equal(brief.revisions.length, 1)
  assert.equal(brief.revisions[0].number, 2)
  assert.ok(!JSON.stringify(brief).includes('Chair eyes only'))
  await request(admin, 'GET', search + '?limit=31', undefined, 400)
  await request(admin, 'GET', search + '?cursor=invalid', undefined, 400)
  for (let i = 0; i < 12; i++) await request(delegate, 'POST', instructions, { title: 'Page', content: 'row ' + i }, 201)
  const firstPage = await request(admin, 'GET', search + '?query=page')
  assert.equal(firstPage.items.length, 10)
  assert.equal(firstPage.total, 12)
  const lastPage = await request(admin, 'GET', search + '?query=page&cursor=' + firstPage.nextCursor)
  assert.equal(lastPage.nextCursor, null)
  assert.equal(new Set([...firstPage.items, ...lastPage.items].map(row => row.id)).size, 12)
  const audit = await request(admin, 'GET', base + '/audit?targetId=' + item.id)
  assert.equal(audit.length, 5)
  assert.equal(audit.find(x => x.relatedId === review.reviewId)?.source, 'agent')
  assert.ok(!JSON.stringify(audit).includes('Chair eyes only'))
  await request(delegate, 'GET', base + '/audit', undefined, 403)
  const decisions = await Promise.all(['approved', 'inProgress'].map(decision =>
    request(admin, 'POST', instructions + '/' + standalone.id + '/reviews',
      { expectedVersion: 1, decision }, [200, 409])))
  assert.deepEqual(decisions.sort(), [200, 409])
  const feedbackPath = instructions + '/' + standalone.id + '/reviews'
  await request(admin, 'POST', feedbackPath, { expectedVersion: 2, decision: 'feedbacked' }, 400)
  await request(admin, 'POST', feedbackPath, { expectedVersion: 2, decision: 'feedbacked', feedback: 'Acknowledged' })

  const messages = base + '/messages'
  const message = { title: 'Cable', content: 'For the delegates', audience: 'recipients',
    recipients: [{ userId: alice.user.id }, { userId: bob.user.id, readableAt: Date.now() + 600_000 }] }
  await request(admin, 'POST', messages, { ...message, roundId: foreign.id }, 400)
  await request(admin, 'POST', messages, { ...message, recipients: [] }, 400)
  const secret = await request(admin, 'POST', messages, message, 201)
  const messagePath = messages + '/' + secret.id
  assert.equal((await request(delegate, 'GET', messagePath)).content, message.content)
  assert.equal((await request(bob.accessToken, 'GET', messages)).length, 0)
  await request(bob.accessToken, 'GET', messagePath, undefined, 404)
  await request(admin, 'DELETE', messagePath, undefined, 204)
  await request(delegate, 'GET', messagePath, undefined, 404)
  const announcement = await request(admin, 'POST', messages,
    { title: 'Start', content: 'Second round', audience: 'conference', roundId: second.id }, 201)
  assert.equal((await request(bob.accessToken, 'GET', messages))[0].id, announcement.id)

  await t.test('DSH exposes and runs tools for the originating conference turn', async () => {
    const { checkDshTools } = await import('./dsh-instruction-tools.mjs')
    await checkDshTools({ dir, url, conference, other, chair, delegate: alice, request })
  })
  // A refused audit insert must roll back the review as well.
  const db = new DatabaseSync(join(dir, 'munus.db'))
  try {
    db.exec('PRAGMA foreign_keys = ON')
    assert.throws(() => db.prepare('UPDATE Instructions SET RoundId = ? WHERE Id = ?')
      .run(foreign.id.toUpperCase(), item.id.toUpperCase()), /FOREIGN KEY/)
    db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON AuditEvents BEGIN SELECT RAISE(ABORT, 'test'); END")
    await request(admin, 'POST', path + '/reviews', { expectedVersion: 5, decision: 'inProgress' }, 500)
    const afterFailure = await request(admin, 'GET', path)
    assert.equal(afterFailure.version, 5)
    assert.equal(afterFailure.reviews.length, 3)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
})

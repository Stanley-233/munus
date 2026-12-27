import assert from 'node:assert/strict'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { startMeetingServer } from './meeting-server.mjs'

test('conference workflow through authenticated HTTP endpoints', { timeout: 60_000 }, async t => {
  const { dir, url, request, password } = await startMeetingServer(t)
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
  await request(admin, 'PUT', seat, { representation: 'France', seatShortName: ' FR ', roleName: 'Delegate' }, 204)
  await request(admin, 'PUT', seat, { representation: 'France', roleName: 'Delegate' }, 204)
  const members = await request(admin, 'GET', base + '/members')
  assert.equal(members.find(x => x.userId === alice.user.id).representation, 'France')
  assert.equal(members.find(x => x.userId === alice.user.id).seatShortName, 'FR')
  assert.equal((await request(delegate, 'GET', base + '/instructions/context')).seatShortName, 'FR')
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
  await t.test('instruction submitter choices and filtered pages respect conference and review access', async () => {
    const submitters = instructions + '/submitters'
    const france = { userId: alice.user.id, name: 'France · alice' }
    assert.deepEqual(await request(delegate, 'GET', submitters), [france])
    assert.deepEqual(await request(admin, 'GET', submitters), [france, { userId: bob.user.id, name: 'bob' }])
    assert.deepEqual(await request(admin, 'GET', otherBase + '/instructions/submitters'), [])
    await request(delegate, 'GET', otherBase + '/instructions/submitters', undefined, 403)
    const filter = '?submitterId=' + alice.user.id
    const ids = (await request(admin, 'GET', instructions + filter + '&status=approved&roundId=' + round.id)).map(row => row.id)
    assert.deepEqual(ids, [item.id])
    assert.deepEqual(await request(bob.accessToken, 'GET', instructions + filter), [])
    const filtered = search + filter + '&query=page&statuses=submitted&round=none&limit=10'
    const first = await request(admin, 'GET', filtered)
    const rest = await request(admin, 'GET', filtered + '&cursor=' + first.nextCursor)
    assert.equal(first.total, 12)
    assert.equal(rest.total, 12)
    assert.equal(first.items.length, 10)
    assert.equal(rest.items.length, 2)
    assert.ok([...first.items, ...rest.items].every(row => row.submitterId === alice.user.id))
    assert.deepEqual(await request(admin, 'GET', search + '?submitterId=' + bob.user.id + '&query=page&mode=count'), { total: 0 })
  })
  const audit = await request(admin, 'GET', base + '/audit?targetId=' + item.id)
  assert.equal(audit.length, 5)
  assert.equal(audit.find(x => x.relatedId === review.reviewId)?.source, 'agent')
  assert.equal(audit.find(x => x.relatedId === review.reviewId)?.actorName, chair.user.username)
  assert.ok(!JSON.stringify(audit).includes('Chair eyes only'))
  await request(delegate, 'GET', base + '/audit', undefined, 403)
  await t.test('audit filters use the full conference history and apply before pagination', async () => {
    await request(delegate, 'GET', base + '/audit/filters', undefined, 403)
    await request(delegate, 'GET', base + '/audit?action=instruction.reviewed', undefined, 403)
    const filters = await request(admin, 'GET', base + '/audit/filters')
    assert.deepEqual(filters.actors.find(a => a.actorId === alice.user.id), { actorId: alice.user.id, actorName: 'alice' })
    assert.ok(filters.actions.includes('conference.created'))
    const otherFilters = await request(admin, 'GET', otherBase + '/audit/filters')
    assert.ok(!otherFilters.actors.some(a => a.actorId === alice.user.id))
    assert.ok(!otherFilters.actions.includes('instruction.reviewed'))
    const byAction = base + '/audit?action=instruction.submitted'
    const submitted = await request(admin, 'GET', byAction)
    assert.ok(submitted.every(e => e.action === 'instruction.submitted'))
    assert.ok(submitted.some(e => e.actorId === bob.user.id))
    const byAlice = byAction + '&actorId=' + alice.user.id
    const expected = submitted.filter(e => e.actorId === alice.user.id).map(e => e.id)
    assert.ok(expected.length > 10)
    const first = await request(admin, 'GET', byAlice + '&limit=10')
    const rest = await request(admin, 'GET', byAlice + '&beforeId=' + first.at(-1).id)
    assert.deepEqual([...first, ...rest].map(e => e.id), expected)
    assert.deepEqual(await request(admin, 'GET', base + '/audit?action=instruction.reviewed&actorId=' + alice.user.id), [])
  })
  await t.test('instructions, messages and audit support inclusive UTC time range filters', async () => {
    const t1 = 1_700_000_000_000
    const t2 = 1_700_003_600_000
    const t3 = 1_700_007_200_000
    const room = await request(admin, 'POST', '/workspaces', { name: 'TimeFilterRoom' }, 201)
    const root = '/workspaces/' + room.id
    const grp = await request(admin, 'POST', root + '/groups', {
      name: 'Chairs', permissionKeys: ['conference.instructions.review', 'conference.messages.publish', 'conference.audit.read'],
    }, 201)
    await request(admin, 'PUT', root + '/groups/' + grp.id + '/members/' + chair.user.id, undefined, 204)
    const i1 = await request(admin, 'POST', root + '/instructions', { title: 'Early', content: 'early' }, 201)
    const i2 = await request(admin, 'POST', root + '/instructions', { title: 'Middle', content: 'middle' }, 201)
    const i3 = await request(admin, 'POST', root + '/instructions', { title: 'Late', content: 'late' }, 201)
    const m1 = await request(admin, 'POST', root + '/messages', { title: 'M1', content: 'c1', audience: 'conference' }, 201)
    const m2 = await request(admin, 'POST', root + '/messages', { title: 'M2', content: 'c2', audience: 'conference' }, 201)
    const m3 = await request(admin, 'POST', root + '/messages', { title: 'M3', content: 'c3', audience: 'conference' }, 201)
    const sqlite = new DatabaseSync(join(dir, 'munus.db'))
    try {
      const upRev = sqlite.prepare('UPDATE InstructionRevisions SET SubmittedAt = ? WHERE InstructionId = ?')
      upRev.run(t1, i1.id.toUpperCase()); upRev.run(t2, i2.id.toUpperCase()); upRev.run(t3, i3.id.toUpperCase())
      const upMsg = sqlite.prepare('UPDATE Messages SET CreatedAt = ? WHERE Id = ?')
      upMsg.run(t1, m1.id.toUpperCase()); upMsg.run(t2, m2.id.toUpperCase()); upMsg.run(t3, m3.id.toUpperCase())
      const upAud = sqlite.prepare('UPDATE AuditEvents SET OccurredAt = ? WHERE TargetId = ? AND Action = ?')
      upAud.run(t1, m1.id.toUpperCase(), 'message.published')
      upAud.run(t2, m2.id.toUpperCase(), 'message.published')
      upAud.run(t3, m3.id.toUpperCase(), 'message.published')
    } finally { sqlite.close() }

    const sRange = await request(admin, 'GET', `${root}/instructions/search?from=${t1}&to=${t2}`)
    assert.deepEqual(sRange.items.map(x => x.id), [i2.id, i1.id])
    assert.equal(sRange.total, 2)
    assert.deepEqual(await request(admin, 'GET', `${root}/instructions/search?from=${t2}&to=${t2}&mode=count`), { total: 1 })
    assert.deepEqual((await request(admin, 'GET', `${root}/instructions?from=${t2}`)).map(x => x.id), [i2.id, i3.id])
    assert.deepEqual((await request(admin, 'GET', `${root}/messages?from=${t2}&to=${t3}`)).map(x => x.id), [m3.id, m2.id])
    assert.deepEqual((await request(admin, 'GET', `${root}/messages?to=${t1}`)).map(x => x.id), [m1.id])
    assert.deepEqual((await request(admin, 'GET', `${root}/audit?action=message.published&from=${t2}&to=${t2}`)).map(x => x.targetId), [m2.id])
    await request(admin, 'GET', `${root}/instructions/search?from=${t3}&to=${t1}`, undefined, 400)
    await request(admin, 'GET', `${root}/instructions?from=-1`, undefined, 400)
    await request(admin, 'GET', `${root}/messages?from=${t3}&to=${t1}`, undefined, 400)
    await request(admin, 'GET', `${root}/audit?from=${t3}&to=${t1}`, undefined, 400)
  })
  const decisions = await Promise.all(['approved', 'inProgress'].map(decision =>
    request(admin, 'POST', instructions + '/' + standalone.id + '/reviews',
      { expectedVersion: 1, decision }, [200, 409])))
  assert.deepEqual(decisions.sort(), [200, 409])
  const feedbackPath = instructions + '/' + standalone.id + '/reviews'
  await request(admin, 'POST', feedbackPath, { expectedVersion: 2, decision: 'feedbacked' }, 400)
  await request(admin, 'POST', feedbackPath, { expectedVersion: 2, decision: 'feedbacked', feedback: 'Acknowledged' })

  const messages = base + '/messages'
  await request(delegate, 'GET', messages + '/recipients', undefined, 403)
  const recipients = await request(admin, 'GET', messages + '/recipients')
  assert.deepEqual(recipients.find(x => x.userId === alice.user.id), { userId: alice.user.id, name: 'France · alice' })
  const message = { title: 'Cable', content: 'For the delegates', audience: 'recipients',
    recipients: [{ userId: alice.user.id }, { userId: bob.user.id, readableAt: Date.now() + 600_000 }] }
  await request(admin, 'POST', messages, { ...message, roundId: foreign.id }, 400)
  await request(admin, 'POST', messages, { ...message, recipients: [] }, 400)
  const secret = await request(admin, 'POST', messages, message, 201)
  const messagePath = messages + '/' + secret.id
  assert.equal((await request(delegate, 'GET', messagePath)).content, message.content)
  assert.equal((await request(delegate, 'GET', messagePath)).senderName, 'chair')
  assert.deepEqual(await request(delegate, 'GET', messages + '/senders'), [{ userId: chair.user.id, name: 'chair' }])
  assert.deepEqual(await request(bob.accessToken, 'GET', messages + '/senders'), [])
  assert.deepEqual(await request(bob.accessToken, 'GET', messages + '?senderId=' + chair.user.id), [])
  assert.equal((await request(bob.accessToken, 'GET', messages)).length, 0)
  await request(bob.accessToken, 'GET', messagePath, undefined, 404)
  await request(admin, 'DELETE', messagePath, undefined, 204)
  await request(delegate, 'GET', messagePath, undefined, 404)
  assert.deepEqual(await request(delegate, 'GET', messages + '/senders'), [])
  const announcement = await request(admin, 'POST', messages,
    { title: 'Start', content: 'Second round', audience: 'conference', roundId: second.id }, 201)
  assert.equal((await request(bob.accessToken, 'GET', messages))[0].id, announcement.id)

  await t.test('SSE delivers only readable mail, synchronizes read receipts and restores the inbox on reconnect', async () => {
    await request(null, 'GET', base + '/events', undefined, 401)
    await request(delegate, 'GET', otherBase + '/events', undefined, 403)
    const listen = async (token, workspace = base) => {
      const controller = new AbortController()
      const response = await fetch(url + '/api/v1' + workspace + '/events', {
        headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      })
      assert.equal(response.status, 200)
      assert.match(response.headers.get('Content-Type'), /text\/event-stream/)
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      const next = async () => {
        for (;;) {
          const boundary = buffer.indexOf('\n\n')
          if (boundary >= 0) {
            const frame = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            if (frame.startsWith('data:')) return JSON.parse(frame.slice(5))
            continue
          }
          const { value, done } = await reader.read()
          assert.equal(done, false)
          buffer += value
        }
      }
      return { next, close: async () => { await reader.cancel(); controller.abort() } }
    }
    const streams = []
    try {
      const aliceFeed = await listen(delegate); streams.push(aliceFeed)
      const bobFeed = await listen(bob.accessToken); streams.push(bobFeed)
      const aliceStart = await aliceFeed.next()
      const bobStart = await bobFeed.next()
      assert.equal(aliceStart.unread, 1)
      assert.equal(bobStart.directDelivered, 0)
      const withdrawn = await request(admin, 'POST', messages, { ...message, recipients: [
        { userId: bob.user.id, readableAt: Date.now() + 450 }] }, 201)
      await request(admin, 'DELETE', messages + '/' + withdrawn.id, undefined, 204)
      const later = Date.now() + 750
      const cable = await request(admin, 'POST', messages, { ...message, recipients: [{ userId: alice.user.id, readableAt: later }] }, 201)
      const cablePath = messages + '/' + cable.id
      await request(delegate, 'PUT', cablePath + '/read', undefined, 404)
      const arrived = await aliceFeed.next()
      assert.ok(Date.now() >= later)
      assert.equal(arrived.latestDirectId, cable.id)
      assert.equal(arrived.unread, 2)
      assert.equal((await request(delegate, 'GET', cablePath)).unread, true)
      await Promise.all([1, 2].map(() => request(delegate, 'PUT', cablePath + '/read', undefined, 204)))
      assert.equal((await aliceFeed.next()).unread, 1)
      assert.equal((await request(delegate, 'GET', cablePath)).unread, false)
      assert.equal((await request(admin, 'GET', cablePath)).unread, false)
      await request(bob.accessToken, 'PUT', cablePath + '/read', undefined, 404)
      await request(admin, 'DELETE', cablePath, undefined, 204)
      assert.equal((await aliceFeed.next()).revoked, arrived.revoked + 1)
      const bulletin = await request(admin, 'POST', messages, { title: 'Briefing', content: 'Agenda', audience: 'conference' }, 201)
      const bobNext = await bobFeed.next()
      assert.equal(bobNext.delivered, bobStart.delivered + 1)
      assert.equal(bobNext.directDelivered, 0)
      assert.equal(bobNext.latestDirectId, null)
      await request(delegate, 'PUT', messages + '/' + bulletin.id + '/read', undefined, 204)
      await request(admin, 'DELETE', messages + '/' + bulletin.id, undefined, 204)
      const otherWindow = await listen(delegate); streams.push(otherWindow)
      assert.equal((await otherWindow.next()).unread, 1)
      const timelineBase = '/workspaces/' + (await request(admin, 'POST', '/workspaces', { name: 'Clock feed' }, 201)).id
      const otherFeed = await listen(admin, timelineBase); streams.push(otherFeed)
      const otherStart = await otherFeed.next()
      assert.equal(otherStart.unread, 0)
      await request(admin, 'POST', timelineBase + '/timeline/anchors', { expectedVersion: 0, action: 'setTime', rate: 0,
        time: { era: 'BCE', year: 450, month: 1, day: 1 } })
      assert.equal((await otherFeed.next()).timelineVersion, 1)
      const group = await request(admin, 'POST', timelineBase + '/groups', { name: 'Round team', permissionKeys: ['conference.rounds.manage'] }, 201)
      await request(admin, 'PUT', timelineBase + '/groups/' + group.id + '/members/' + chair.user.id, undefined, 204)
      await request(admin, 'PUT', timelineBase + '/rounds/plan', { expectedVersion: 0, steps: [{ key: 'one', name: 'One', intake: 'all' }] })
      const planned = await otherFeed.next()
      assert.ok(planned.roundVersion > otherStart.roundVersion)
      assert.equal(planned.timelineVersion, 1)
    } finally { await Promise.all(streams.map(stream => stream.close())) }
  })

  await t.test('message search combines title or body text with publisher, audience and round within the readable feed', async () => {
    const publishers = await request(admin, 'POST', base + '/groups',
      { name: 'Publishers', permissionKeys: ['conference.messages.publish'] }, 201)
    await request(admin, 'PUT', base + '/groups/' + publishers.id + '/members/' + bob.user.id, undefined, 204)
    const note = await request(bob.accessToken, 'POST', messages, { title: 'Note', content: 'For Alice：预算 20%_!', roundId: second.id,
      audience: 'recipients', recipients: [{ userId: alice.user.id }] }, 201)
    const news = await request(bob.accessToken, 'POST', messages, { title: 'News', content: 'For all', audience: 'conference' }, 201)
    assert.deepEqual(await request(delegate, 'GET', messages + '/senders'), [
      { userId: bob.user.id, name: 'bob' }, { userId: chair.user.id, name: 'chair' },
    ])
    const byBob = messages + '?senderId=' + bob.user.id
    assert.deepEqual(new Set((await request(delegate, 'GET', byBob)).map(m => m.id)), new Set([note.id, news.id]))
    assert.deepEqual((await request(delegate, 'GET', byBob + '&audience=conference')).map(m => [m.id, m.senderName]), [[news.id, 'bob']])
    assert.deepEqual((await request(delegate, 'GET', byBob + '&audience=recipients&roundId=' + second.id)).map(m => m.id), [note.id])
    assert.deepEqual(await request(delegate, 'GET', byBob + '&audience=conference&roundId=' + second.id), [])
    assert.deepEqual(await request(admin, 'GET', byBob + '&audience=recipients'), [])
    assert.deepEqual((await request(delegate, 'GET', messages + '?query=nEwS')).map(m => m.id), [news.id])
    const bodySearch = '&query=' + encodeURIComponent('  预算 20%_!  ')
    assert.deepEqual((await request(delegate, 'GET', byBob + '&audience=recipients' + bodySearch)).map(m => m.id), [note.id])
    assert.deepEqual(await request(delegate, 'GET', byBob + '&audience=conference' + bodySearch), [])
    assert.deepEqual(await request(admin, 'GET', byBob + bodySearch), [])
    assert.deepEqual((await request(delegate, 'GET', messages + '?query=%25')).map(m => m.id), [note.id])
    assert.deepEqual(await request(delegate, 'GET', messages + '?query=missing'), [])
    await request(delegate, 'GET', messages + '?query=' + 'a'.repeat(251), undefined, 400)
    assert.deepEqual(await request(admin, 'GET', otherBase + '/messages/senders'), [])
    await request(delegate, 'GET', messages + '?audience=unknown', undefined, 400)
  })

  await t.test('submission pause applies to one conference and survives advancing the round', async () => {
    const control = instructions + '/submission-switch'
    assert.deepEqual(await request(delegate, 'GET', control), { paused: false })
    await request(delegate, 'PUT', control, { paused: true }, 403)
    const group = await request(admin, 'POST', base + '/groups',
      { name: '收件员', permissionKeys: ['conference.instructions.intake.manage'] }, 201)
    const member = base + '/groups/' + group.id + '/members/' + bob.user.id
    await request(admin, 'PUT', member, undefined, 204)
    const original = await request(delegate, 'POST', instructions, content, 201)
    const itemPath = instructions + '/' + original.id
    await request(bob.accessToken, 'GET', itemPath, undefined, 404)
    await request(bob.accessToken, 'PUT', control, { paused: true })
    await request(admin, 'PUT', control, { paused: true })
    await request(admin, 'PUT', control, {}, [400])
    await request(admin, 'POST', base + '/rounds', { previousRoundId: second.id }, 201)
    await request(admin, 'POST', itemPath + '/reviews', { expectedVersion: 1, decision: 'returned', feedback: '请补充' })
    const revision = { ...content, expectedVersion: 2 }
    assert.equal((await request(delegate, 'POST', itemPath + '/revisions', revision, 409)).code, 'instruction_submission_paused')
    for (const roundId of [null, round.id]) {
      assert.equal((await request(delegate, 'POST', instructions, { ...content, roundId }, 409)).code, 'instruction_submission_paused')
    }
    assert.deepEqual(await request(delegate, 'GET', control), { paused: true })
    assert.equal((await request(delegate, 'GET', itemPath)).revisionNumber, 1)
    await request(admin, 'POST', otherBase + '/instructions', content, 201)
    await request(admin, 'PUT', control, { paused: false })
    await request(delegate, 'POST', itemPath + '/revisions', revision)
    await request(delegate, 'POST', instructions, content, 201)
    const events = await request(admin, 'GET', base + '/audit?action=instruction.submission-paused')
    assert.deepEqual(events.map(e => e.actorId), [bob.user.id])
    assert.equal((await request(admin, 'GET', base + '/audit?action=instruction.submission-resumed')).length, 1)
    await request(admin, 'DELETE', member, undefined, 204)
  })

  await t.test('planned rounds use real deadlines, template gates and versioned controls', async () => {
    const room = await request(admin, 'POST', '/workspaces', { name: '回合验证' }, 201)
    const w = '/workspaces/' + room.id
    const group = await request(admin, 'POST', w + '/groups', { name: '主席', permissionKeys: permissions }, 201)
    await request(admin, 'PUT', w + '/groups/' + group.id + '/members/' + chair.user.id, undefined, 204)
    const invite = await request(admin, 'POST', w + '/invitations', {}, 201)
    await request(delegate, 'POST', '/invitations/accept', { token: invite.token })
    const plan = w + '/rounds/plan'
    const state = () => request(delegate, 'GET', w + '/rounds/state')
    const control = (action, expectedVersion, extra = {}, status = 200) =>
      request(admin, 'POST', w + '/rounds/control', { action, expectedVersion, ...extra }, status)
    const publish = (expectedVersion, steps, status = 200) => request(admin, 'PUT', plan, { expectedVersion, steps }, status)
    const inst = w + '/instructions'
    const legacy = await request(admin, 'POST', w + '/rounds', {}, 201)
    const free = await request(delegate, 'POST', inst, { title: '早期指令', content: '原稿' }, 201)
    assert.equal((await state()).current.id, legacy.id)
    const template = async name => request(admin, 'POST', w + '/instruction-templates',
      { definition: { name, titleMode: 'manual', fields: [{ key: 'text', label: '正文', kind: 'text' }] } })
    const a = await template('方案'), b = await template('反馈')
    const input = { title: '计划指令', templateId: a.id, templateVersion: 1, fieldValues: { text: '草案' } }
    const steps = [{ key: 'alpha', name: '初议', task: '提出方案', intake: 'templates', templateIds: [a.id] },
      { key: 'beta', name: '反馈', intake: 'closed', durationSeconds: 2 }, { key: 'omega', name: '复议', intake: 'all' }]
    await request(delegate, 'GET', plan, undefined, 403)
    await request(delegate, 'POST', w + '/rounds/control', { expectedVersion: 0, action: 'start' }, 403)
    await publish(0, [steps[0], steps[0]], 400)
    await publish(0, [{ ...steps[0], templateIds: [crypto.randomUUID()] }], 400)
    await publish(0, steps)
    assert.equal((await state()).current, null)
    assert.equal((await request(delegate, 'GET', inst + '/context')).round, null)
    await request(delegate, 'POST', inst, { ...input, roundId: legacy.id }, 409)
    await request(admin, 'POST', w + '/rounds', { previousRoundId: legacy.id }, 409)
    await control('start', 1)
    await publish(2, [{ ...steps[0], name: '更改已执行项' }, ...steps.slice(1)], 409)
    await publish(2, steps)
    await control('advance', 2, {}, 409)
    const doc = await request(delegate, 'POST', inst, input, 201)
    assert.equal(doc.roundId, null)
    await request(delegate, 'POST', inst, { ...input, templateId: b.id }, 409)
    await request(delegate, 'POST', inst, { title: '无模板', content: '正文' }, 409)
    const review = id => request(admin, 'POST', inst + '/' + id + '/reviews', { expectedVersion: 1, decision: 'returned', feedback: '请修订' })
    await review(doc.id); await review(free.id)
    const revise = (id, body, status) => request(delegate, 'POST', inst + '/' + id + '/revisions', { expectedVersion: 2, ...body }, status)
    await revise(free.id, { ...input }, 409)
    await control('advance', 3)
    await control('pause', 4)
    const paused = await state()
    assert.ok(paused.remainingMs > 0 && paused.deadlineMs === null)
    await control('extend', 5, { seconds: 1 })
    assert.equal((await state()).remainingMs, paused.remainingMs + 1000)
    await revise(doc.id, input, 409)
    await request(admin, 'POST', w + '/timeline/anchors', { expectedVersion: 0, action: 'setTime',
      time: { era: 'BCE', year: 50, month: 1, day: 1 }, rate: 0 })
    await control('resume', 6)
    for (let i = 0; i < 45 && (await state()).step.key !== 'omega'; i++) await new Promise(resolve => setTimeout(resolve, 120))
    const final = await state()
    assert.equal(final.step.key, 'omega')
    assert.equal((await request(delegate, 'GET', w + '/timeline')).anchor.rate, 0)
    await request(admin, 'PUT', inst + '/submission-switch', { paused: true })
    await revise(doc.id, input, 409)
    await request(admin, 'PUT', inst + '/submission-switch', { paused: false })
    await revise(doc.id, input, 200)
    assert.equal((await request(admin, 'GET', w + '/audit?action=round.auto-advanced'))[0].source, 'system')
    await control('advance', final.version)
    assert.equal((await state()).status, 'completed')
    await request(delegate, 'POST', inst, input, 409)
    const history = await request(delegate, 'GET', w + '/rounds')
    assert.equal(history.length, 4)
    assert.equal(history[1].step.task, steps[0].task)
    await publish((await state()).version, [])
    assert.equal((await state()).status, 'manual')
    assert.equal((await state()).current, null)
    await request(delegate, 'POST', inst, input, 201)
    const next = await request(admin, 'POST', w + '/rounds', {}, 201)
    assert.equal((await state()).current.id, next.id)
  })
  await t.test('looped phases create separate rounds and support finite and ongoing cycles', async () => {
    const room = await request(admin, 'POST', '/workspaces', { name: '循环会议' }, 201)
    const w = '/workspaces/' + room.id
    const group = await request(admin, 'POST', w + '/groups', { name: '主席', permissionKeys: permissions }, 201)
    await request(admin, 'PUT', w + '/groups/' + group.id + '/members/' + chair.user.id, undefined, 204)
    const invite = await request(admin, 'POST', w + '/invitations', {}, 201)
    await request(delegate, 'POST', '/invitations/accept', { token: invite.token })
    const state = () => request(delegate, 'GET', w + '/rounds/state')
    const plan = () => request(admin, 'GET', w + '/rounds/plan')
    const publish = async (steps, loop, status = 200) => request(admin, 'PUT', w + '/rounds/plan',
      { expectedVersion: (await plan()).version, steps, loop }, status)
    const control = async (action, status = 200) => request(admin, 'POST', w + '/rounds/control',
      { expectedVersion: (await state()).version, action }, status)
    const steps = ['开场', '移动', '反馈', '总结'].map((name, i) => ({ name, key: String(i), intake: i === 2 ? 'closed' : 'all' }))
    steps[2].durationSeconds = 2
    const loop = { firstKey: '1', lastKey: '2', cycles: 2 }
    for (const invalid of [{ ...loop, cycles: 0 }, { ...loop, firstKey: '3' }, { ...loop, lastKey: 'absent' }])
      await publish(steps, invalid, 400)
    await publish(steps, loop)
    assert.deepEqual((await plan()).loop, loop)
    await control('start')
    await control('exitLoop', 400)
    await control('advance')
    const first = (await state()).current
    assert.equal(first.cycleNumber, 1)
    const submit = (roundId, status) => request(delegate, 'POST', w + '/instructions', { title: '行动', content: '草案', roundId }, status)
    const doc = await submit(first.id, 201)
    await control('advance')
    await submit(first.id, 409)
    for (let i = 0; i < 50 && (await state()).current.cycleNumber === 1; i++) await new Promise(resolve => setTimeout(resolve, 100))
    const second = (await state()).current
    assert.equal(second.cycleNumber, 2)
    assert.equal(second.name, '第 2 轮 · 移动')
    assert.notEqual(second.id, first.id)
    assert.equal((await plan()).lockedCount, 3)
    await publish(steps.map(s => s.key === '2' ? { ...s, name: '修改历史' } : s), loop, 409)
    await publish(steps, { ...loop, cycles: 3 }, 409)
    await submit(second.id, 201)
    assert.equal((await request(delegate, 'GET', w + '/instructions/' + doc.id)).roundId, first.id)
    await control('advance')
    await control('advance')
    assert.equal((await state()).current.name, '总结')
    await control('advance')
    assert.equal((await state()).status, 'completed')
    const history = await request(delegate, 'GET', w + '/rounds')
    assert.deepEqual(history.map(r => [r.number, r.cycleNumber, r.step.key]),
      [[1, null, '0'], [2, 1, '1'], [3, 1, '2'], [4, 2, '1'], [5, 2, '2'], [6, null, '3']])
    await publish(steps, { firstKey: '0', lastKey: '0' })
    await control('start')
    await control('advance')
    await control('advance')
    assert.equal((await state()).current.cycleNumber, 3)
    await control('exitLoop')
    assert.equal((await state()).current.name, '移动')
    await control('finish')
    await publish([steps[0]], { firstKey: '0', lastKey: '0' })
    await control('start')
    await control('exitLoop')
    assert.equal((await state()).status, 'completed')
  })
  await t.test('DSH exposes and runs tools for the originating conference turn', async () => {
    const { checkDshTools } = await import('./dsh-instruction-tools.mjs')
    await checkDshTools({ dir, url, conference, other, chair, delegate: alice, request })
  })
  await t.test('simulation clock, historical dates and immutable conference timestamps', async () => {
    const endpoint = base + '/timeline'
    const read = () => request(delegate, 'GET', endpoint)
    const change = (expectedVersion, action, fields = {}, status = 200) =>
      request(admin, 'POST', endpoint + '/anchors', { expectedVersion, action, ...fields }, status)
    const bce = { era: 'BCE', year: 1, month: 12, day: 31, hour: 23, minute: 59, second: 59 }
    const ce = { era: 'CE', year: 1, month: 1, day: 1 }
    const start = (await read()).version
    const foreign = await request(admin, 'GET', otherBase + '/timeline')
    assert.equal(foreign.anchor, null)
    await request(delegate, 'GET', otherBase + '/timeline', undefined, 403)
    await request(delegate, 'GET', endpoint + '/anchors', undefined, 403)
    await request(delegate, 'POST', endpoint + '/anchors', { expectedVersion: start, action: 'pause' }, 403)
    await change(start, 'setTime', { time: { ...ce, month: 2, day: 29 } }, 400)
    await change(start, 'setTime', { time: { ...ce, year: 0 } }, 400)
    await change(start, 'setTime', { time: ce, rate: -1 }, 400)
    const bc = await change(start, 'setTime', { time: bce, rate: 0 })
    assert.deepEqual((await read()).simulationTime, { ...bce, millisecond: 0 })
    const doc = await request(delegate, 'POST', instructions, { title: '历史照会', content: '初稿' }, 201)
    const docPath = instructions + '/' + doc.id
    const note = await request(admin, 'POST', messages, { title: '纪年', content: '会中消息', audience: 'conference' }, 201)
    const race = await Promise.all([1, 2].map(() => change(bc.version, 'setTime', { time: ce }, [200, 409])))
    assert.deepEqual(race.sort(), [200, 409])
    const ad = await read()
    assert.equal(ad.anchor.simulationAtMs - bc.anchor.simulationAtMs, 1000)
    assert.equal(ad.anchor.rate, 0)
    const searchDoc = search + '?' + new URLSearchParams({ query: '历史照会', submitterId: alice.user.id })
    assert.equal((await request(admin, 'GET', searchDoc)).items[0].simulationAtMs, bc.anchor.simulationAtMs)
    await request(admin, 'POST', docPath + '/reviews', { expectedVersion: 1, decision: 'returned', feedback: '修改后重交' })
    const leap = await change(ad.version, 'setTime', { time: { era: 'BCE', year: 401, month: 2, day: 29 } })
    assert.equal(leap.simulationTime.day, 29)
    await request(delegate, 'POST', docPath + '/revisions', { expectedVersion: 2, title: '历史照会', content: '修订' })
    const detail = await request(delegate, 'GET', docPath)
    assert.deepEqual(detail.revisions.map(r => r.simulationAtMs), [bc.anchor.simulationAtMs, leap.anchor.simulationAtMs])
    assert.equal((await request(delegate, 'GET', searchDoc)).items[0].simulationAtMs, leap.anchor.simulationAtMs)
    const listed = await request(delegate, 'GET', instructions)
    assert.equal(listed.find(i => i.id === doc.id).simulationAtMs, leap.anchor.simulationAtMs)
    assert.equal(listed.find(i => i.id === item.id).simulationAtMs, null)
    assert.equal(detail.reviews[0].simulationAtMs, ad.anchor.simulationAtMs)
    assert.equal((await request(delegate, 'GET', messages + '/' + note.id)).simulationAtMs, bc.anchor.simulationAtMs)
    assert.equal((await request(delegate, 'GET', path)).revisions[0].simulationAtMs, null)
    const running = await change(leap.version, 'setRate', { rate: 1.5 })
    assert.equal(running.anchor.simulationAtMs, leap.anchor.simulationAtMs)
    const paused = await change(running.version, 'pause')
    assert.equal(paused.anchor.simulationAtMs, running.anchor.simulationAtMs + Math.trunc((paused.serverNowMs - running.serverNowMs) * 1.5))
    assert.deepEqual((await read()).simulationTime, paused.simulationTime)
    const resumed = await change(paused.version, 'resume')
    assert.equal(resumed.anchor.rate, 1.5)
    assert.equal(resumed.anchor.simulationAtMs, paused.anchor.simulationAtMs)
    const history = await request(admin, 'GET', endpoint + '/anchors?limit=2')
    assert.deepEqual(history.items.map(a => a.version), [resumed.version, paused.version])
    const older = await request(admin, 'GET', endpoint + '/anchors?beforeVersion=' + history.nextBeforeVersion)
    assert.equal(older.items[0].version, running.version)
    const transition = await change(resumed.version, 'setTime', { time: bce, rate: 1000 })
    await new Promise(resolve => setTimeout(resolve, 20))
    const crossed = await read()
    const elapsed = crossed.serverNowMs - transition.serverNowMs
    assert.ok(elapsed > 0)
    const expected = new Date(bc.anchor.simulationAtMs + elapsed * 1000)
    assert.deepEqual(crossed.simulationTime, { era: 'CE', year: expected.getUTCFullYear(),
      month: expected.getUTCMonth() + 1, day: expected.getUTCDate(), hour: expected.getUTCHours(),
      minute: expected.getUTCMinutes(), second: expected.getUTCSeconds(), millisecond: expected.getUTCMilliseconds() })
    const grant = await request(admin, 'POST', base + '/groups',
      { name: '时间管理员', permissionKeys: ['conference.timeline.manage'] }, 201)
    const membership = base + '/groups/' + grant.id + '/members/' + alice.user.id
    await request(admin, 'PUT', membership, undefined, 204)
    await request(delegate, 'POST', endpoint + '/anchors', { expectedVersion: crossed.version, action: 'pause' })
    await request(admin, 'DELETE', membership, undefined, 204)
    await request(delegate, 'POST', endpoint + '/anchors', { expectedVersion: crossed.version + 1, action: 'resume' }, 403)
    assert.equal((await request(admin, 'GET', otherBase + '/timeline')).version, 0)
    assert.equal((await request(delegate, 'GET', instructions + '/submission-switch')).paused, false)
  })
  await t.test('users own their conferences and instance administrators can place members across conferences', async () => {
    await request(null, 'POST', '/workspaces', { name: 'Anonymous' }, 401)
    const own = await request(delegate, 'POST', '/workspaces', { name: 'Delegates council', ownerId: chair.user.id }, 201)
    assert.equal(own.ownerId, alice.user.id)
    assert.equal(own.isOwner, true)
    const adminBase = '/admin'
    const placement = adminBase + '/users/' + alice.user.id + '/placement'
    for (const [method, route, body] of [
      ['GET', '/directory'], ['POST', '/users', { username: 'extra', password }],
      ['GET', '/plugins'], ['PUT', '/plugins/conference-audit', { enabled: true }],
      ['GET', '/audit'], ['GET', '/audit/conferences'],
      ['POST', '/workspaces', { name: 'Other', ownerId: alice.user.id }],
      ['POST', '/users/' + alice.user.id + '/placement', { toWorkspaceId: other.id }],
    ]) {
      await request(null, method, adminBase + route, body, 401)
      await request(delegate, method, adminBase + route, body, 403)
    }
    const user = await request(admin, 'POST', adminBase + '/users', { username: 'staff', password, isInstanceAdministrator: true }, 201)
    assert.equal(user.isInstanceAdministrator, false)
    const created = await request(admin, 'POST', adminBase + '/workspaces', { name: 'New council', ownerId: user.id }, 201)
    assert.equal(created.ownerId, user.id)
    assert.equal(created.isOwner, false)
    await request(admin, 'GET', '/workspaces/' + created.id + '/access', undefined, 403)
    await request(admin, 'POST', placement, { fromWorkspaceId: own.id, toWorkspaceId: created.id }, 409)
    await request(admin, 'PUT', base + '/permission-administrators/' + alice.user.id, { enabled: true }, 204)
    const group = await request(admin, 'POST', base + '/groups', { name: 'Reviewers', permissionKeys: [permissions[0]] }, 201)
    await request(admin, 'PUT', base + '/groups/' + group.id + '/members/' + alice.user.id, undefined, 204)
    const oldInvite = await request(delegate, 'POST', base + '/invitations', { maxUses: 2 }, 201)
    await request(null, 'POST', '/invitations/register', { token: oldInvite.token, username: 'transfer-observer', password }, 201)
    const move = { fromWorkspaceId: conference.id, toWorkspaceId: other.id }
    const results = await Promise.all([1, 2].map(() => request(admin, 'POST', placement, move, [204, 409])))
    assert.deepEqual(results.sort(), [204, 409])
    await request(delegate, 'GET', path, undefined, 403)
    const access = await request(delegate, 'GET', otherBase + '/access')
    assert.equal(access.isPermissionAdministrator, false)
    assert.deepEqual(access.permissionKeys, [])
    assert.equal((await request(admin, 'GET', path)).submitterId, alice.user.id)
    const search = await request(admin, 'GET', instructions + '/search?query=Supplies&submitterId=' + alice.user.id)
    assert.ok(search.items.some(i => i.id === item.id))
    const directory = await request(admin, 'GET', adminBase + '/directory')
    assert.ok(!directory.memberships.some(m => m.userId === alice.user.id && m.workspaceId === conference.id))
    assert.ok(directory.memberships.some(m => m.userId === alice.user.id && m.workspaceId === own.id))
    await request(delegate, 'POST', '/invitations/accept', { token: oldInvite.token }, 410)
    assert.equal((await request(admin, 'GET', base + '/invitations')).find(i => i.id === oldInvite.invitation.id).status, 'revoked')
    const fresh = await request(admin, 'POST', base + '/invitations', {}, 201)
    await request(delegate, 'POST', '/invitations/accept', { token: fresh.token })
    const rejoined = await request(delegate, 'GET', base + '/access')
    assert.equal(rejoined.isPermissionAdministrator, false)
    assert.deepEqual(rejoined.permissionKeys, [])
    await request(admin, 'POST', adminBase + '/users/' + bob.user.id + '/placement', { toWorkspaceId: own.id }, 204)
    await request(admin, 'POST', placement, { fromWorkspaceId: own.id, toWorkspaceId: other.id, successorId: bob.user.id }, 204)
    assert.equal((await request(bob.accessToken, 'GET', '/workspaces/' + own.id)).isOwner, true)
    await request(delegate, 'GET', '/workspaces/' + own.id, undefined, 403)
  })
  await t.test('embedded admin site, plugin enforcement and isolated audit logs', async () => {
    for (const path of ['/admin', '/admin/', '/admin/admin.css', '/admin/admin.js', '/admin/brand.svg', '/admin/brand-dark.svg']) {
      const response = await fetch(url + path)
      assert.equal(response.status, 200, path)
      assert.ok((await response.text()).length > 100, path)
    }
    const plugin = '/admin/plugins/conference-audit'
    const audit = '/admin/audit/conferences'
    const enabled = async () => (await request(admin, 'GET', '/admin/plugins')).find(p => p.key === 'conference-audit').enabled
    assert.equal(await enabled(), false)
    await request(admin, 'GET', audit, undefined, 403)
    await request(admin, 'PUT', '/admin/plugins/unknown', { enabled: true }, 404)
    await request(admin, 'PUT', plugin, {}, 400)
    await request(admin, 'PUT', plugin, { enabled: true }, 204)
    await request(admin, 'PUT', plugin, { enabled: true }, 204)
    assert.equal(await enabled(), true)
    await request(delegate, 'GET', audit, undefined, 403)
    const filtered = await request(admin, 'GET', audit + '?workspaceId=' + conference.id + '&action=member.moved-out')
    assert.ok(filtered.some(row => row.targetId === alice.user.id && row.source === 'admin'))
    assert.ok(filtered.every(row => row.conferenceId === conference.id && !('detailsJson' in row)))
    await request(admin, 'PUT', plugin, { enabled: false }, 204)
    await request(admin, 'GET', audit, undefined, 403)
    assert.ok((await request(admin, 'GET', base + '/audit')).length > 0)
    const records = await request(admin, 'GET', '/admin/audit?actorId=' + chair.user.id)
    assert.equal(records.filter(r => r.action === 'plugin.enabled' && r.target.endsWith('(conference-audit)')).length, 1)
    assert.ok(records.some(r => r.action === 'account.created' && r.target === 'staff'))
    assert.ok(records.some(r => r.action === 'conference.owner-transferred'))
    assert.ok(records.some(r => r.action === 'member.moved'))
    assert.ok(records.every(r => r.actorId === chair.user.id))
    assert.ok(!JSON.stringify(records).includes(password))
    const next = await request(admin, 'GET', '/admin/audit?limit=1&beforeId=' + records[0].id)
    assert.deepEqual(next, records.slice(1, 2))
    await request(admin, 'GET', '/admin/audit?limit=201', undefined, 400)
  })
  await t.test('shared invitations consume one use per successful admission and stop at the limit', async () => {
    const workspace = await request(admin, 'POST', '/workspaces', { name: 'Shared invites' }, 201)
    const path = '/workspaces/' + workspace.id
    const invitations = path + '/invitations'
    const group = await request(admin, 'POST', path + '/groups', { name: 'Observers', permissionKeys: [] }, 201)
    await request(admin, 'POST', invitations, { maxUses: 0 }, 400)
    const shared = await request(admin, 'POST', invitations, { maxUses: 2, groupIds: [group.id] }, 201)
    const token = { token: shared.token }
    const progress = async id => {
      const row = (await request(admin, 'GET', invitations)).find(i => i.id === id)
      return [row.useCount, row.maxUses, row.status]
    }
    assert.deepEqual(await progress(shared.invitation.id), [0, 2, 'pending'])
    await request(null, 'POST', '/invitations/register', { ...token, username: 'alice', password }, 400)
    await request(null, 'POST', '/invitations/register', { ...token, username: 'invite-observer', password }, 201)
    await request(admin, 'POST', '/invitations/accept', token, 409)
    assert.deepEqual(await progress(shared.invitation.id), [1, 2, 'pending'])
    const contenders = [alice, bob]
    const results = await Promise.all(contenders.map(s => request(s.accessToken, 'POST', '/invitations/accept', token, [200, 410])))
    assert.deepEqual([...results].sort(), [200, 410])
    assert.deepEqual(await progress(shared.invitation.id), [2, 2, 'redeemed'])
    const winner = contenders[results.indexOf(200)]
    const other = contenders[results.indexOf(410)]
    const members = (await request(admin, 'GET', path + '/groups'))[0].userIds
    assert.equal(members.length, 2)
    assert.ok(members.includes(winner.user.id))
    const membership = path + '/groups/' + group.id + '/members/' + winner.user.id
    await request(winner.accessToken, 'DELETE', membership, undefined, 403)
    await request(admin, 'DELETE', membership, undefined, 204)
    assert.equal((await request(admin, 'GET', path + '/groups'))[0].userIds.includes(winner.user.id), false)
    await request(admin, 'PUT', membership, undefined, 204)
    assert.equal((await request(admin, 'GET', path + '/groups'))[0].userIds.length, 2)
    const revoked = await request(admin, 'POST', invitations, { maxUses: 3 }, 201)
    await request(other.accessToken, 'POST', '/invitations/accept', { token: revoked.token })
    await request(admin, 'DELETE', invitations + '/' + revoked.invitation.id, undefined, 204)
    await request(admin, 'POST', '/invitations/accept', { token: revoked.token }, 410)
    assert.deepEqual(await progress(revoked.invitation.id), [1, 3, 'revoked'])
  })
  await t.test('conference templates are shared, versioned and authorized independently from tags', async () => {
    const room = await request(admin, 'POST', '/workspaces', { name: 'Template workshop' }, 201)
    const w = '/workspaces/' + room.id
    const templates = w + '/instruction-templates'
    const tags = w + '/message-tags'
    for (const [user, grant] of [[alice, 'conference.instructions.templates.manage'], [bob, 'conference.messages.templates.manage']]) {
      const group = await request(admin, 'POST', w + '/groups', { name: grant, permissionKeys: [grant] }, 201)
      const invitation = await request(admin, 'POST', w + '/invitations', { groupIds: [group.id] }, 201)
      await request(user.accessToken, 'POST', '/invitations/accept', { token: invitation.token })
    }
    const chairs = await request(admin, 'POST', w + '/groups', { name: 'Chair', permissionKeys: permissions }, 201)
    await request(admin, 'PUT', w + '/groups/' + chairs.id + '/members/' + chair.user.id, undefined, 204)
    const definition = { name: '外交照会', titleMode: 'fixed', titlePattern: '【{席位简称}】{会期}：{subject} {field1} field{1}',
      fields: [{ key: 'subject', label: '事由', kind: 'text', required: true },
        { key: 'field1', label: '接收方', kind: 'text', description: '填写接收方全称。' },
        { key: 'topics', label: '议题', kind: 'multiselect', options: ['甲', '乙'] }] }
    await request(bob.accessToken, 'POST', templates, { definition }, 403)
    await request(delegate, 'POST', tags, { name: '新闻' }, 403)
    await request(delegate, 'POST', templates, { definition: { ...definition, titlePattern: '{未知}' } }, 400)
    await request(delegate, 'POST', templates, { definition: { ...definition,
      fields: [...definition.fields, { key: '席位简称', label: '简称', kind: 'text' }] } }, 400)
    const first = await request(delegate, 'POST', templates, { definition })
    assert.equal(first.isDefault, true)
    const shared = await request(bob.accessToken, 'GET', templates + '/' + first.id)
    assert.equal(shared.definition.fields.find(f => f.key === 'field1').description, '填写接收方全称。')
    assert.equal((await request(bob.accessToken, 'GET', templates))[0].id, first.id)
    const plain = { ...definition, titleMode: 'manual', titlePattern: null }
    const another = await request(admin, 'POST', templates, { definition: plain })
    await request(admin, 'PUT', templates + '/default', { id: another.id })
    assert.equal((await request(bob.accessToken, 'GET', templates))[0].id, another.id)
    const inputs = { templateId: first.id, templateVersion: 1, fieldValues: { subject: '休会', field1: '秘书处', topics: ['乙'] } }
    const instr = w + '/instructions'
    await request(bob.accessToken, 'POST', instr, { title: 'x', content: 'x' }, 400)
    await request(bob.accessToken, 'POST', instr, { ...inputs, fieldValues: {} }, 400)
    await request(bob.accessToken, 'POST', instr, { ...inputs, fieldValues: { subject: 'test', topics: ['丙'] } }, 400)
    const item = await request(bob.accessToken, 'POST', instr, { ...inputs, title: '客户端标题' }, 201)
    const target = instr + '/' + item.id
    assert.equal((await request(bob.accessToken, 'GET', target)).revisions[0].title, '【bob】整场会议：休会 秘书处 秘书处')
    const bobSeat = w + '/members/' + bob.user.id + '/seat'
    await request(admin, 'PUT', bobSeat, { representation: '巴西联邦共和国', seatShortName: '巴西' }, 204)
    await request(admin, 'PUT', bobSeat, { representation: '巴西联邦共和国', seatShortName: '' }, 204)
    assert.equal((await request(bob.accessToken, 'GET', instr + '/context')).seatShortName, null)
    await request(delegate, 'PUT', templates + '/' + first.id, { definition: plain, expectedVersion: 1 })
    await request(delegate, 'PUT', templates + '/' + first.id, { definition, expectedVersion: 1 }, 409)
    await request(bob.accessToken, 'POST', instr, inputs, 409)
    await request(admin, 'DELETE', templates + '/' + first.id)
    await request(admin, 'POST', target + '/reviews', { expectedVersion: 1, decision: 'returned', feedback: '补充理由' })
    await request(bob.accessToken, 'POST', target + '/revisions', { ...inputs, expectedVersion: 2, fieldValues: { subject: '延长会期' } })
    const revisions = (await request(bob.accessToken, 'GET', target)).revisions
    assert.deepEqual(revisions.map(r => [r.templateVersion, r.fieldValues.subject]), [[1, '休会'], [1, '延长会期']])
    assert.deepEqual(revisions.map(r => r.title), ['【bob】整场会议：休会 秘书处 秘书处', '【巴西联邦共和国】整场会议：延长会期'])
    assert.equal((await request(bob.accessToken, 'GET', templates + '/' + first.id + '?version=1')).definition.titleMode, 'fixed')
    await request(admin, 'GET', otherBase + '/instruction-templates/' + first.id, undefined, 404)

    const news = await request(bob.accessToken, 'POST', tags, { name: '新闻' })
    const policy = await request(admin, 'POST', tags, { name: '政策' })
    await request(bob.accessToken, 'POST', tags, { name: '新闻' }, 409)
    const msg = { audience: 'recipients', title: '提案', content: '宣读', recipients: [{ userId: alice.user.id }], tagIds: [news.id, policy.id] }
    await request(bob.accessToken, 'POST', w + '/messages', msg, 403)
    const sent = await request(admin, 'POST', w + '/messages', msg, 201)
    await request(admin, 'POST', otherBase + '/messages', { ...msg, audience: 'conference', recipients: [] }, 400)
    const feed = w + '/messages?tagId=' + news.id + '&query=' + encodeURIComponent('宣读')
    assert.equal((await request(bob.accessToken, 'GET', feed)).length, 0)
    assert.equal((await request(delegate, 'GET', feed))[0].tags.length, 2)
    await request(bob.accessToken, 'PATCH', tags + '/' + news.id, { name: '局势更新' })
    await request(bob.accessToken, 'DELETE', tags + '/' + news.id)
    assert.equal((await request(delegate, 'GET', tags)).length, 1)
    assert.ok((await request(delegate, 'GET', tags + '?includeArchived=true')).find(t => t.id === news.id).archived)
    assert.ok((await request(delegate, 'GET', w + '/messages/' + sent.id)).tags.some(t => t.name === '局势更新'))
    assert.equal((await request(delegate, 'GET', feed)).length, 1)
    await request(admin, 'POST', w + '/messages', msg, 400)
  })
  await t.test('a resumed session extends its sliding lifetime while expired or revoked sessions fail', async () => {
    const key = crypto.randomUUID()
    const auth = (path, headers, body) => fetch(url + '/api/v1/auth/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    })
    const login = await auth('login', { 'X-Munus-Window': key }, { username: 'alice', password })
    assert.equal(login.status, 200)
    const session = await login.json()
    assert.ok(Date.parse(session.expiresAt) - Date.now() > 29 * 24 * 60 * 60 * 1000)
    const ticket = login.headers.getSetCookie()[0]
    assert.ok(ticket && /httponly/i.test(ticket) && /samesite=strict/i.test(ticket) && ticket.includes('path=/api/v1/auth/resume'))
    assert.ok(!ticket.includes(key) && !ticket.includes(session.accessToken))
    const headers = { Cookie: ticket.split(';')[0], 'X-Munus-Window': key }
    const { createHash } = await import('node:crypto')
    const hashToken = token => createHash('sha256').update(token).digest('hex').toUpperCase()
    const nearExpiry = Math.floor(Date.now() / 1000) + 60
    const sqliteRenew = new DatabaseSync(join(dir, 'munus.db'))
    try {
      sqliteRenew.prepare('UPDATE Sessions SET ExpiresAt = ? WHERE TokenHash = ?').run(nearExpiry, hashToken(session.accessToken))
    } finally { sqliteRenew.close() }
    const resume = () => auth('resume', headers)
    const restored = await resume()
    assert.equal(restored.status, 200)
    assert.ok(restored.headers.getSetCookie().some(cookie => cookie.startsWith(headers.Cookie.split('=')[0] + '=')))
    const recovered = await restored.json()
    assert.equal(recovered.accessToken, session.accessToken)
    assert.equal(recovered.user.id, alice.user.id)
    assert.ok(Date.parse(recovered.expiresAt) - Date.now() > 29 * 24 * 60 * 60 * 1000)
    assert.equal((await auth('resume', { 'X-Munus-Window': key })).status, 401)
    assert.equal((await auth('resume', { ...headers, 'X-Munus-Window': crypto.randomUUID() })).status, 401)
    const logout = await auth('logout', { ...headers, Authorization: 'Bearer ' + session.accessToken })
    assert.equal(logout.status, 204)
    assert.ok(logout.headers.getSetCookie().some(cookie => cookie.startsWith(headers.Cookie.split('=')[0] + '=;')))
    assert.equal((await resume()).status, 401)

    const next = await auth('login', { 'X-Munus-Window': key }, { username: 'alice', password })
    assert.equal(next.status, 200)
    headers.Cookie = next.headers.getSetCookie()[0].split(';')[0]
    const { accessToken } = await next.json()
    const sqlite = new DatabaseSync(join(dir, 'munus.db'))
    try {
      sqlite.prepare('UPDATE Sessions SET ExpiresAt = 0 WHERE TokenHash = ?').run(hashToken(accessToken))
    } finally { sqlite.close() }
    assert.equal((await resume()).status, 401)
  })
  await t.test('delegate registration is atomic, scoped to one meeting and requires a new password', async () => {
    const owner = bob.accessToken
    const room = await request(owner, 'POST', '/workspaces', { name: 'Registration' }, 201)
    const root = '/workspaces/' + room.id
    const path = root + '/members/register'
    const invite = await request(owner, 'POST', root + '/invitations', {}, 201)
    await request(delegate, 'POST', '/invitations/accept', { token: invite.token })
    const permission = 'workspace.members.register'
    const staff = await request(owner, 'POST', root + '/groups', { name: 'Staff', permissionKeys: [permission] }, 201)
    const credentials = { username: 'FR-01', password: crypto.randomUUID() }
    const rows = [{ ...credentials, representation: ' France ', seatShortName: 'FR', roleName: 'Delegate' },
      { username: 'ES-01', password }]
    const submit = { rows, confirm: true }
    await request(delegate, 'POST', path, submit, 403)
    await request(owner, 'PUT', root + '/groups/' + staff.id + '/members/' + alice.user.id, undefined, 204)
    assert.ok((await request(delegate, 'GET', root + '/access')).permissionKeys.includes(permission))
    await request(delegate, 'GET', root + '/members', undefined, 403)
    const assigned = { rows: [{ username: 'staff-01', password, groupId: staff.id }], confirm: true }
    await request(delegate, 'POST', path, assigned, 403)
    await request(admin, 'POST', otherBase + '/members/register', assigned, 400)
    await request(delegate, 'POST', path, { rows }, 204)
    const invalid = await request(delegate, 'POST', path, {
      rows: [...rows, { username: 'ALICE', password }], confirm: true }, 400)
    assert.ok(invalid.errors['rows[2]'])
    await request(delegate, 'POST', path, { rows: [rows[0], { username: 'fr-01', password }], confirm: true }, 400)
    assert.equal((await request(owner, 'GET', root + '/members')).length, 2)
    await request(delegate, 'POST', path, submit, 204)
    await request(delegate, 'POST', path, { rows: [{ username: 'over1', password }, { username: 'over2', password }] }, 400)
    await request(owner, 'POST', path, assigned, 204)
    const list = await request(owner, 'GET', root + '/members')
    assert.equal(list.length, 5)
    const member = list.find(m => m.username === credentials.username)
    assert.deepEqual([member.representation, member.seatShortName, member.roleName], ['France', 'FR', 'Delegate'])
    assert.ok((await request(owner, 'GET', root + '/groups'))[0].userIds.includes(list.find(m => m.username === 'staff-01').userId))
    const first = await request(null, 'POST', '/auth/login', credentials, 409)
    assert.equal(first.code, 'password_change_required')
    assert.ok(!first.accessToken)
    await request(null, 'POST', '/auth/login', { ...credentials, newPassword: credentials.password }, 400)
    const session = await request(null, 'POST', '/auth/login', { ...credentials, newPassword: password })
    assert.equal(session.user.isInstanceAdministrator, false)
    assert.deepEqual((await request(session.accessToken, 'GET', '/workspaces')).map(w => w.id), [room.id])
    await request(null, 'POST', '/auth/login', credentials, 401)
    await request(null, 'POST', '/auth/login', { username: credentials.username, password })
  })
  // A refused audit insert must roll back the review as well.
  const db = new DatabaseSync(join(dir, 'munus.db'))
  try {
    db.exec('PRAGMA foreign_keys = ON')
    assert.throws(() => db.prepare('UPDATE Instructions SET RoundId = ? WHERE Id = ?')
      .run(foreign.id.toUpperCase(), item.id.toUpperCase()), /FOREIGN KEY/)
    db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON AuditEvents BEGIN SELECT RAISE(ABORT, 'test'); END")
    await request(admin, 'POST', base + '/members/register', {
      rows: [{ username: 'rollback1', password }, { username: 'rollback2', password }], confirm: true }, 500)
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM AspNetUsers WHERE UserName LIKE 'rollback%'").get().n, 0)
    await request(admin, 'POST', path + '/reviews', { expectedVersion: 5, decision: 'inProgress' }, 500)
    const afterFailure = await request(admin, 'GET', path)
    assert.equal(afterFailure.version, 5)
    assert.equal(afterFailure.reviews.length, 3)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
})

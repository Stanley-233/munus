import assert from 'node:assert/strict'
import test from 'node:test'
import { parseText, prepareRoster, readRoster } from '../apps/desktop-web/src/components/conference/delegateSheet.ts'

test('pasted roster keeps source row numbers, seats and distinct temporary passwords', () => {
  const rows = prepareRoster(parseText('席位名\t代表名\t职务\n法国\t FR \t常驻代表\n\n美国\tUS\t'), null)
  assert.deepEqual(rows.map(e => [e.line, e.row.username, e.row.representation, e.row.roleName, e.row.groupId]),
    [[2, 'FR', '法国', '常驻代表', null], [4, 'US', '美国', null, null]])
  assert.ok(rows.every(e => e.generated && e.row.password.length === 16))
  assert.notEqual(rows[0].row.password, rows[1].row.password)
})

test('CSV handles BOMs, quoted commas, leading zeros and existing groups', async () => {
  const csv = new File(['\uFEFF账号,席位,密码,用户组\r\nFR,"France, Republic",00123,代表\r\n'], '名单.csv')
  const sheet = await readRoster(csv)
  const [entry] = prepareRoster(sheet, [{ name: '代表', id: 'group' }])
  assert.equal(entry.row.username, 'FR')
  assert.equal(entry.row.password, '00123')
  assert.equal(entry.generated, false)
  assert.equal(entry.row.representation, 'France, Republic')
  assert.equal(entry.row.groupId, 'group')
  assert.throws(() => prepareRoster(sheet, null), /权限管理员/)
  assert.throws(() => prepareRoster(sheet, []), /第 2 行/)
})

test('rejects malformed, ambiguous or oversized rosters', () => {
  assert.throws(() => parseText('用户名,席位\nFR,"法国'), /引号/)
  assert.throws(() => prepareRoster([['席位']], null), /用户名/)
  assert.throws(() => prepareRoster([['用户名', '账号']], null), /重复/)
  assert.throws(() => prepareRoster([['用户名'], ['USA', '美国']], null), /列数/)
  assert.throws(() => prepareRoster([['用户名'], ...Array(101).fill(['FR'])], null), /100/)
})

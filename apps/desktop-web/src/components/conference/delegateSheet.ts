import Papa from 'papaparse'
import type { DelegateRow, GroupResponse } from '../../api/types.ts'
import { saveBlob } from './saveJsonDraft.ts'

export interface Entry {
  applicant?: string
  line: number
  row: DelegateRow
  group: string
  generated: boolean
}

const headers = ['用户名', '初始密码', '席位', '席位简称', '职务', '用户组']
const aliases = new Map([['账号', '用户名'], ['代表名', '用户名'], ['席位名', '席位'], ['密码', '初始密码']])

export function parseText(text: string) {
  const first = text.split(/\r?\n/, 1)[0]
  const parsed = Papa.parse<string[]>(text, { delimiter: first.includes('\t') ? '\t' : ',' })
  if (parsed.errors.length) throw new Error('表格中的引号未正确配对，请检查后重试。')
  return parsed.data
}

export async function readRoster(file: File) {
  if (file.size > 2 * 1024 * 1024) throw new Error('请选择不超过 2 MB 的名单文件。')
  if (/\.csv$/i.test(file.name)) {
    const bytes = await file.arrayBuffer()
    let text: string
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    catch { text = new TextDecoder('gb18030').decode(bytes) }
    return parseText(text)
  }
  if (!/\.xlsx$/i.test(file.name)) throw new Error('请选择 .xlsx 或 .csv 文件。')
  const { readSheet } = await import('read-excel-file/browser')
  try {
    const sheet = await readSheet(file, 1, { trim: false, parseNumber: value => value })
    return sheet.map(row => row.map(value => String(value ?? '')))
  } catch { throw new Error('无法读取 Excel，请检查文件格式或另存为 CSV。') }
}

function initialPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => alphabet[byte % alphabet.length]).join('')
}

export function prepareRoster(sheet: string[][], groups: GroupResponse[] | null): Entry[] {
  const columns = (sheet[0] ?? []).map(value => aliases.get(value.trim()) ?? value.trim())
  if (!columns.includes('用户名')) throw new Error('请在第一行添加「用户名」表头。')
  for (const name of headers) {
    if (columns.indexOf(name) !== columns.lastIndexOf(name)) throw new Error(`「${name}」列重复，请保留一列。`)
  }
  const entries: Entry[] = []
  for (const [index, cells] of sheet.entries()) {
    if (!index || !cells.some(cell => cell.trim())) continue
    const line = index + 1
    if (cells.slice(columns.length).some(cell => cell.trim())) throw new Error(`第 ${line} 行超出表头列数。`)
    const get = (name: string) => cells[columns.indexOf(name)]?.trim() ?? ''
    const group = get('用户组')
    const groupId = group ? groups?.find(g => g.name === group)?.id : null
    if (group && !groupId) throw new Error(groups ? `第 ${line} 行的用户组「${group}」不存在，请先创建。`
      : '仅会议所有者和权限管理员可分配用户组，请清空「用户组」列。')
    const password = cells[columns.indexOf('初始密码')] ?? ''
    entries.push({ line, group, generated: !password, row: {
      username: get('用户名'), password: password || initialPassword(), groupId: groupId ?? null,
      representation: get('席位') || null, seatShortName: get('席位简称') || null, roleName: get('职务') || null,
    } })
    if (entries.length > 100) throw new Error('每批最多注册 100 人，请分批导入。')
  }
  if (!entries.length) throw new Error('请在表头下填写至少一名代表。')
  return entries
}

export async function saveRoster(entries: Entry[], includeGroup: boolean) {
  const { default: writeSheet } = await import('write-excel-file/browser')
  const applicants = entries.some(e => e.applicant)
  const columns = [...(applicants ? ['报名人'] : []), ...(includeGroup ? headers : headers.slice(0, -1))]
  const rows = entries.map(({ row, group, applicant }) =>
    [...(applicants ? [applicant] : []), row.username, row.password, row.representation, row.seatShortName, row.roleName, group]
      .slice(0, columns.length).map(value => ({ type: String, value: value ?? '' })))
  const blob = await writeSheet([
    columns.map(value => ({ value, fontWeight: 'bold' as const, backgroundColor: '#E6EDF3' })), ...rows,
  ], { columns: columns.map(() => ({ width: 24 })) }).toBlob()
  await saveBlob(entries.length ? 'Munus-代表账号分发表.xlsx' : 'Munus-批量注册模板.xlsx', blob)
}

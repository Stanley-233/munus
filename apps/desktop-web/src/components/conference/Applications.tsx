import { useState } from 'react'
import { Download } from 'lucide-react'
import type { Application, Decision, RegistrationApi } from '../../api/registration.ts'
import type { GroupResponse } from '../../api/types.ts'
import { dateTime, useConferenceQuery, useWrite } from './data.ts'
import { Empty, ReadState, Refresh } from './QueryState.tsx'
import { MeetingDialog } from './MeetingDialog.tsx'
import { DelegateRegistration } from './DelegateRegistration.tsx'
import type { RegistrationProps } from './Registration.tsx'
import { saveBlob } from './saveJsonDraft.ts'

const decisions = { pending: '待审', accepted: '已录取', rejected: '未录取' }
const summary = (a: Application) => a.answers.find(x => !x.fileId && x.value)?.value || a.id.slice(0, 8)
const progress = (a: Application) => a.username ? '已入会 · ' + a.username : a.invitationId ? '已邀请'
  : a.expired ? '邀请已过期' : '未办理'

async function exportRows(api: RegistrationApi, ids: string[]) {
  const rows = await api.exportRows(ids)
  const { default: writeSheet } = await import('write-excel-file/browser')
  const fields = [...new Set(rows.flatMap(r => r.answers.map(a => a.label)))]
  const headers = ['回执编号', '报名时间', '审核结果', ...fields]
  const table = rows.map(r => {
    const values = new Map(r.answers.map(a => [a.label, a.value]))
    return [r.id, dateTime(r.submittedAt), decisions[r.decision], ...fields.map(f => values.get(f) ?? '')]
      .map(value => ({ type: String, value }))
  })
  const blob = await writeSheet([headers.map(value => ({ value, fontWeight: 'bold' as const })), ...table],
    { columns: headers.map(() => ({ width: 24 })) }).toBlob()
  await saveBlob('Munus-报名名单.xlsx', blob)
}

export function Applications({ api, client, workspace, access }: RegistrationProps & { api: RegistrationApi }) {
  const [filter, setFilter] = useState('')
  const [receipt, setReceipt] = useState('')
  const [removing, setRemoving] = useState(false)
  const [page, setPage] = useState(1)
  const [selected, select] = useState<string[]>([])
  const [detail, open] = useState<Application>()
  const [token, setToken] = useState('')
  const [batch, prepare] = useState<{ groups: GroupResponse[] | null; applications: Application[] }>()
  const [decision, confirm] = useState<Decision>()
  const write = useWrite()
  const canInvite = access.permissionKeys.includes('workspace.invitations.manage')
  const register = access.permissionKeys.includes('workspace.members.register')
  const list = useConferenceQuery(filter + page + receipt, signal => api.entries(filter, page, receipt, signal))
  const refresh = () => { select([]); open(undefined); list.refresh() }
  const rows = list.data?.items ?? []
  const checked = rows.filter(a => selected.includes(a.id))
  const ready = checked.length > 0 && checked.every(a => !a.username && !a.invitationId)
  const admitted = ready && checked.every(a => a.decision === 'accepted')
  const review = (result: Decision) => write.run(async () => {
    await api.review(selected, result)
    confirm(undefined)
    setPage(1)
    refresh()
  })
  const errors = write.error && <p className="meeting-error" role="alert">{write.error}</p>
  return <section className="signup-list">
    <div className="meeting-section-title"><h2>报名名单</h2><Refresh onClick={refresh} disabled={write.busy} /></div>
    <form className="meeting-tools" onSubmit={e => {
      e.preventDefault()
      setReceipt(String(new FormData(e.currentTarget).get('receipt') ?? '').trim())
      select([]); setPage(1)
    }}>
      <select aria-label="审核结果" value={filter} onChange={e => { setFilter(e.target.value); select([]); setPage(1) }}>
        <option value="">全部结果</option>
        {Object.entries(decisions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <label className="meeting-search"><input name="receipt" type="search" placeholder="完整回执编号" aria-label="回执编号"
        pattern="[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}"
        onChange={e => { if (!e.target.value && receipt) { setReceipt(''); setPage(1); select([]) } }} /></label>
      <button className="meeting-secondary">查找</button>
    </form>
    {checked.length > 0 && <div className="meeting-tools">
        <span>已选 {checked.length} 人</span>
        {ready && (['accepted', 'rejected', 'pending'] as const).map(d => checked.some(a => a.decision !== d) &&
          <button key={d} className="meeting-secondary" disabled={write.busy} onClick={() => confirm(d)}>
            {{ accepted: '录取', rejected: '不录取', pending: '转回待审' }[d]}</button>)}
        {register && admitted && <button className="meeting-primary" disabled={write.busy} onClick={() => void write.run(async () => {
          const groups = access.isOwner || access.isPermissionAdministrator ? await client.listGroups(workspace.id) : null
          prepare({ groups, applications: checked })
        })}>批量开户</button>}
        <button className="meeting-secondary" disabled={write.busy} onClick={() => void write.run(() => exportRows(api, selected))}>
          <Download size={15} />导出选中</button>
        {access.isOwner && <button className="meeting-text-button" disabled={write.busy}
          onClick={() => setRemoving(true)}>删除材料</button>}
    </div>}
    {!decision && !detail && !removing && errors}
    {!list.data ? <ReadState error={list.error} retry={refresh} /> : !rows.length ? <Empty>暂无符合条件的报名</Empty> :
      <div className="meeting-table-scroll"><table className="meeting-table">
        <thead><tr><th><input type="checkbox" aria-label="全选本页" checked={checked.length === rows.length}
          onChange={e => select(e.target.checked ? rows.map(a => a.id) : [])} /></th>
          <th>报名资料</th><th>报名时间</th><th>审核结果</th><th>入会进度</th><th>操作</th></tr></thead>
        <tbody>{rows.map(a => <tr key={a.id}>
          <td><input type="checkbox" aria-label={'选择 ' + summary(a)} checked={selected.includes(a.id)}
            onChange={e => select(e.target.checked ? [...selected, a.id] : selected.filter(id => id !== a.id))} /></td>
          <td><button className="meeting-text-button" onClick={() => open(a)}>{summary(a).slice(0, 36)}</button>
            <small>{a.id.slice(0, 8)} · 第 {a.version} 版</small></td>
          <td>{dateTime(a.submittedAt)}</td><td>{decisions[a.decision]}</td><td>{progress(a)}</td>
          <td><button className="meeting-text-button" onClick={() => open(a)}>查看</button></td>
        </tr>)}</tbody>
      </table></div>}
    {list.data && <div className="meeting-pagination"><span>共 {list.data.total} 人 · 第 {page} 页</span>
      {page > 1 && <button onClick={() => { select([]); setPage(page - 1) }}>上一页</button>}
      {page * 50 < list.data.total && <button onClick={() => { select([]); setPage(page + 1) }}>下一页</button>}
    </div>}
    {removing && <MeetingDialog title={'永久删除 ' + checked.length + ' 份报名材料？'}
      busy={write.busy} onClose={() => setRemoving(false)}>
      <p>选中的报名记录和附件将被删除，无法恢复。已创建的账号、席位和审计日志将保留。</p>
      {errors}<button className="meeting-primary" disabled={write.busy} onClick={() => void write.run(async () => {
        await api.remove(selected); setRemoving(false); setPage(1); refresh()
      })}>确认删除材料</button>
    </MeetingDialog>}
    {decision && <MeetingDialog title={'将 ' + checked.length + ' 份报名设为「' + decisions[decision] + '」？'}
      busy={write.busy} onClose={() => confirm(undefined)}>
      <p>只更新审核结果，不会自动创建账号或发送邀请。</p>
      {errors}<button className="meeting-primary" disabled={write.busy} onClick={() => void review(decision)}>确认审核</button>
    </MeetingDialog>}
    {detail && <MeetingDialog title="报名资料" busy={write.busy} onClose={() => open(undefined)}>
      <div className="meeting-form signup-preview">
        <div className="meeting-muted">{detail.id}<br />{dateTime(detail.submittedAt)} · {decisions[detail.decision]} · {progress(detail)}</div>
        {detail.answers.map(a => <div key={a.label}><strong>{a.label}</strong>
          <div>{a.fileId ? <button disabled={write.busy} className="meeting-text-button"
            onClick={() => void write.run(async () => saveBlob(a.value, await api.file(a.fileId!)))}>下载 · {a.value}</button> : a.value || '—'}</div>
        </div>)}
        {errors}
        {!detail.username && !detail.invitationId && <div className="delegate-actions">
          {(['accepted', 'rejected'] as const).map(d => d !== detail.decision &&
            <button key={d} className="meeting-secondary" onClick={() => { select([detail.id]); open(undefined); confirm(d) }}>
              {d === 'accepted' ? '录取' : '不录取'}</button>)}
          {canInvite && detail.decision === 'accepted' && <button className="meeting-primary" disabled={write.busy}
            onClick={() => void write.run(async () => { setToken((await api.invite(detail.id)).token); refresh() })}>生成单次邀请</button>}
        </div>}
        {canInvite && detail.invitationId && <button className="meeting-secondary" disabled={write.busy}
          onClick={() => void write.run(async () => { await client.revokeInvitation(workspace.id, detail.invitationId!); refresh() })}>撤销邀请</button>}
      </div>
    </MeetingDialog>}
    {token && <MeetingDialog title="单次邀请" onClose={() => setToken('')}>
      <div className="meeting-form">邀请 7 天内有效。请单独交给本人，关闭后无法再查看。
        <input aria-label="邀请码" readOnly value={token} onFocus={e => e.target.select()} />
        <button className="meeting-primary" onClick={() => void write.run(() => navigator.clipboard.writeText(token))}>复制邀请码</button>
      </div>
    </MeetingDialog>}
    {batch && <DelegateRegistration {...batch} client={client} workspace={workspace} onRegistered={refresh} onClose={() => prepare(undefined)} />}
  </section>
}

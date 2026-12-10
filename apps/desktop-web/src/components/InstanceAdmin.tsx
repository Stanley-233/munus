import { useEffect, useRef, useState, type FormEvent } from 'react'
import { formatApiError, type MunusClient } from '../api/munusClient.ts'
import type { AccountResponse, AdminDirectory } from '../api/types.ts'
import '../styles/instance-admin.css'

type AdminAction = { kind: 'conference' } | { kind: 'account' } | { kind: 'placement'; account: AccountResponse }

interface AdminProps {
  client: MunusClient
  user: AccountResponse
  onBack: () => void
}

export function InstanceAdmin({ client, user, onBack }: AdminProps) {
  const [directory, setDirectory] = useState<AdminDirectory | null>(null)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [section, setSection] = useState<'conferences' | 'users'>('conferences')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [action, setAction] = useState<AdminAction | null>(null)
  const refresh = () => { setError(''); setRevision(value => value + 1) }
  useEffect(() => {
    const controller = new AbortController()
    client.getAdminDirectory(controller.signal).then(data => {
      if (!controller.signal.aborted) setDirectory(data)
    }).catch(err => {
      if (!controller.signal.aborted) setError(formatApiError(err, '读取系统目录失败。'))
    })
    return () => controller.abort()
  }, [client, revision])

  const meetings = directory?.workspaces ?? []
  const accounts = directory?.users ?? []
  const memberships = directory?.memberships ?? []
  const owners = new Map(accounts.map(account => [account.id, account.username]))
  const names = new Map(meetings.map(meeting => [meeting.id, meeting.name]))
  const memberCounts = new Map<string, number>()
  const joined = new Map<string, string[]>()
  for (const member of memberships) {
    memberCounts.set(member.workspaceId, (memberCounts.get(member.workspaceId) ?? 0) + 1)
    const ids = joined.get(member.userId) ?? []
    ids.push(member.workspaceId)
    joined.set(member.userId, ids)
  }
  const needle = query.trim().toLocaleLowerCase()
  const visibleMeetings = meetings.filter(m => m.name.toLocaleLowerCase().includes(needle))
  const visibleUsers = accounts.filter(u => u.username.toLocaleLowerCase().includes(needle) &&
    (!filter || joined.get(u.id)?.includes(filter)))
  const conferences = section === 'conferences'
  const changeSection = (next: typeof section, workspaceId = '') => {
    setSection(next); setQuery(''); setFilter(workspaceId)
  }
  return (
    <section className="munus-admin" aria-labelledby="admin-title">
      <header className="munus-admin-top">
        <div className="munus-admin-brand"><img src="/munus.svg" alt="" width="28" height="28" draggable={false} />Munus</div>
        <h1 id="admin-title">系统管理</h1>
        <span className="munus-admin-operator">{user.username}</span>
        <button autoFocus className="munus-btn munus-btn-secondary" onClick={onBack}>返回工作台</button>
      </header>
      <div className="munus-admin-body">
        <nav aria-label="系统管理栏目">
          <button aria-current={conferences ? 'page' : undefined} onClick={() => changeSection('conferences')}>会议{directory && <span>{meetings.length}</span>}</button>
          <button aria-current={!conferences ? 'page' : undefined} onClick={() => changeSection('users')}>用户{directory && <span>{accounts.length}</span>}</button>
        </nav>
        <div className="munus-admin-heading">
          <h2>{conferences ? '会议目录' : '用户目录'}</h2>
          <button className="munus-btn munus-btn-primary" disabled={!directory}
            onClick={() => setAction({ kind: conferences ? 'conference' : 'account' })}>{conferences ? '创建会议' : '创建用户'}</button>
        </div>
        <div className="munus-admin-tools">
          <input className="munus-input" type="search" aria-label={conferences ? '搜索会议' : '搜索用户'}
            placeholder={conferences ? '搜索会议名称' : '搜索用户名'} value={query} onChange={e => setQuery(e.target.value)} />
          {!conferences && <select className="munus-input" aria-label="按会议筛选用户" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="">所有会议</option>{meetings.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>}
          <button className="munus-btn munus-btn-ghost" onClick={refresh}>刷新</button>
        </div>
        {error && <p className="munus-banner munus-banner-error" role="alert">{error}</p>}
        {!directory ? (!error && <p role="status">正在读取目录…</p>) :
          <div className="munus-admin-table"><table aria-label={conferences ? '会议目录' : '用户目录'}>
            {conferences ? <>
              <thead><tr><th>会议名称</th><th>所有者</th><th>成员数</th><th>操作</th></tr></thead>
              <tbody>{visibleMeetings.map(m => <tr key={m.id}>
                <th scope="row">{m.name}</th><td>{owners.get(m.ownerId)}</td><td>{memberCounts.get(m.id) ?? 0}</td>
                <td><button className="munus-link-inline" onClick={() => changeSection('users', m.id)}>查看成员</button></td>
              </tr>)}</tbody>
            </> : <>
              <thead><tr><th>用户名</th><th>加入的会议</th><th>账号类型</th><th>操作</th></tr></thead>
              <tbody>{visibleUsers.map(u => <tr key={u.id}>
                <th scope="row">{u.username}</th><td>{joined.get(u.id)?.map(id => names.get(id)).join('、') || '尚未加入会议'}</td>
                <td>{u.isInstanceAdministrator ? '系统管理员' : '普通用户'}</td>
                <td><button className="munus-link-inline" disabled={!meetings.length}
                  onClick={() => setAction({ kind: 'placement', account: u })}>调整会议</button></td>
              </tr>)}</tbody>
            </>}
          </table>
          {(conferences ? visibleMeetings : visibleUsers).length === 0 && <p className="munus-admin-empty">
            {conferences && !meetings.length ? '尚未创建会议。' : '没有符合条件的记录。'}</p>}</div>}
      </div>
      {directory && action && <AdminForm client={client} user={user} action={action} directory={directory}
        onClose={() => setAction(null)} onSaved={() => { setAction(null); refresh() }} />}
    </section>
  )
}

interface AdminFormProps extends Pick<AdminProps, 'client' | 'user'> {
  action: AdminAction
  directory: AdminDirectory
  onClose: () => void
  onSaved: () => void
}

function AdminForm({ action, client, user, directory, onClose, onSaved }: AdminFormProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const account = action.kind === 'placement' ? action.account : undefined
  const { memberships, users, workspaces } = directory
  const joined = memberships.filter(m => m.userId === account?.id).map(m => m.workspaceId)
  const movingOwner = !!from && workspaces.some(w => w.id === from && w.ownerId === account?.id)
  const successors = movingOwner ? users.filter(u => u.id !== account?.id && memberships.some(m => m.workspaceId === from && m.userId === u.id)) : []
  const title = action.kind === 'conference' ? '创建会议' : action.kind === 'account' ? '创建用户' : '调整会议'
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const value = (key: string) => String(data.get(key) ?? '')
    setBusy(true); setError('')
    try {
      if (action.kind === 'conference') {
        await client.createConferenceFor(value('name').trim(), value('owner'))
      } else if (action.kind === 'account') {
        await client.createAccount(value('name').trim(), value('password'))
      } else {
        await client.placeUser(action.account.id, from || null, to, value('successor') || null)
      }
      onSaved()
    } catch (err) {
      setError(formatApiError(err, '保存失败。'))
    } finally { setBusy(false) }
  }
  return <dialog ref={dialog} aria-labelledby="admin-form-title" className="munus-admin-dialog" onCancel={event => {
    event.preventDefault(); if (!busy) onClose()
  }}>
    <h2 id="admin-form-title">{title}{account && ' · ' + account.username}</h2>
    <form className="munus-form" onSubmit={submit}>
      {action.kind === 'placement' ? <>
        <label className="munus-field">来源会议<select className="munus-input" value={from} onChange={e => { setFrom(e.target.value); setTo('') }}>
          <option value="">直接加入，保留现有会议</option>
          {workspaces.filter(w => joined.includes(w.id)).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select></label>
        <label className="munus-field">目标会议<select required className="munus-input" value={to} onChange={e => setTo(e.target.value)}>
          <option value="">选择会议</option>
          {workspaces.filter(w => w.id !== from && (from || !joined.includes(w.id))).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select></label>
        {movingOwner && <label className="munus-field">来源会议的接任所有者<select className="munus-input" name="successor" required defaultValue="">
          <option value="">{successors.length ? '选择现有成员' : '请先为来源会议添加其他成员'}</option>
          {successors.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
        </select></label>}
        {from && <p className="munus-muted-text">移动后，该用户将失去来源会议的访问权限。已提交的指令和消息保留在原会议。</p>}
      </> : <>
        <label className="munus-field">{action.kind === 'conference' ? '会议名称' : '用户名'}
          <input className="munus-input" name="name" required maxLength={action.kind === 'conference' ? 100 : 64} autoComplete="off" /></label>
        {action.kind === 'conference' ? <label className="munus-field">会议所有者<select className="munus-input" name="owner" defaultValue={user.id} required>
          {users.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
        </select></label> : <label className="munus-field">密码<input className="munus-input" name="password" type="password" required maxLength={256} autoComplete="new-password" /></label>}
      </>}
      {error && <p className="munus-banner munus-banner-error" role="alert">{error}</p>}
      <div className="munus-row-end">
        <button type="button" className="munus-btn munus-btn-ghost" disabled={busy} onClick={onClose}>取消</button>
        <button className="munus-btn munus-btn-primary" disabled={busy || (action.kind === 'placement' && (!to || (movingOwner && successors.length === 0)))}>
          {busy ? '保存中…' : action.kind === 'placement' ? (from ? '移动成员' : '加入会议') : title}</button>
      </div>
    </form>
  </dialog>
}

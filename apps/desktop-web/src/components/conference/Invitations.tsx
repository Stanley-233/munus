import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Ban, Check, Copy, Plus, Ticket } from 'lucide-react'
import type { CreatedInvitationResponse, GroupResponse, InvitationResponse, InvitationStatus } from '../../api/types.ts'
import { Refresh } from './QueryState.tsx'
import '../../styles/invitations.css'

const statusLabels: Record<InvitationStatus, string> = {
  pending: '可用', redeemed: '已用完', revoked: '已撤销', expired: '已过期',
}
const expiration = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

interface InvitationProps {
  invitations: InvitationResponse[]
  groups: GroupResponse[]
  canAdminister: boolean
  loading: boolean
  busy: boolean
  error: string | null
  onClearError: () => void
  onRefresh: () => void
  onRevoke: (id: string) => void
  onCreate: (hours: number, maxUses: number, groups: string[]) => Promise<CreatedInvitationResponse | null>
}

function InvitationForm({ groups, busy, onSubmit }: {
  groups: GroupResponse[]; busy: boolean; onSubmit: (hours: number, maxUses: number, groups: string[]) => Promise<void>
}) {
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { first.current?.focus() }, [])
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    void onSubmit(Number(fields.get('hours')), Number(fields.get('uses')), fields.getAll('group').map(String))
  }
  return <form className="invite-form" onSubmit={submit}>
    <label className="invite-setting"><span>最大使用次数</span><span className="invite-quantity">
      <input ref={first} type="number" name="uses" min={1} max={2147483647} step={1} defaultValue={1}
        required disabled={busy} data-testid="invite-max-uses" /><span>次</span></span></label>
    <label className="invite-setting"><span>有效期</span><span className="invite-setting-value">
      <span className="invite-quantity"><input type="number" name="hours" min={1} max={168} step={1} defaultValue={24}
        required disabled={busy} data-testid="invite-hours-input" /><span>小时</span></span>
      <small>最多 7 天</small></span></label>
    {groups.length > 0 && <fieldset className="invite-group-field"><legend>加入时分配用户组 <small>可选</small></legend>
      <div>{groups.map(group => <label key={group.id}><input type="checkbox" name="group" value={group.id}
        disabled={busy} data-testid={`invite-group-${group.id}`} /><span>{group.name}</span></label>)}</div></fieldset>}
    <footer><button className="meeting-primary" type="submit" disabled={busy} data-testid="create-invitation-submit">
      {busy ? '创建中…' : '创建邀请'}</button></footer>
  </form>
}

function InvitationToken({ invitation, audience }: { invitation: CreatedInvitationResponse; audience: string }) {
  const token = useRef<HTMLInputElement>(null)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle')
  useEffect(() => { token.current?.focus(); token.current?.select() }, [])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invitation.token)
      setCopyState('copied')
    } catch {
      token.current?.focus(); token.current?.select()
      setCopyState('manual')
    }
  }
  return <section className="invite-token">
    <p>复制令牌后发给受邀人。离开此页后无法再次查看令牌。</p>
    <div className="invite-token-control"><input ref={token} aria-label="邀请令牌" readOnly value={invitation.token}
      onFocus={e => e.target.select()} data-testid="created-invitation-token" />
      <button className="meeting-secondary" type="button" onClick={() => void copy()}>
        {copyState === 'copied' ? <Check /> : <Copy />}{copyState === 'copied' ? '已复制' : '复制令牌'}</button></div>
    {copyState === 'manual' && <p role="alert">请复制已选中的令牌。</p>}
    <dl><div><dt>邀请编号</dt><dd>#{invitation.invitation.id.slice(0, 8)}</dd></div>
      <div><dt>加入身份</dt><dd>{audience}</dd></div>
      <div><dt>使用上限</dt><dd>{invitation.invitation.maxUses ?? 1} 次</dd></div>
      <div><dt>到期时间</dt><dd>{expiration.format(new Date(invitation.invitation.expiresAt))}</dd></div></dl>
  </section>
}

export function Invitations({ invitations, groups, canAdminister, loading, busy, error, onClearError, onRefresh, onRevoke, onCreate }: InvitationProps) {
  const [page, setPage] = useState<'list' | 'new' | CreatedInvitationResponse>('list')
  const [history, setHistory] = useState(false)
  const newButton = useRef<HTMLButtonElement>(null)
  const groupNames = new Map(groups.map(g => [g.id, g.name]))
  const audience = (invite: InvitationResponse) => {
    if (!invite.groupIds.length) return '普通成员'
    if (!canAdminister) return `指定用户组（${invite.groupIds.length}）`
    return invite.groupIds.map(id => groupNames.get(id) ?? id.slice(0, 8)).join('、')
  }
  const back = () => { onClearError(); setPage('list'); requestAnimationFrame(() => newButton.current?.focus()) }
  const errorText = error && <p className="meeting-error" role="alert">{error}</p>
  if (page !== 'list') return <section className="invite-editor">
    <button className="meeting-text-button invite-back" type="button" disabled={busy} onClick={back}><ArrowLeft size={16} />邀请管理</button>
    <div className="meeting-title"><h1>{page === 'new' ? '新建邀请' : '邀请令牌'}</h1></div>
    {errorText}
    {page === 'new' ? <InvitationForm groups={canAdminister ? groups : []} busy={busy} onSubmit={async (hours, uses, ids) => {
      const created = await onCreate(hours, uses, ids)
      if (created) { setHistory(false); setPage(created) }
    }} /> : <InvitationToken invitation={page} audience={audience(page.invitation)} />}
  </section>

  const activeCount = invitations.filter(i => i.status === 'pending').length
  const rows = invitations.filter(i => history ? i.status !== 'pending' : i.status === 'pending')
  return <section className="invite-directory" data-testid="invitations-panel">
    <div className="meeting-title"><h1>邀请管理</h1><div>
      <Refresh onClick={onRefresh} disabled={loading || busy} />
      <button ref={newButton} className="meeting-primary" disabled={loading || busy}
        onClick={() => { onClearError(); setPage('new') }}><Plus />新建邀请</button></div></div>
    <div className="invite-tabs" role="group" aria-label="邀请记录范围">
      <button aria-pressed={!history} onClick={() => setHistory(false)}>可用邀请 <span>{activeCount}</span></button>
      <button aria-pressed={history} onClick={() => setHistory(true)}>历史邀请 <span>{invitations.length - activeCount}</span></button>
    </div>
    {errorText}
    {rows.length > 0 ? <table className="invite-table" aria-label={history ? '历史邀请' : '可用邀请'}>
      <thead><tr><th scope="col">加入身份</th><th scope="col">使用次数</th><th scope="col">到期时间</th><th scope="col">{history ? '状态' : '操作'}</th></tr></thead>
      <tbody>{rows.map(i => <tr key={i.id} data-testid={`invitation-row-${i.id}`}>
        <th scope="row"><strong>{audience(i)}</strong><small title={i.id}>#{i.id.slice(0, 8)}</small></th>
        <td className="invite-usage"><span className="invite-mobile-label">已用 </span>{i.useCount ?? (i.status === 'redeemed' ? 1 : 0)} / {i.maxUses ?? 1}</td>
        <td className="invite-expiry"><time dateTime={i.expiresAt}>{expiration.format(new Date(i.expiresAt))}</time><span className="invite-mobile-label"> 到期</span></td>
        <td className="invite-action">{history ? statusLabels[i.status] : <button type="button" className="meeting-text-button"
          title={`撤销邀请 #${i.id.slice(0, 8)}`} aria-label={`撤销邀请 #${i.id.slice(0, 8)}`} disabled={loading || busy}
          onClick={() => onRevoke(i.id)} data-testid={`revoke-invitation-${i.id}`}><Ban size={14} />撤销</button>}</td>
      </tr>)}</tbody>
    </table> : loading ? <p className="invite-empty" role="status">正在读取邀请…</p> :
      !error && <p className="invite-empty"><Ticket size={20} />{history ? '暂无历史邀请' : '暂无可用邀请'}</p>}
  </section>
}

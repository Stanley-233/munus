import { useState } from 'react'
import { ArrowRight, ChevronRight, Clock3, Plus } from 'lucide-react'
import type { Round } from '../../api/conference.ts'
import { dateTime, formValues, useConferenceQuery, useWrite, type ConferenceApi } from './data.ts'
import { Empty, ReadState, Refresh } from './QueryState.tsx'
import { InstructionReader, InstructionTable } from './Instructions.tsx'
import { MessageList, MessageReader } from './Messages.tsx'
import { MeetingDialog } from './MeetingDialog.tsx'
import { OverviewClock } from './Timeline.tsx'
import { useInbox } from './inboxState.ts'

export function Overview({ api, userId, name, role, rounds, review, canPublish, canAdvance, canManageTimeline, go }: {
  api: ConferenceApi; userId: string; name: string; role: string; rounds: ReturnType<typeof useConferenceQuery<Round[]>>; review: boolean; canPublish: boolean
  canAdvance: boolean; canManageTimeline: boolean
  go: (next: 'rounds' | 'timeline' | 'mine' | 'review' | 'messages') => void
}) {
  const [instruction, setInstruction] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const recent = useConferenceQuery('overview-instructions-' + (review ? 'all' : userId), signal =>
    api.instructions(new URLSearchParams({ limit: '4', ...(review ? {} : { submitterId: userId }) }), signal))
  const { messagesChange } = useInbox()
  const messages = useConferenceQuery('overview-messages', signal => api.messages(signal, new URLSearchParams({ limit: '3' })), undefined, messagesChange)
  const currentRound = <><span>当前回合</span>{rounds.data?.at(-1)?.name ?? '尚未开会'}</>
  return <>
    <div className="meeting-title"><div><h1>{name}</h1><p className="meeting-muted">我的身份 · {role}</p></div>
      <Refresh onClick={() => { rounds.refresh(); recent.refresh(); messages.refresh() }} /></div>
    <div className="meeting-overview-columns">
      <section aria-label="会议模拟时间">
        <div className="meeting-section-title"><h2>会议模拟时间</h2>{canManageTimeline && <button onClick={() => go('timeline')}>时间轴<ArrowRight /></button>}</div>
        <OverviewClock api={api} />
        {!rounds.data ? <ReadState error={rounds.error} retry={rounds.refresh} /> : canAdvance
          ? <button className="meeting-overview-round" onClick={() => go('rounds')}>{currentRound}<ChevronRight size={15} /></button>
          : <div className="meeting-overview-round">{currentRound}</div>}
      </section>
      <section aria-label="最近消息">
        <div className="meeting-section-title"><h2>最近消息</h2><button onClick={() => go('messages')}>查看消息<ArrowRight /></button></div>
        {messages.data ? (messages.data.length ? <MessageList items={messages.data} select={setMessage} />
          : <p className="meeting-muted">还没有会议消息</p>) : <ReadState error={messages.error} retry={messages.refresh} />}
      </section>
    </div>
    {recent.data ? recent.data.items.length > 0 && <section className="meeting-overview-instructions">
      <div className="meeting-section-title"><h2>最近指令</h2><button onClick={() => go(review ? 'review' : 'mine')}>查看指令<ArrowRight /></button></div>
      <InstructionTable items={recent.data.items} onSelect={setInstruction} />
    </section> : <ReadState error={recent.error} retry={recent.refresh} />}
    {instruction && <InstructionReader api={api} id={instruction} userId={userId} review={review} onClose={() => setInstruction(null)} onUpdated={recent.refresh} />}
    {message && <MessageReader api={api} id={message} userId={userId} canPublish={canPublish} onClose={() => setMessage(null)}
      onRevoked={() => { setMessage(null); messages.refresh() }} />}
  </>
}

export function Rounds({ api, rounds, refresh, canAdvance }: { api: ConferenceApi; rounds: Round[]; refresh: () => void; canAdvance: boolean }) {
  const [start, setStart] = useState(false)
  const write = useWrite()
  const current = rounds.at(-1)
  return <><div className="meeting-title"><h1>回合</h1><div><Refresh onClick={refresh} />{canAdvance &&
    <button className="meeting-primary" onClick={() => setStart(true)}><Plus />{current ? '推进会期' : '开始第一会期'}</button>}</div></div>
    {current ? <ol className="meeting-timeline">{rounds.toReversed().map(r => <li key={r.id}>
      <Clock3 size={17} /><div><strong>{r.name}</strong><small>{dateTime(r.startedAt)}</small></div>
      <span>{r.id === current.id ? '进行中' : '已结束'}</span></li>)}</ol> : <Empty>第一会期尚未开始</Empty>}
    {start && <MeetingDialog title={current ? '推进会期' : '开始第一会期'} onClose={() => setStart(false)} busy={write.busy}>
      <form className="meeting-form" onSubmit={e => {
        const field = formValues(e)
        void write.run(async () => { await api.advance(current?.id ?? null, field('name') || undefined); setStart(false); refresh() })
      }}><label>会期名称<input name="name" maxLength={100} defaultValue={`第 ${rounds.length + 1} 会期`} required /></label>
        {write.error && <p role="alert">{write.error} <button type="button" onClick={() => { setStart(false); refresh() }}>刷新会期</button></p>}
        <button className="meeting-primary" disabled={write.busy}>开始会期</button></form></MeetingDialog>}
  </>
}
const actionLabels: Record<string, string> = {
  'timeline.setTime': '设定模拟时间', 'timeline.setRate': '调整时间流速', 'timeline.pause': '暂停时间轴', 'timeline.resume': '恢复时间轴',
  'instruction-template.published': '发布指令模板', 'instruction-template.archived': '归档指令模板',
  'instruction-template.default': '设置默认指令模板', 'message-tag.created': '新建消息标签',
  'message-tag.renamed': '修改消息标签', 'message-tag.archived': '归档消息标签',
  'conference.created': '创建会议', 'conference.owner-transferred': '移交会议所有权',
  'round.started': '开始会期', 'instruction.submitted': '提交指令', 'instruction.resubmitted': '重新提交指令',
  'instruction.submission-paused': '暂停指令提交', 'instruction.submission-resumed': '恢复指令提交',
  'instruction.reviewed': '批改指令', 'message.published': '发布消息', 'message.revoked': '撤回消息',
  'member.seat-changed': '更新席位', 'member.administrator-changed': '变更管理员身份',
  'member.joined': '加入会议', 'member.assigned': '分配成员', 'member.moved-in': '调入成员', 'member.moved-out': '调出成员',
  'member.group-added': '加入用户组', 'member.group-removed': '移出用户组', 'group.created': '创建用户组',
  'group.updated': '更新用户组', 'group.deleted': '删除用户组', 'invitation.created': '创建邀请', 'invitation.revoked': '撤销邀请',
}
const sourceLabels: Record<string, string> = { ui: '桌面端', agent: 'Agent', api: 'API' }
const auditPageSize = 30

export function Audit({ api }: { api: ConferenceApi }) {
  const [actorId, setActorId] = useState('')
  const [action, setAction] = useState('')
  const [pages, setPages] = useState<number[]>([])
  const filters = useConferenceQuery('audit-filters', api.auditFilters)
  const params = new URLSearchParams({ limit: String(auditPageSize + 1) })
  if (actorId) params.set('actorId', actorId)
  if (action) params.set('action', action)
  if (pages.length) params.set('beforeId', String(pages.at(-1)))
  const entries = useConferenceQuery(params.toString(), signal => api.audit(params, signal))
  const rows = entries.data?.slice(0, auditPageSize)
  const filtered = !!(actorId || action)
  return <><div className="meeting-title"><h1>操作日志</h1><Refresh onClick={() => { setPages([]); entries.refresh(); filters.refresh() }} /></div>
    <div className="meeting-tools" role="group" aria-label="筛选操作日志">
      <select aria-label="操作用户" value={actorId} disabled={!filters.data} onChange={e => { setActorId(e.target.value); setPages([]) }}>
        <option value="">全部用户</option>
        {filters.data?.actors.map(actor => <option key={actor.actorId} value={actor.actorId}>{actor.actorName ?? actor.actorId}</option>)}
      </select>
      <select aria-label="操作类型" value={action} disabled={!filters.data} onChange={e => { setAction(e.target.value); setPages([]) }}>
        <option value="">全部操作类型</option>
        {filters.data?.actions.map(key => <option key={key} value={key}>{actionLabels[key] ?? key}</option>)}
      </select>
      {filtered && <button className="meeting-text-button" onClick={() => { setActorId(''); setAction(''); setPages([]) }}>清除筛选</button>}
    </div>
    {filters.error && <ReadState error={filters.error} retry={filters.refresh} />}
    {rows ? <>{rows.length ? <div className="meeting-table-scroll"><table className="meeting-table">
      <thead><tr><th>时间</th><th>操作</th><th>操作账号</th><th>来源</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}><td>{dateTime(r.occurredAt)}</td><td>{actionLabels[r.action] ?? r.action}</td>
        <td title={r.actorId}>{r.actorName ?? r.actorId}</td><td>{sourceLabels[r.source] ?? r.source}</td></tr>)}</tbody>
    </table></div> : <Empty>{filtered ? '没有符合筛选条件的操作记录' : '暂无操作记录'}</Empty>}
      <div className="meeting-pagination">{pages.length > 0 && <button onClick={() => setPages(p => p.slice(0, -1))}>上一页</button>}
        {entries.data && entries.data.length > auditPageSize && <button onClick={() => setPages([...pages, rows[auditPageSize - 1].id])}>下一页</button>}</div>
    </> : <ReadState error={entries.error} retry={entries.refresh} />}</>
}

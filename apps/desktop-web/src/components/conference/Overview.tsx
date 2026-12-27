import { useState } from 'react'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { dateTime, useConferenceQuery, type ConferenceApi } from './data.ts'
import { Empty, ReadState, Refresh } from './QueryState.tsx'
import { InstructionReader, InstructionTable } from './Instructions.tsx'
import { MessageList, MessageReader } from './Messages.tsx'
import type { useRoundState } from './roundData.ts'
import { RoundCountdown } from './RoundCountdown.tsx'
import { OverviewClock } from './Timeline.tsx'
import { useInbox } from './inboxState.ts'
import { TimeRangeFilter } from './TimeRangeFilter.tsx'
import { applyTimeRange, emptyTimeRange, hasTimeRange, type TimeRange } from './timeRange.ts'

export function Overview({ api, userId, name, role, live, review, canPublish, canAdvance, canManageTimeline, go }: {
  api: ConferenceApi; userId: string; name: string; role: string; live: ReturnType<typeof useRoundState>; review: boolean; canPublish: boolean
  canAdvance: boolean; canManageTimeline: boolean
  go: (next: 'rounds' | 'timeline' | 'mine' | 'review' | 'messages') => void
}) {
  const [instruction, setInstruction] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const recent = useConferenceQuery('overview-instructions-' + (review ? 'all' : userId), signal =>
    api.instructions(new URLSearchParams({ limit: '4', ...(review ? {} : { submitterId: userId }) }), signal))
  const { messagesChange } = useInbox()
  const messages = useConferenceQuery('overview-messages', signal => api.messages(signal, new URLSearchParams({ limit: '3' })), undefined, messagesChange)
  const currentRound = <><span>当前回合</span>{live.data?.current?.name ?? (live.data?.status === 'completed' ? '计划已结束' : '等待开始')}</>
  return <>
    <div className="meeting-title"><div><h1>{name}</h1><p className="meeting-muted">我的身份 · {role}</p></div>
      <Refresh onClick={() => { live.refresh(); recent.refresh(); messages.refresh() }} /></div>
    <div className="meeting-overview-columns">
      <section aria-label="会议模拟时间">
        <div className="meeting-section-title"><h2>会议模拟时间</h2>{canManageTimeline && <button onClick={() => go('timeline')}>时间轴<ArrowRight /></button>}</div>
        <OverviewClock api={api} />
        {!live.data ? <ReadState error={live.error} retry={live.refresh} /> : canAdvance
          ? <button className="meeting-overview-round" onClick={() => go('rounds')}>{currentRound}<ChevronRight size={15} /></button>
          : <div className="meeting-overview-round">{currentRound}</div>}
        {live.data?.step && <div className="round-overview-task"><RoundCountdown state={live.data} />
          {live.data.step.task && <p className="meeting-prose">{live.data.step.task}</p>}</div>}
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

const actionLabels: Record<string, string> = {
  'timeline.setTime': '设定模拟时间', 'timeline.setRate': '调整时间流速', 'timeline.pause': '暂停时间轴', 'timeline.resume': '恢复时间轴',
  'instruction-template.published': '发布指令模板', 'instruction-template.archived': '归档指令模板',
  'instruction-template.default': '设置默认指令模板', 'message-tag.created': '新建消息标签',
  'message-tag.renamed': '修改消息标签', 'message-tag.archived': '归档消息标签',
  'message-template.created': '新建消息模板', 'message-template.updated': '编辑消息模板', 'message-template.archived': '归档消息模板',
  'conference.created': '创建会议', 'conference.owner-transferred': '移交会议所有权',
  'round.plan-published': '发布回合计划', 'round.start': '启动回合计划', 'round.advance': '推进回合', 'round.finish': '结束回合计划',
  'round.pause': '暂停回合倒计时', 'round.resume': '恢复回合倒计时', 'round.extend': '回合加时', 'round.auto-advanced': '自动推进回合',
  'round.exitLoop': '跳出回合循环', 'round.started': '开始会期', 'instruction.submitted': '提交指令', 'instruction.resubmitted': '重新提交指令',
  'instruction.submission-paused': '暂停指令提交', 'instruction.submission-resumed': '恢复指令提交',
  'instruction.reviewed': '批改指令', 'message.published': '发布消息', 'message.revoked': '撤回消息',
  'registration.removed': '删除报名材料', 'registration.analyzed': '分析报名数据',
  'registration.enabled': '启用报名', 'registration.disabled': '停用报名', 'registration.saved': '保存报名草稿',
  'registration.published': '发布报名表', 'registration.reviewed': '审核报名', 'registration.exported': '导出报名名单',
  'registration.invited': '邀请报名人', 'registration.admitted': '为报名人开户',
  'member.registered': '批量注册代表', 'member.seat-changed': '更新席位', 'member.administrator-changed': '变更管理员身份',
  'member.joined': '加入会议', 'member.assigned': '分配成员', 'member.moved-in': '调入成员', 'member.moved-out': '调出成员',
  'member.group-added': '加入用户组', 'member.group-removed': '移出用户组', 'group.created': '创建用户组',
  'group.updated': '更新用户组', 'group.deleted': '删除用户组', 'invitation.created': '创建邀请', 'invitation.revoked': '撤销邀请',
}
const sourceLabels: Record<string, string> = { system: '系统', ui: '桌面端', agent: 'Agent', api: 'API', admin: '系统管理' }
const auditPageSize = 30

export function Audit({ api }: { api: ConferenceApi }) {
  const [actorId, setActorId] = useState('')
  const [action, setAction] = useState('')
  const [timeRange, setTimeRange] = useState<TimeRange>(emptyTimeRange)
  const [pages, setPages] = useState<number[]>([])
  const filters = useConferenceQuery('audit-filters', api.auditFilters)
  const params = new URLSearchParams({ limit: String(auditPageSize + 1) })
  if (actorId) params.set('actorId', actorId)
  if (action) params.set('action', action)
  applyTimeRange(params, timeRange)
  if (pages.length) params.set('beforeId', String(pages.at(-1)))
  const entries = useConferenceQuery(params.toString(), signal => api.audit(params, signal))
  const rows = entries.data?.slice(0, auditPageSize)
  const filtered = Boolean(actorId || action || hasTimeRange(timeRange))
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
      <TimeRangeFilter value={timeRange} onChange={next => { setTimeRange(next); setPages([]) }} label="按操作时间筛选" />
      {filtered && <button type="button" className="meeting-text-button" onClick={() => {
        setActorId(''); setAction(''); setTimeRange(emptyTimeRange); setPages([])
      }}>清除筛选</button>}
    </div>
    {filters.error && <ReadState error={filters.error} retry={filters.refresh} />}
    {rows ? <>{rows.length ? <div className="meeting-table-scroll"><table className="meeting-table">
      <thead><tr><th>时间</th><th>操作</th><th>操作账号</th><th>来源</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}><td>{dateTime(r.occurredAt)}</td><td>{actionLabels[r.action] ?? r.action}</td>
        <td title={r.actorId ?? undefined}>{r.actorName ?? r.actorId ?? '系统'}</td><td>{sourceLabels[r.source] ?? r.source}</td></tr>)}</tbody>
    </table></div> : <Empty>{filtered ? '没有符合筛选条件的操作记录' : '暂无操作记录'}</Empty>}
      <div className="meeting-pagination">{pages.length > 0 && <button onClick={() => setPages(p => p.slice(0, -1))}>上一页</button>}
        {entries.data && entries.data.length > auditPageSize && <button onClick={() => setPages([...pages, rows[auditPageSize - 1].id])}>下一页</button>}</div>
    </> : <ReadState error={entries.error} retry={entries.refresh} />}</>
}

import { useState } from 'react'
import { ChevronRight, Mail, Search, Send } from 'lucide-react'
import type { MessageRow, MessageUser, Round } from '../../api/conference.ts'
import { dateTime, formValues, useConferenceQuery, useWrite, type ConferenceApi } from './data.ts'
import { Empty, ReadState, Refresh, RoundField } from './QueryState.tsx'
import { MeetingDialog } from './MeetingDialog.tsx'

const audienceLabels = { conference: '公开消息', recipients: '非对称消息' }
const audienceOptions = Object.entries(audienceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)

function messageMetadata(message: MessageRow) {
  return [audienceLabels[message.isBroadcast ? 'conference' : 'recipients'], message.senderName, dateTime(message.createdAt)].filter(Boolean).join(' · ')
}

export function MessageList({ items, select }: { items: MessageRow[]; select: (id: string) => void }) {
  return <ul className="meeting-messages">{items.map(m => <li key={m.id}><button onClick={() => select(m.id)}>
    <Mail size={17} /><span><strong>{m.title}</strong><small>{messageMetadata(m)}</small></span><ChevronRight size={15} />
  </button></li>)}</ul>
}

export function Messages({ api, userId, rounds, canPublish }: { api: ConferenceApi; userId: string; rounds: Round[]; canPublish: boolean }) {
  const [query, setQuery] = useState('')
  const [audience, setAudience] = useState('')
  const [sender, setSender] = useState<MessageUser | null>(null)
  const senders = useConferenceQuery('message-senders', api.messageSenders)
  const filters = new URLSearchParams()
  if (query.trim()) filters.set('query', query.trim())
  if (audience) filters.set('audience', audience)
  if (sender) filters.set('senderId', sender.userId)
  const list = useConferenceQuery(filters.toString(), signal => api.messages(signal, filters))
  const [selected, setSelected] = useState<string | null>(null)
  const [compose, setCompose] = useState(false)
  const refresh = () => { list.refresh(); senders.refresh() }
  const options = senders.data ?? []
  return <><div className="meeting-title"><h1>会议消息</h1><div><Refresh onClick={refresh} />
    {canPublish && <button className="meeting-primary" onClick={() => setCompose(true)}><Send />发布消息</button>}</div></div>
    <div className="meeting-tools meeting-message-filters" role="group" aria-label="筛选消息">
      <label className="meeting-search"><Search size={15} aria-hidden="true" />
        <input type="search" aria-label="搜索消息标题或正文" placeholder="搜索标题或正文" maxLength={250}
          value={query} onChange={e => setQuery(e.target.value)} /></label>
      <select aria-label="消息类型" value={audience} onChange={e => setAudience(e.target.value)}>
        <option value="">全部类型</option>{audienceOptions}</select>
      <select aria-label="发布者" value={sender?.userId ?? ''} onChange={e => setSender(options.find(s => s.userId === e.target.value) ?? null)}>
        <option value="">全部发布者</option>
        {sender && !options.some(s => s.userId === sender.userId) && <option value={sender.userId}>{sender.name}</option>}
        {options.map(s => <option key={s.userId} value={s.userId}>{s.name}</option>)}</select>
      {filters.size > 0 && <button className="meeting-text-button" onClick={() => { setQuery(''); setAudience(''); setSender(null) }}>清除筛选</button>}
    </div>
    {senders.error && <ReadState error={senders.error} retry={senders.refresh} />}
    {list.data ? (list.data.length ? <MessageList items={list.data} select={setSelected} />
      : <Empty>{filters.size ? '没有符合筛选条件的消息' : '暂无可读消息'}</Empty>) : <ReadState error={list.error} retry={list.refresh} />}
    {compose && <Compose api={api} rounds={rounds} onClose={() => setCompose(false)} onSaved={() => { setCompose(false); refresh() }} />}
    {selected && <MessageReader id={selected} api={api} canPublish={canPublish} userId={userId} onClose={() => setSelected(null)}
      onRevoked={() => { setSelected(null); refresh() }} />}
  </>
}

function Compose({ api, rounds, onClose, onSaved }: { api: ConferenceApi; rounds: Round[]; onClose: () => void; onSaved: () => void }) {
  const [audience, setAudience] = useState('conference')
  const [selected, setSelected] = useState<string[]>([])
  const members = useConferenceQuery('recipients', api.recipients)
  const write = useWrite()
  return <MeetingDialog title="发布消息" onClose={onClose} busy={write.busy}><form className="meeting-form" onSubmit={event => {
    const value = formValues(event)
    void write.run(async () => {
      await api.publish({ title: value('title'), content: value('content'), audience, roundId: value('roundId') || null,
        recipients: audience === 'conference' ? [] : selected.map(userId => ({ userId })) })
      onSaved()
    })
  }}>
    <label>标题<input name="title" maxLength={250} required /></label>
    <label>正文<textarea name="content" rows={5} maxLength={100000} required /></label>
    <label>投递范围<select value={audience} onChange={e => setAudience(e.target.value)}>{audienceOptions}</select></label>
    {audience === 'recipients' && <fieldset><legend>收件席位</legend>{members.data ? members.data.map(m =>
      <label className="meeting-check" key={m.userId}><input type="checkbox" checked={selected.includes(m.userId)} onChange={e =>
        setSelected(e.target.checked ? [...selected, m.userId] : selected.filter(id => id !== m.userId))} />{m.name}</label>) :
      <ReadState error={members.error} retry={members.refresh} />}</fieldset>}
    <RoundField rounds={rounds} />{write.error && <p role="alert">{write.error}</p>}
    <button className="meeting-primary" disabled={write.busy || (audience === 'recipients' && !selected.length)}>发布消息</button>
  </form></MeetingDialog>
}
export function MessageReader({ api, id, userId, canPublish, onClose, onRevoked }: {
  api: ConferenceApi; id: string; userId: string; canPublish: boolean; onClose: () => void; onRevoked: () => void
}) {
  const detail = useConferenceQuery(id, signal => api.message(id, signal))
  const write = useWrite()
  const [confirm, setConfirm] = useState(false)
  const item = detail.data
  return <MeetingDialog title={item?.title ?? '消息详情'} onClose={onClose} busy={write.busy}>
    {item ? <><p className="meeting-muted">{messageMetadata(item)}</p>
      <p className="meeting-prose">{item.content}</p>
      {canPublish && item.senderId === userId && <button className="meeting-secondary" disabled={write.busy} onClick={() => {
        if (!confirm) setConfirm(true)
        else void write.run(async () => { await api.revoke(id); onRevoked() })
      }}>{confirm ? '确认撤回消息' : '撤回消息'}</button>}
      {write.error && <p role="alert">{write.error}</p>}</> : <ReadState error={detail.error} retry={detail.refresh} />}
  </MeetingDialog>
}

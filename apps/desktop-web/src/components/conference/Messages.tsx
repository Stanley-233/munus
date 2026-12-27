import { useEffect, useState } from 'react'
import { ChevronRight, Mail, MailOpen, Search, Send } from 'lucide-react'
import type { ConferenceUserOption, MessageRow, Round } from '../../api/conference.ts'
import { previewMessage } from '../../api/messageTemplate.ts'
import { simulationStamp } from '../../api/timeline.ts'
import { dateTime, formValues, useAttachments, useConferenceQuery, useWrite, type ConferenceApi } from './data.ts'
import { AttachmentList, AttachmentPicker } from './Attachments.tsx'
import { Empty, ReadState, Refresh, RoundField } from './QueryState.tsx'
import { MeetingDialog } from './MeetingDialog.tsx'
import { useInbox } from './inboxState.ts'
import { formatApiError } from '../../api/munusClient.ts'
import { TimeRangeFilter } from './TimeRangeFilter.tsx'
import { applyTimeRange, emptyTimeRange, type TimeRange } from './timeRange.ts'

const audienceLabels = { conference: '公开消息', recipients: '非对称消息' }
const audienceOptions = Object.entries(audienceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)

function messageMetadata(message: MessageRow) {
  return [audienceLabels[message.isBroadcast ? 'conference' : 'recipients'], message.senderName, dateTime(message.createdAt),
    simulationStamp(message.simulationAtMs)].filter(Boolean).join(' · ')
}

function MessageTags({ tags, filter }: { tags: MessageRow['tags']; filter?: (id: string) => void }) {
  if (!tags?.length) return null
  return <div className="message-tags">{tags.map(t => filter
    ? <button type="button" key={t.id} aria-label={'筛选标签 '+t.name} onClick={() => filter(t.id)}>{t.name}</button>
    : <span key={t.id}>{t.name}</span>)}</div>
}

export function MessageList({ items, select, filterTag }: { items: MessageRow[]; select: (id: string) => void; filterTag?: (id: string) => void }) {
  return <ul className="meeting-messages">{items.map(m => <li key={m.id}><button onClick={() => select(m.id)}>
    {m.unread ? <Mail className="meeting-unread-icon" size={17} aria-label="未读" role="img" /> : <MailOpen size={17} />}
    <span><strong>{m.title}</strong><small>{messageMetadata(m)}</small></span><ChevronRight size={15} />
  </button><MessageTags tags={m.tags} filter={filterTag} /></li>)}</ul>
}

export function Messages({ api, userId, rounds, canPublish }: { api: ConferenceApi; userId: string; rounds: Round[]; canPublish: boolean }) {
  const [query, setQuery] = useState('')
  const [audience, setAudience] = useState('')
  const [tag, setTag] = useState('')
  const [timeRange, setTimeRange] = useState<TimeRange>(emptyTimeRange)
  const tags = useConferenceQuery('all-message-tags', signal => api.tags(signal, true))
  const [sender, setSender] = useState<ConferenceUserOption | null>(null)
  const { messagesChange } = useInbox()
  const senders = useConferenceQuery('message-senders', api.messageSenders, undefined, messagesChange)
  const filters = new URLSearchParams()
  if (query.trim()) filters.set('query', query.trim())
  if (audience) filters.set('audience', audience)
  if (tag) filters.set('tagId', tag)
  if (sender) filters.set('senderId', sender.userId)
  applyTimeRange(filters, timeRange)
  const list = useConferenceQuery(filters.toString(), signal => api.messages(signal, filters), undefined, messagesChange)
  const [selected, setSelected] = useState<string | null>(null)
  const [compose, setCompose] = useState(false)
  const refresh = () => { list.refresh(); senders.refresh(); tags.refresh() }
  const options = senders.data ?? []
  return <><div className="meeting-title"><h1>会议消息</h1><div><Refresh onClick={refresh} />
    {canPublish && <button className="meeting-primary" onClick={() => setCompose(true)}><Send />发布消息</button>}</div></div>
    <div className="meeting-tools meeting-message-filters" role="group" aria-label="筛选消息">
      <label className="meeting-search"><Search size={15} aria-hidden="true" />
        <input type="search" aria-label="搜索消息标题或正文" placeholder="搜索标题或正文" maxLength={250}
          value={query} onChange={e => setQuery(e.target.value)} /></label>
      <select aria-label="消息类型" value={audience} onChange={e => setAudience(e.target.value)}>
        <option value="">全部类型</option>{audienceOptions}</select>
      <select aria-label="消息标签" value={tag} onChange={e => setTag(e.target.value)}><option value="">全部标签</option>
        {tags.data?.map(t => <option key={t.id} value={t.id}>{t.name}{t.archived && '（已归档）'}</option>)}</select>
      <select aria-label="发布者" value={sender?.userId ?? ''} onChange={e => setSender(options.find(s => s.userId === e.target.value) ?? null)}>
        <option value="">全部发布者</option>
        {sender && !options.some(s => s.userId === sender.userId) && <option value={sender.userId}>{sender.name}</option>}
        {options.map(s => <option key={s.userId} value={s.userId}>{s.name}</option>)}</select>
      <TimeRangeFilter value={timeRange} onChange={setTimeRange} label="按发布时间筛选" />
      {filters.size > 0 && <button type="button" className="meeting-text-button" onClick={() => {
        setQuery(''); setAudience(''); setTag(''); setSender(null); setTimeRange(emptyTimeRange)
      }}>清除筛选</button>}
    </div>
    {tags.error && <ReadState error={tags.error} retry={tags.refresh} />}
    {senders.error && <ReadState error={senders.error} retry={senders.refresh} />}
    {list.data ? (list.data.length ? <MessageList items={list.data} select={setSelected} filterTag={setTag} />
      : <Empty>{filters.size ? '没有符合筛选条件的消息' : '暂无可读消息'}</Empty>) : <ReadState error={list.error} retry={list.refresh} />}
    {compose && <Compose api={api} rounds={rounds} onClose={() => setCompose(false)} onSaved={() => { setCompose(false); refresh() }} />}
    {selected && <MessageReader id={selected} api={api} canPublish={canPublish} userId={userId} onClose={() => setSelected(null)}
      onRevoked={() => { setSelected(null); refresh() }} />}
  </>
}

function Compose({ api, rounds, onClose, onSaved }: { api: ConferenceApi; rounds: Round[]; onClose: () => void; onSaved: () => void }) {
  const [audience, setAudience] = useState('conference')
  const [selected, setSelected] = useState<string[]>([])
  const tags = useConferenceQuery('message-tags', api.tags)
  const [tagIds, setTagIds] = useState<string[]>([])
  const [files, setFiles] = useState<File[]>([])
  const members = useConferenceQuery('recipients', api.recipients)
  const templates = useConferenceQuery('message-templates', api.messageTemplates)
  const [templateId, setTemplateId] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [manual, setManual] = useState({ title: '', content: '' })
  const template = templates.data?.find(t => t.id === templateId)
  const preview = template && previewMessage(template, values)
  const overLimit = preview && (preview.title === null || preview.content === null)
  const write = useWrite()
  return <MeetingDialog title="发布消息" onClose={onClose} busy={write.busy}><form className="meeting-form" onSubmit={event => {
    const value = formValues(event)
    void write.run(async () => {
      const text = template ? { templateId: template.id, templateVersion: template.version, fieldValues: values }
        : { title: manual.title.trim(), content: manual.content.trim() }
      await api.publish({ ...text, audience, tagIds, roundId: value('roundId') || null,
        recipients: audience === 'conference' ? [] : selected.map(userId => ({ userId })) }, files)
      onSaved()
    })
  }}>
    {templates.data?.length ? <label>消息模板<select value={templateId} onChange={e => {
      setTemplateId(e.target.value); setValues({})
    }}><option value="">手动编写</option>
      {templates.data.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select></label> : templates.error && <ReadState error={templates.error} retry={templates.refresh} />}
    {preview ? <>
      {preview.fields.map(key => <label key={key}>{key}
        <textarea rows={2} required maxLength={100000} value={Object.hasOwn(values, key) ? values[key] : ''}
          onChange={e => setValues({ ...values, [key]: e.target.value })} /></label>)}
      <div className="template-preview">
        <div className="template-field-bar"><small>消息预览</small>
          <button type="button" className="meeting-text-button" disabled={!preview.complete || overLimit} onClick={() => {
            if (preview.title === null || preview.content === null) return
            setManual({ title: preview.title, content: preview.content }); setTemplateId('')
          }}>转为手动编辑</button></div>
        <strong>{preview.title ?? '标题超过 250 个字符'}</strong>
        <p className="meeting-prose">{preview.content ?? '正文超过 100000 个字符'}</p>
      </div>
    </> : <>
      <label>标题<input name="title" maxLength={250} required value={manual.title} onChange={e => setManual({ ...manual, title: e.target.value })} /></label>
      <label>正文<textarea name="content" rows={5} maxLength={100000} required value={manual.content} onChange={e => setManual({ ...manual, content: e.target.value })} /></label>
    </>}
    <AttachmentPicker files={files} onChange={setFiles} busy={write.busy} />
    {tags.data?.length ? <fieldset><legend>消息标签</legend>{tags.data.map(t => <label key={t.id} className="meeting-check">
      <input type="checkbox" checked={tagIds.includes(t.id)} onChange={e => setTagIds(e.target.checked ? [...tagIds, t.id] : tagIds.filter(id => id !== t.id))} />{t.name}</label>)}</fieldset>
      : tags.error && <ReadState error={tags.error} retry={tags.refresh} />}
    <label>投递范围<select value={audience} onChange={e => setAudience(e.target.value)}>{audienceOptions}</select></label>
    {audience === 'recipients' && <fieldset><legend>收件席位</legend>{members.data ? members.data.map(m =>
      <label className="meeting-check" key={m.userId}><input type="checkbox" checked={selected.includes(m.userId)} onChange={e =>
        setSelected(e.target.checked ? [...selected, m.userId] : selected.filter(id => id !== m.userId))} />{m.name}</label>) :
      <ReadState error={members.error} retry={members.refresh} />}</fieldset>}
    <RoundField rounds={rounds} />{write.error && <p role="alert">{write.error}</p>}
    <button className="meeting-primary" disabled={write.busy || overLimit || (preview && !preview.complete) || (audience === 'recipients' && !selected.length)}>发布消息</button>
  </form></MeetingDialog>
}
export function MessageReader({ api, id, userId, canPublish, onClose, onRevoked }: {
  api: ConferenceApi; id: string; userId: string; canPublish: boolean; onClose: () => void; onRevoked: () => void
}) {
  const { messagesChange } = useInbox()
  const detail = useConferenceQuery(id, signal => api.message(id, signal), undefined, messagesChange)
  const files = useAttachments(api, 'messages', id)
  const write = useWrite()
  const [confirm, setConfirm] = useState(false)
  const item = detail.data
  const [readError, setReadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!item?.unread || item.id !== id) return
    let active = true
    void api.markRead(id).then(() => { if (active) setReadError('') }).catch(err => {
      if (active) setReadError(formatApiError(err, '未能同步已读状态。'))
    })
    return () => { active = false }
  }, [api, id, item?.id, item?.unread, attempt])
  return <MeetingDialog title={item?.title ?? '消息详情'} onClose={onClose} busy={write.busy}>
    {item ? <><p className="meeting-muted">{messageMetadata(item)}</p>
      <MessageTags tags={item.tags} /><p className="meeting-prose">{item.content}</p>
      {files.error && <ReadState error={files.error} retry={files.refresh} />}
      <AttachmentList api={api} kind="messages" id={id} files={files.data} />
      {item.unread && readError && <p role="alert">{readError} <button onClick={() => setAttempt(n => n + 1)}>重试</button></p>}
      {canPublish && item.senderId === userId && <button className="meeting-secondary" disabled={write.busy} onClick={() => {
        if (!confirm) setConfirm(true)
        else void write.run(async () => { await api.revoke(id); onRevoked() })
      }}>{confirm ? '确认撤回消息' : '撤回消息'}</button>}
      {write.error && <p role="alert">{write.error}</p>}</> : <ReadState error={detail.error} retry={detail.refresh} />}
  </MeetingDialog>
}

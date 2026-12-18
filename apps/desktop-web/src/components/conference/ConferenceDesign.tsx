import { useState } from 'react'
import { Archive, Pencil, Plus, Star } from 'lucide-react'
import type { MessageTag, MessageTemplate } from '../../api/conference.ts'
import { previewMessage } from '../../api/messageTemplate.ts'
import { useConferenceQuery, useWrite, type ConferenceApi } from './data.ts'
import { Empty, ReadState, Refresh } from './QueryState.tsx'
import { MeetingDialog } from './MeetingDialog.tsx'
import { TemplateEditor } from './TemplateEditor.tsx'

export function InstructionTemplates({ api }: { api: ConferenceApi }) {
  const list = useConferenceQuery('templates', api.templates)
  const [edit, setEdit] = useState<string | null>(null)
  const detail = useConferenceQuery(edit ?? '', signal => edit && edit !== 'new' ? api.template(edit, null, signal) : Promise.resolve(null))
  const write = useWrite()
  const done = () => { setEdit(null); list.refresh() }
  return <><div className="meeting-title"><h1>指令模板</h1><div><Refresh onClick={list.refresh} />
    <button className="meeting-primary" onClick={() => setEdit('new')}><Plus />新建模板</button></div></div>
    {list.data ? list.data.length ? <ul className="design-list">{list.data.map(t => <li key={t.id}>
      <div><strong>{t.name}</strong><small>第 {t.version} 版{t.isDefault && ' · 默认模板'}</small></div><div className="design-actions">
        {!t.isDefault && <button aria-label={'设为默认模板 '+t.name} title="设为默认" disabled={write.busy} onClick={() => void write.run(async () => { await api.defaultTemplate(t.id); list.refresh() })}><Star /></button>}
        <button title="编辑模板" aria-label={'编辑 '+t.name} onClick={() => setEdit(t.id)}><Pencil /></button>
        <button title="归档模板" aria-label={'归档 '+t.name} disabled={write.busy} onClick={() => void write.run(async () => { await api.archiveTemplate(t.id); list.refresh() })}><Archive /></button>
      </div></li>)}</ul> : <Empty>本会还没有指令模板</Empty> : <ReadState error={list.error} retry={list.refresh} />}
    {write.error && <p role="alert">{write.error}</p>}
    {edit && (edit === 'new' || detail.data ? <TemplateEditor api={api} prior={detail.data ?? undefined} onClose={() => setEdit(null)} onPublished={done} />
      : <ReadState error={detail.error} retry={detail.refresh} />)}
  </>
}

export function MessageTemplates({ api }: { api: ConferenceApi }) {
  const list = useConferenceQuery('message-templates', api.messageTemplates)
  const [edit, setEdit] = useState<MessageTemplate | 'new' | null>(null)
  const write = useWrite()
  return <><div className="meeting-title"><h1>消息模板</h1><div><Refresh onClick={list.refresh} />
    <button className="meeting-primary" onClick={() => setEdit('new')}><Plus />新建模板</button></div></div>
    <p className="meeting-muted">把常用的战报或简报存为模板，发布消息时只需填写变化的内容。</p>
    {list.data ? list.data.length ? <ul className="design-list">{list.data.map(t => <li key={t.id}>
      <div><strong>{t.name}</strong><small className="meeting-prose">{t.title}</small></div>
      <div className="design-actions">
        <button title="编辑模板" aria-label={'编辑 '+t.name} onClick={() => setEdit(t)}><Pencil /></button>
        <button title="归档模板" aria-label={'归档 '+t.name} disabled={write.busy}
          onClick={() => void write.run(async () => { await api.archiveMessageTemplate(t.id); list.refresh() })}><Archive /></button>
      </div></li>)}</ul> : <Empty>本会还没有消息模板</Empty> : <ReadState error={list.error} retry={list.refresh} />}
    {edit && <MessageTemplateEditor api={api} prior={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)}
      onSaved={() => { setEdit(null); list.refresh() }} />}
    {write.error && <p role="alert">{write.error}</p>}
  </>
}

function MessageTemplateEditor({ api, prior, onClose, onSaved }: {
  api: ConferenceApi; prior?: MessageTemplate; onClose: () => void; onSaved: () => void
}) {
  const [name, setName] = useState(prior?.name ?? '')
  const [title, setTitle] = useState(prior?.title ?? '')
  const [content, setContent] = useState(prior?.content ?? '')
  const { fields } = previewMessage({ title, content })
  const write = useWrite()
  return <MeetingDialog title={prior ? '编辑消息模板' : '新建消息模板'} onClose={onClose} busy={write.busy}>
    <form className="meeting-form" onSubmit={e => {
      e.preventDefault()
      void write.run(async () => { await api.saveMessageTemplate({ name, title, content }, prior); onSaved() })
    }}>
      <label>模板名称<input autoFocus required maxLength={60} placeholder="战报" value={name} onChange={e => setName(e.target.value)} /></label>
      <small className="template-field-help">{'用 {地点} 或 {1} 标记要替换的文字。重复出现的字段只填一次。用 {{ 和 }} 显示花括号。'}</small>
      <label>标题<input required maxLength={250} placeholder="战报 · {地点}" value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label>正文<textarea required rows={5} maxLength={100000} placeholder="{胜方} 在{地点}获胜。{战况}" value={content} onChange={e => setContent(e.target.value)} /></label>
      <small className="template-field-help">{fields.length ? '发送时填写　' + fields.join('、') : '没有占位符，发送时将直接使用以上文字。'}</small>
      {write.error && <p role="alert">{write.error}</p>}
      <button className="meeting-primary" disabled={write.busy}>保存模板</button>
    </form>
  </MeetingDialog>
}

export function MessageTags({ api }: { api: ConferenceApi }) {
  const list = useConferenceQuery('tags', api.tags)
  const [edit, setEdit] = useState<MessageTag | 'new' | null>(null)
  const write = useWrite()
  return <><div className="meeting-title"><h1>消息标签</h1><div><Refresh onClick={list.refresh} />
    <button className="meeting-primary" onClick={() => setEdit('new')}><Plus />新建标签</button></div></div>
    {list.data ? list.data.length ? <ul className="design-list">{list.data.map(t => <li key={t.id}><strong>{t.name}</strong><div className="design-actions">
      <button title="编辑标签" aria-label={'编辑 '+t.name} onClick={() => setEdit(t)}><Pencil /></button>
      <button title="归档标签" aria-label={'归档 '+t.name} disabled={write.busy} onClick={() => void write.run(async () => { await api.archiveTag(t.id); list.refresh() })}><Archive /></button>
    </div></li>)}</ul> : <Empty>本会还没有消息标签</Empty> : <ReadState error={list.error} retry={list.refresh} />}
    {edit && <MeetingDialog title={edit === 'new' ? '新建消息标签' : '编辑消息标签'} onClose={() => setEdit(null)} busy={write.busy}>
      <form className="meeting-form" onSubmit={e => {
        e.preventDefault(); const name = String(new FormData(e.currentTarget).get('name') ?? '')
        void write.run(async () => { await api.saveTag(name, edit === 'new' ? undefined : edit.id); setEdit(null); list.refresh() })
      }}><label>标签名称<input name="name" autoFocus required maxLength={60} defaultValue={edit === 'new' ? '' : edit.name} /></label>
        {write.error && <p role="alert">{write.error}</p>}<button className="meeting-primary" disabled={write.busy}>保存</button></form></MeetingDialog>}
    {!edit && write.error && <p role="alert">{write.error}</p>}
  </>
}

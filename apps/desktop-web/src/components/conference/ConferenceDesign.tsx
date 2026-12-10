import { useState } from 'react'
import { Archive, Pencil, Plus, Star } from 'lucide-react'
import type { MessageTag } from '../../api/conference.ts'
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

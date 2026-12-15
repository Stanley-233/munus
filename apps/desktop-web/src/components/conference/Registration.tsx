import { useState } from 'react'
import { ArrowDown, ArrowUp, Copy, Plus, Trash2, Upload } from 'lucide-react'
import type { MunusClient } from '../../api/munusClient.ts'
import type { WorkspaceAccessResponse, WorkspaceResponse } from '../../api/types.ts'
import { publicLink, type FormDefinition, type RegistrationField, type RegistrationApi, type RegistrationState } from '../../api/registration.ts'
import { dateTime, useConferenceQuery, useWrite } from './data.ts'
import { MeetingDialog } from './MeetingDialog.tsx'
import { ReadState, Refresh } from './QueryState.tsx'
import { Applications } from './Applications.tsx'

export interface RegistrationProps {
  client: MunusClient
  workspace: WorkspaceResponse
  access: WorkspaceAccessResponse
}

export function Registration(props: RegistrationProps) {
  const { client, workspace, access } = props
  const api = client.registration(workspace.id)
  const state = useConferenceQuery(workspace.id, api.state)
  const [editing, setEditing] = useState(false)
  const [disable, setDisable] = useState(false)
  const [copied, setCopied] = useState(false)
  const [manualLink, setManualLink] = useState('')
  const write = useWrite()
  const data = state.data
  const manage = access.permissionKeys.includes('registration.forms.manage')
  const review = access.permissionKeys.includes('registration.entries.review')
  const change = (enabled: boolean) => write.run(async () => {
    await api.enable(enabled)
    setDisable(false)
    state.refresh()
  })
  if (!data) return <ReadState error={state.error} retry={state.refresh} />
  const expired = data.expired
  const title = !data.enabled ? '本会尚未启用报名' : !data.definition ? '尚未创建报名表'
    : !data.published ? '未开放' : expired ? '已截止' : '收表中'
  if (editing) return <Editor api={api} state={data} name={workspace.name} close={saved => {
    setEditing(false)
    if (saved) { setCopied(false); state.refresh() }
  }} />
  return <>
    <div className="meeting-title"><div><h1>报名</h1><p className="meeting-muted">{title}
      {data.definition && ' · ' + data.definition.title}{data.published && data.closesAt ? ' · 截止 ' + dateTime(data.closesAt) : ''}</p></div>
      <div><Refresh onClick={state.refresh} />
        {access.isOwner && <button className="meeting-secondary" disabled={write.busy}
          onClick={() => data.enabled ? setDisable(true) : void change(true)}>{data.enabled ? '停用报名' : '启用报名'}</button>}
      </div>
    </div>
    {!data.enabled ? <p>会议所有者启用后，学团可设计表单、收取附件并审核报名。发布前不会接收报名。</p> :
      <div className="meeting-tools">
        {manage && <button className="meeting-primary" onClick={() => setEditing(true)}>{data.definition ? '编辑报名表' : '创建报名表'}</button>}
        {data.published && !expired && <button className="meeting-secondary" onClick={() => void write.run(async () => {
          const link = await publicLink(data.publicId)
          try {
            await navigator.clipboard.writeText(link)
            setCopied(true)
          } catch { setManualLink(link) }
        })}><Copy size={15} />{copied ? '已复制报名链接' : '复制报名链接'}</button>}
      </div>}
    {write.error && <p className="meeting-error" role="alert">{write.error}</p>}
    {data.enabled && review && <Applications {...props} api={api} />}
    {manualLink && <MeetingDialog title="报名链接" onClose={() => setManualLink('')}>
      <div className="meeting-form">无法自动复制，请手动复制下方链接。
        <input readOnly aria-label="报名链接" value={manualLink} onFocus={e => e.target.select()} />
      </div>
    </MeetingDialog>}
    {disable && <MeetingDialog title="停用本会报名？" busy={write.busy} onClose={() => setDisable(false)}>
      <p>公开链接将立即停止收表。报名材料保留，再次启用后需要重新发布。</p>
      <button className="meeting-primary" disabled={write.busy} onClick={() => void change(false)}>确认停用</button>
    </MeetingDialog>}
  </>
}

const kinds = { text: '短文本', textarea: '长文本', select: '单选', multiselect: '多选', file: '文件上传' }

function FilePicker({ label, onFile }: { label: string; onFile?: (file?: File) => void }) {
  const [file, setFile] = useState<File>()
  const choose = (next?: File) => {
    setFile(next)
    onFile?.(next)
  }
  return <div className="signup-picker">
    <label>
      <Upload size={18} aria-hidden />
      <span aria-live="polite">{file ? <>{file.name} <small className="meeting-muted">
        {file.size < 1048576 ? Math.ceil(file.size / 1024) + ' KB' : (file.size / 1048576).toFixed(1) + ' MB'}
      </small></> : '选择文件'}</span>
      {file && <span>更换</span>}
      <input type="file" aria-label={label} accept=".pdf,.docx,.xlsx,.jpg,.jpeg,.png" onChange={e => {
        if (e.target.files?.[0]) choose(e.target.files[0])
        e.target.value = ''
      }} />
    </label>
    {file && <button className="meeting-text-button" type="button" onClick={() => choose()}>移除</button>}
  </div>
}

const newField = (label = ''): RegistrationField => ({ key: 'f' + crypto.randomUUID(), label, kind: 'text', required: true })

function Editor({ api, state, name, close }: {
  api: RegistrationApi; state: RegistrationState; name: string; close: (saved: boolean) => void
}) {
  const [form, setForm] = useState<FormDefinition>(() => state.definition ?? {
    title: name + '报名表', fields: [newField('姓名'), newField('学校'), newField('联系方式')],
  })
  const [deadline, setDeadline] = useState(() => {
    if (!state.closesAt) return ''
    const date = new Date(state.closesAt)
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  })
  const [blank, setBlank] = useState<File>()
  const [remove, setRemove] = useState(false)
  const [preview, setPreview] = useState(false)
  const write = useWrite()
  const update = (i: number, patch: Partial<RegistrationField>) =>
    setForm({ ...form, fields: form.fields.map((f, index) => index === i ? { ...f, ...patch } : f) })
  const move = (i: number, to: number) => {
    const fields = [...form.fields]
    fields.splice(to, 0, fields.splice(i, 1)[0])
    setForm({ ...form, fields })
  }
  const definition = { ...form, fields: form.fields.map(f => ({ ...f, label: f.label.trim(),
    options: f.options?.map(o => o.trim()).filter(Boolean) })) }
  const save = (publish: boolean) => write.run(async () => {
    const body = new FormData()
    body.set('data', JSON.stringify({ version: state.version, definition, publish,
      closesAt: deadline ? new Date(deadline).getTime() : null, removeTemplate: remove }))
    if (blank) body.set('template', blank)
    await api.save(body)
    close(true)
  })
  const errors = write.error && <p role="alert">{write.error}</p>
  return <div className="meeting-form signup-editor">
    <div className="meeting-title"><h1>编辑报名表</h1><button disabled={write.busy} className="meeting-secondary" onClick={() => close(false)}>取消</button></div>
    <label>表单标题<input maxLength={100} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label>
    <label>报名说明<textarea rows={3} maxLength={4000} placeholder="报名要求、录取通知方式、主办方联系方式等"
      value={form.description ?? ''} onChange={e => setForm({ ...form, description: e.target.value })} /></label>
    <label>截止时间（本地时间，留空不限）<input type="datetime-local" value={deadline} onChange={e => setDeadline(e.target.value)} /></label>
    <div>空白报名表（选填，公开下载，最多 5 MB）
      <FilePicker label="空白报名表" onFile={setBlank} />
    </div>
    {state.template && !blank && <label className="meeting-check"><input type="checkbox" checked={remove}
      onChange={e => setRemove(e.target.checked)} />移除现有附件「{state.template}」</label>}
    {form.fields.map((field, i) => <section className="signup-question" key={field.key}>
      <div className="meeting-section-title"><strong>第 {i + 1} 项</strong>
        <div className="delegate-actions">
          <button className="meeting-icon-button" aria-label="上移" disabled={!i} onClick={() => move(i, i - 1)}><ArrowUp /></button>
          <button className="meeting-icon-button" aria-label="下移" disabled={i === form.fields.length - 1} onClick={() => move(i, i + 1)}><ArrowDown /></button>
          <button className="meeting-icon-button" aria-label="删除字段" disabled={form.fields.length === 1}
            onClick={() => setForm({ ...form, fields: form.fields.filter(f => f !== field) })}><Trash2 /></button>
        </div>
      </div>
      <div className="signup-field"><label>字段名称<input maxLength={100} value={field.label} onChange={e => update(i, { label: e.target.value })} /></label>
        <label>类型<select value={field.kind} onChange={e => {
          const kind = e.target.value as RegistrationField['kind']
          update(i, { kind, options: kind === 'select' || kind === 'multiselect' ? field.options ?? [] : undefined })
        }}>{Object.entries(kinds).map(([k, value]) => <option key={k} value={k}>{value}</option>)}</select></label>
        <label className="meeting-check"><input type="checkbox" checked={field.required} onChange={e => update(i, { required: e.target.checked })} />必填</label></div>
      {(field.kind === 'select' || field.kind === 'multiselect') && <label>选项（每行一个）
        <textarea rows={3} value={field.options?.join('\n') ?? ''} onChange={e => update(i, { options: e.target.value.split('\n') })} /></label>}
      <input aria-label="填写说明" placeholder="填写说明（选填）" maxLength={1000}
        value={field.description ?? ''} onChange={e => update(i, { description: e.target.value })} />
    </section>)}
    <div className="meeting-tools">
      <button className="meeting-secondary" disabled={form.fields.length >= 40}
        onClick={() => setForm({ ...form, fields: [...form.fields, newField()] })}><Plus />添加字段</button>
      <button className="meeting-secondary" disabled={write.busy} onClick={() => void save(false)}>{state.published ? '保存并停止收表' : '保存草稿'}</button>
      <button className="meeting-primary" disabled={write.busy} onClick={() => setPreview(true)}>预览并发布</button>
    </div>
    {!preview && errors}
    {preview && <MeetingDialog title="报名表预览" busy={write.busy} onClose={() => setPreview(false)}>
      <div className="meeting-form signup-preview">
        <strong>{definition.title}</strong><div>{definition.description}</div>
        {deadline && <div>截止时间 {dateTime(new Date(deadline).getTime())}</div>}
        {(blank || (!remove && state.template)) && <div>下载空白表格 · {blank?.name ?? state.template}</div>}
        {definition.fields.map(f => <div key={f.key}><strong>{f.label}{f.required && ' *'}</strong>
          <div className="meeting-muted">{f.description}</div>
          {f.kind === 'multiselect' ? f.options?.map(o => <label className="meeting-check" key={o}><input type="checkbox" />{o}</label>) :
            f.kind === 'select' ? <select><option>请选择</option>{f.options?.map(o => <option key={o}>{o}</option>)}</select> :
            f.kind === 'file' ? <FilePicker label={f.label} /> :
            f.kind === 'textarea' ? <textarea /> : <input type={f.kind} />}
        </div>)}
        {errors}
        <button className="meeting-primary" disabled={write.busy} onClick={() => void save(true)}>确认发布</button>
      </div>
    </MeetingDialog>}
  </div>
}

import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, FolderOpen, Plus, Save, Trash2 } from 'lucide-react'
import type { FieldKind, PublishedTemplate, TemplateDefinition, TemplateField } from '../../api/conference.ts'
import { canonicalTitlePattern, titlePreview, useWrite, type ConferenceApi } from './data.ts'
import { MeetingDialog } from './MeetingDialog.tsx'

const kinds: Record<FieldKind, string> = { text: '短文本', textarea: '长文本', select: '单选', multiselect: '多选' }
const defaultPattern = '【{席位}】{会期}'
const systemTokens = ['席位', '席位简称', '会期']
const exampleSeat = { representation: '巴西联邦共和国', seatShortName: '巴西' }
const initial: TemplateDefinition = { name: '', titleMode: 'fixed', titlePattern: defaultPattern, fields: [{ key: 'body', label: '正文', kind: 'textarea', required: true }] }

function withTitleFields(draft: TemplateDefinition): TemplateDefinition {
  const keys = new Set([...systemTokens, ...draft.fields.map(f => f.key)])
  const fields = [...draft.fields]
  const pattern = canonicalTitlePattern(draft.titlePattern ?? '', fields)
  for (const [, key] of pattern.matchAll(/\{([^{}]+)\}/g)) {
    if (!keys.has(key) && key.trim() === key && !/[\r\n]/.test(key) && key.length <= 60 && fields.length < 40) {
      fields.push({ key, label: key, kind: 'text', required: true })
      keys.add(key)
    }
  }
  return fields.length === draft.fields.length ? draft : { ...draft, fields }
}

function nextFieldKey(fields: TemplateField[]) {
  let n = 1
  while (fields.some(f => f.key === 'field' + n)) n++
  return 'field' + n
}

function readDraft(text: string): TemplateDefinition {
  const d = JSON.parse(text)
  if (!d || typeof d.name !== 'string' || !['manual', 'fixed', 'suggested'].includes(d.titleMode) ||
    (d.titlePattern != null && typeof d.titlePattern !== 'string') || !Array.isArray(d.fields) || d.fields.length > 40 ||
    !d.fields.every((f: TemplateField) => f && typeof f.key === 'string' && typeof f.label === 'string' && Object.hasOwn(kinds, f.kind)
      && (f.description == null || typeof f.description === 'string')
      && (f.required == null || typeof f.required === 'boolean') && (f.options == null || (Array.isArray(f.options) && f.options.every(o => typeof o === 'string')))))
    throw new Error('请选择 Munus 指令模板 JSON 文件。')
  return d
}

async function saveDraft(definition: TemplateDefinition) {
  const filename = (definition.name.trim().replace(/[<>:"/\\|?*]/g, '-') || '指令模板') + '.json'
  const blob = new Blob([JSON.stringify(definition, null, 2)], { type: 'application/json' })
  const picker = (window as Window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle> }).showSaveFilePicker
  if (picker) {
    try {
      const handle = await picker.call(window, { suggestedName: filename })
      const stream = await handle.createWritable()
      await stream.write(blob)
      await stream.close()
      return
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function TemplateEditor({ api, prior, onClose, onPublished }: {
  api: ConferenceApi; prior?: PublishedTemplate; onClose: () => void; onPublished: () => void
}) {
  const [draft, setDraft] = useState<TemplateDefinition>(prior?.definition ?? initial)
  const patternInput = useRef<HTMLInputElement>(null)
  const positioned = useRef(false)
  const originalKey = useRef('')
  const file = useRef<HTMLInputElement>(null)
  const write = useWrite()
  const setFields = (fields: TemplateField[]) => setDraft({ ...draft, fields })
  const update = (i: number, patch: Partial<TemplateField>) => setFields(draft.fields.map((f, n) => n === i ? { ...f, ...patch } : f))
  const insertToken = (key: string) => {
    const input = patternInput.current
    if (!input) return
    const pattern = input.value
    const start = positioned.current ? input.selectionStart ?? pattern.length : pattern.length
    const end = positioned.current ? input.selectionEnd ?? start : start
    const token = '{' + key + '}'
    const next = pattern.slice(0, start) + token + pattern.slice(end)
    if (next.length > input.maxLength) return
    setDraft(current => withTitleFields({ ...current, titlePattern: next }))
    requestAnimationFrame(() => {
      input.focus()
      input.setSelectionRange(start + token.length, start + token.length)
    })
  }
  const move = (i: number, direction: number) => {
    const fields = [...draft.fields]
    fields.splice(i + direction, 0, ...fields.splice(i, 1))
    setFields(fields)
  }
  const controls = (label: string, icon: React.ReactNode, action: () => void, disabled = false) =>
    <button type="button" className="meeting-icon-button" title={label} aria-label={label} onClick={action} disabled={disabled}>{icon}</button>
  const sample = Object.fromEntries(draft.fields.map(f => [f.key, f.options?.[0] || f.label || '示例']))
  return <MeetingDialog title={prior ? '编辑指令模板' : '新建指令模板'} onClose={onClose} busy={write.busy}>
    <form className="meeting-form template-editor" onSubmit={e => {
      e.preventDefault()
      void write.run(async () => { await api.saveTemplate(draft, prior); onPublished() })
    }}>
      <div className="template-file-actions">
        <button type="button" className="meeting-text-button" disabled={write.busy} onClick={() => file.current?.click()}><FolderOpen aria-hidden="true" />打开本地草稿</button>
        <button type="button" className="meeting-text-button" disabled={write.busy} onClick={() => void write.run(() => saveDraft(draft))}><Save aria-hidden="true" />保存本地草稿</button>
        <input hidden type="file" accept=".json,application/json" ref={file} aria-label="打开模板 JSON" onChange={e => {
          const selected = e.target.files?.[0]; e.target.value = ''
          if (selected) void write.run(async () => { if (selected.size > 1_000_000) throw new Error('模板文件过大。'); setDraft(readDraft(await selected.text())) })
        }} /></div>
      <label>模板名称<input value={draft.name} maxLength={100} required onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
      <label>指令标题<select value={draft.titleMode} onChange={e => setDraft({ ...draft, titleMode: e.target.value as TemplateDefinition['titleMode'],
        titlePattern: e.target.value === 'manual' ? undefined : draft.titlePattern || defaultPattern })}>
        <option value="manual">手动填写</option><option value="suggested">自动生成，允许修改</option><option value="fixed">按固定格式生成</option></select></label>
      {draft.titleMode !== 'manual' && <div className="template-title-builder">
        <label>标题格式<input ref={patternInput} onFocus={() => { positioned.current = true }} required maxLength={250} value={draft.titlePattern ?? ''}
          onChange={e => {
            const titlePattern = e.currentTarget.value
            const caret = e.currentTarget.selectionStart ?? titlePattern.length
            setDraft(current => {
              const next = { ...current, titlePattern }
              return titlePattern[caret - 1] === '}' ? withTitleFields(next) : next
            })
          }}
          onBlur={() => setDraft(withTitleFields)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur() }
          }} /></label>
        <div className="template-tokens" role="group" aria-label="插入标题字段">
          {Array.from(new Set([...systemTokens, ...draft.fields.map(f => f.key).filter(Boolean)])).map(key =>
            <button type="button" key={key} onMouseDown={e => e.preventDefault()} onClick={() => insertToken(key)}>{'{'+key+'}'}</button>)}
          <button type="button" disabled={draft.fields.length >= 40} onMouseDown={e => e.preventDefault()}
            onClick={() => insertToken(nextFieldKey(draft.fields))}><Plus size={14} aria-hidden="true" />新字段</button></div>
        <div className="template-preview"><small>标题预览</small><p>{titlePreview(draft, sample, exampleSeat, '第一会期')}</p>
          {draft.titlePattern?.includes('{会期}') && <small>无关联会期 · {titlePreview(draft, sample, exampleSeat, '整场会议')}</small>}</div>
      </div>}
      <h3>表单字段</h3>
      {draft.fields.map((f, i) => <section className="template-field" key={i} aria-label={'字段 ' + (i+1)}>
        <div className="template-field-bar"><strong>{f.label || '新字段'}</strong><div>
          {controls('上移字段', <ArrowUp size={15} />, () => move(i, -1), !i)}
          {controls('下移字段', <ArrowDown size={15} />, () => move(i, 1), i === draft.fields.length - 1)}
          {controls('移除字段', <Trash2 size={15} />, () => setFields(draft.fields.filter((_, n) => n !== i)))}</div></div>
        <div className="template-field-grid"><label>显示名称<input required value={f.label} maxLength={100} onChange={e => update(i, { label: e.target.value })} /></label>
          <label>字段标识<input required value={f.key} maxLength={60} onFocus={() => { originalKey.current = f.key }}
            onChange={e => update(i, { key: e.target.value })}
            onBlur={() => {
              const before = originalKey.current
              if (!before || !f.key || before === f.key || !draft.titlePattern || systemTokens.includes(f.key)) return
              const previousFields = draft.fields.map((field, n) => n === i ? { ...field, key: before } : field)
              const pattern = canonicalTitlePattern(draft.titlePattern, previousFields)
              const renamed = pattern.replaceAll('{' + before + '}', () => '{' + f.key + '}')
              if (pattern !== renamed) setDraft({ ...draft, titlePattern: renamed })
            }} /></label></div>
        <div className="template-field-grid"><label>类型<select value={f.kind} onChange={e => update(i, { kind: e.target.value as FieldKind, options: undefined })}>
          {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="meeting-check"><input type="checkbox" checked={!!f.required} onChange={e => update(i, { required: e.target.checked })} />必填</label></div>
        <label>填写说明<input value={f.description ?? ''} maxLength={1000} placeholder="告诉代表这里要填什么" onChange={e => update(i, { description: e.target.value })} /></label>
        {(f.kind === 'select' || f.kind === 'multiselect') && <label>选项（每行一个）<textarea required rows={3} value={f.options?.join('\n') ?? ''}
          onChange={e => update(i, { options: e.target.value.split('\n') })} /></label>}
      </section>)}
      <button type="button" className="meeting-secondary" disabled={draft.fields.length >= 40} onClick={() => {
        setFields([...draft.fields, { key: nextFieldKey(draft.fields), label: '', kind: 'text', required: false }])
      }}><Plus size={15} />添加字段</button>
      {write.error && <p role="alert">{write.error}</p>}
      <button className="meeting-primary" disabled={write.busy || !draft.fields.length}>发布到本会</button>
    </form></MeetingDialog>
}

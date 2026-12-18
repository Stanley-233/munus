import { useRoundState } from './roundData.ts'
import { useId, useState, type FormEvent } from 'react'
import type { FieldValues, InstructionInput, Revision, Round, TemplateDefinition } from '../../api/conference.ts'
import { useConferenceQuery, useSubmissionSwitch, titlePreview, type ConferenceApi, type TitleSeat } from './data.ts'
import { ReadState } from './QueryState.tsx'
import { AttachmentPicker } from './Attachments.tsx'

interface Props {
  api: ConferenceApi; rounds?: Round[]; prior?: Revision; priorRound?: string; busy: boolean; error?: string
  submit: (body: InstructionInput, roundId: string | null, files: File[]) => void
}

export function InstructionForm(props: Props) {
  const { api, prior } = props
  const list = useConferenceQuery('instruction-templates', api.templates)
  const [selected, setSelected] = useState<string>()
  const id = prior ? prior.templateId : selected ?? list.data?.[0]?.id
  const version = prior?.templateVersion ?? list.data?.find(t => t.id === id)?.version ?? null
  const definition = useConferenceQuery(id + ':' + version, signal => id ? api.template(id, version, signal) : Promise.resolve(null))
  const context = useConferenceQuery('instruction-context', api.context)
  if (!prior && !list.data) return <ReadState error={list.error} retry={list.refresh} />
  return <>
    {!prior && list.data && list.data.length > 1 && <label className="template-picker">指令模板<select value={id ?? ''} onChange={e => setSelected(e.target.value)}>
      {list.data.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
    {id && !definition.data ? <ReadState error={definition.error} retry={definition.refresh} /> :
      <EntryFields key={id ?? 'plain'} {...props} definition={definition.data?.definition}
        templateId={id ?? undefined} version={version} seat={context.data} />}
  </>
}

function EntryFields({ api, prior, priorRound, rounds, definition, templateId, version, seat, busy, error, submit }: Props & {
  definition?: TemplateDefinition; templateId?: string; version: number | null; seat?: TitleSeat
}) {
  const formId = useId()
  const intake = useSubmissionSwitch(api)
  const live = useRoundState(api)
  const state = live.data
  const roundBlocked = state && state.status !== 'manual' && (!state.step || state.step.intake === 'closed' ||
    (state.step.intake === 'templates' && !state.step.templateIds.includes(templateId ?? '')))
  const canSubmit = !!state && !roundBlocked && intake.data?.paused === false
  const [values, setValues] = useState<FieldValues>(prior?.fieldValues ?? {})
  const [roundId, setRoundId] = useState('')
  const [titleEdit, setTypedTitle] = useState<string | null>()
  const [content, setContent] = useState(prior?.content ?? '')
  const [files, setFiles] = useState<File[]>([])
  const generated = definition ? titlePreview(definition, values, seat, priorRound ?? rounds?.find(r => r.id === roundId)?.name ?? '整场会议') : ''
  const suggested = definition?.titleMode === 'suggested'
  const previousGenerated = suggested && prior ? titlePreview(definition, prior.fieldValues ?? {}, seat, priorRound ?? '整场会议') : null
  const typedTitle = titleEdit === undefined ? (prior?.title === previousGenerated ? null : prior?.title) : titleEdit
  const fixed = definition?.titleMode === 'fixed'
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (busy || !canSubmit) return
    const body = templateId && version ? { templateId, templateVersion: version, fieldValues: values, title: fixed ? undefined : typedTitle ?? undefined }
      : { title: typedTitle ?? '', content, type: prior?.type }
    submit(body, roundId || null, files)
  }
  return <form className="meeting-form" onSubmit={onSubmit}>
    {definition && <strong>{definition.name}</strong>}
    {rounds && <label>关联会期<select value={roundId} onChange={e => setRoundId(e.target.value)}><option value="">整场会议</option>
      {rounds.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
    <label>标题<input readOnly={fixed} required={!definition || definition.titleMode === 'manual'} maxLength={250}
      value={fixed ? generated : typedTitle ?? (definition?.titleMode === 'suggested' ? generated : '')}
      onBlur={() => { if (definition?.titleMode === 'suggested' && !typedTitle?.trim()) setTypedTitle(null) }}
      onChange={e => setTypedTitle(e.target.value)} /></label>
    {definition ? definition.fields.map((field, index) => {
      const value = Object.hasOwn(values, field.key) ? values[field.key] ?? '' : ''
      const set = (next: string | string[]) => setValues(old => ({ ...old, [field.key]: next }))
      const label = field.label + (field.required ? ' *' : '')
      const id = formId + '-field-' + index
      const noteId = field.description?.trim() ? id + '-help' : undefined
      const note = noteId && <small className="template-field-help" id={noteId}>{field.description}</small>
      if (field.kind === 'multiselect') {
        const checked = Array.isArray(value) ? value : []
        return <fieldset key={field.key} aria-describedby={noteId}><legend>{label}</legend>{note}{field.options?.map(option =>
          <label key={option} className="meeting-check"><input type="checkbox" checked={checked.includes(option)}
            onChange={e => set(e.target.checked ? [...checked, option] : checked.filter(v => v !== option))} />{option}</label>)}</fieldset>
      }
      const attrs = { id, value: String(value), required: field.required, 'aria-describedby': noteId }
      return <div className="template-entry-field" key={field.key}><label htmlFor={id}>{label}</label>{field.kind === 'select' ? <select {...attrs} onChange={e => set(e.target.value)}>
        <option value="">请选择</option>{field.options?.map(o => <option key={o}>{o}</option>)}</select>
        : field.kind === 'textarea' ? <textarea {...attrs} rows={4} onChange={e => set(e.target.value)} />
        : <input {...attrs} onChange={e => set(e.target.value)} />}{note}</div>
    }) : <label>指令正文<textarea required maxLength={100000} rows={6} value={content} onChange={e => setContent(e.target.value)} /></label>}
    {definition?.allowAttachments === true && <AttachmentPicker files={files} onChange={setFiles} busy={busy} revising={!!prior} />}
    {error && <p role="alert">{error}</p>}
    {live.error && <ReadState error={live.error} retry={live.refresh} />}
    {roundBlocked && <p className="meeting-muted">{state?.step?.intake === 'templates' ? '当前回合未开放此指令模板。' : '当前回合未开放指令提交。'}</p>}
    {intake.error && <ReadState error={intake.error} retry={intake.refresh} />}
    <button className="meeting-primary" disabled={busy || !canSubmit}>
      {intake.data?.paused ? '已暂停提交' : prior ? '重新提交' : '提交指令'}</button>
  </form>
}

import { useContext, useRef, useState } from 'react'
import { Download, Paperclip, X } from 'lucide-react'
import type { ConferenceAttachment } from '../../api/conference.ts'
import { AttachmentsEnabled, useWrite, type ConferenceApi } from './data.ts'
import { saveBlob } from './saveJsonDraft.ts'

const mb = 1024 * 1024
const fileSize = (bytes: number) => bytes < mb ? Math.ceil(bytes / 1024) + ' KB' : (bytes / mb).toFixed(1) + ' MB'

export function AttachmentPicker({ files, onChange, busy, revising }: {
  files: File[]; onChange: (files: File[]) => void; busy: boolean; revising?: boolean
}) {
  const enabled = useContext(AttachmentsEnabled)
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  if (!enabled && !files.length) return null
  function add(selection: FileList | null) {
    if (!selection?.length) return
    const next = [...files, ...Array.from(selection)]
    if (next.length > 5) return setError('未添加所选文件，每次最多 5 个附件。')
    if (next.some(f => !/\.(pdf|docx|xlsx|jpe?g|png)$/i.test(f.name) || !f.size || f.size > 5 * mb))
      return setError('未添加所选文件，请检查格式和大小，不能上传空文件。')
    if (next.reduce((n, f) => n + f.size, 0) > 10 * mb) return setError('未添加所选文件，附件合计不能超过 10 MB。')
    setError('')
    onChange(next)
  }
  return <div className="meeting-attachments" role="group" aria-label="附件">
    <div className="attachment-actions">
      <input type="file" hidden multiple accept=".pdf,.docx,.xlsx,.jpg,.jpeg,.png" ref={input}
        onChange={e => { add(e.target.files); e.target.value = '' }} />
      <button type="button" className="meeting-secondary" disabled={!enabled || busy || files.length >= 5}
        onClick={() => input.current?.click()}><Paperclip size={15} />添加附件</button>
      <small className="meeting-muted">{files.length}/5 · 单个 ≤ 5 MB，合计 ≤ 10 MB</small>
    </div>
    <small className="meeting-muted">支持 PDF、DOCX、XLSX、JPG、PNG{revising && '。旧附件保留在历史版本，本版需重新选择。'}</small>
    {!enabled && <small role="alert">附件插件已停用，请移除附件后再提交。</small>}
    {error && <small role="alert">{error}</small>}
    {files.map((file, i) => <div className="attachment-row" key={i}>
      <span>{file.name}</span><small>{fileSize(file.size)}</small>
      <button type="button" className="meeting-icon-button" aria-label={'移除 ' + file.name} disabled={busy}
        onClick={() => { setError(''); onChange(files.filter((_, index) => index !== i)) }}><X size={15} /></button>
    </div>)}
  </div>
}

export function AttachmentList({ api, kind, id, files }: {
  api: ConferenceApi; kind: 'messages' | 'instructions'; id: string; files?: ConferenceAttachment[]
}) {
  const download = useWrite()
  if (!files?.length) return null
  return <section className="meeting-attachments" aria-label="附件">
    <strong>附件（{files.length}）</strong>
    {files.map(file => <button key={file.id} type="button" className="attachment-row" disabled={download.busy}
      aria-label={'下载 ' + file.name} onClick={() => void download.run(async () =>
        saveBlob(file.name, await api.downloadAttachment(kind, id, file.id)))}>
      <Paperclip size={15} /><span>{file.name}</span><small>{fileSize(file.size)}</small><Download size={16} />
    </button>)}
    {download.error && <small role="alert" className="meeting-error">{download.error}</small>}
  </section>
}

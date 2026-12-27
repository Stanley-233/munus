import { useState } from 'react'
import { ChevronLeft, ChevronRight, Pause, Play, Plus, Search } from 'lucide-react'
import { instructionStatus, type InstructionDetail, type InstructionRow, type InstructionStatus, type Round } from '../../api/conference.ts'
import { dateTime, formValues, useAttachments, useConferenceQuery, useSubmissionSwitch, useWrite, type ConferenceApi } from './data.ts'
import { AttachmentList } from './Attachments.tsx'
import { Empty, ReadState, Refresh } from './QueryState.tsx'
import { InstructionForm } from './InstructionForm.tsx'
import { simulationStamp } from '../../api/timeline.ts'
import { MeetingDialog } from './MeetingDialog.tsx'
import { TimeRangeFilter } from './TimeRangeFilter.tsx'
import { applyTimeRange, emptyTimeRange, hasTimeRange, type TimeRange } from './timeRange.ts'

export function Status({ value }: { value: InstructionStatus }) {
  return <span className="meeting-status" data-status={value}>{instructionStatus[value] ?? value}</span>
}
export function InstructionTable({ items, onSelect }: { items: InstructionRow[]; onSelect: (id: string) => void }) {
  return <div className="meeting-table-scroll"><table className="meeting-table">
    <thead><tr><th>指令</th><th>提交席位</th><th>会期</th><th>状态</th></tr></thead>
    <tbody>{items.map(i => <tr key={i.id} className="meeting-instruction-row" onClick={() => onSelect(i.id)}>
      <td><button type="button" className="meeting-row-link" aria-haspopup="dialog">{i.title}</button>
        <small>{dateTime(i.submittedAt)}</small>
        {i.simulationAtMs != null && <small>{simulationStamp(i.simulationAtMs)}</small>}</td>
      <td>{i.submitter}</td><td>{i.roundName ?? '整场会议'}</td>
      <td><span className="meeting-instruction-status"><Status value={i.status} /><ChevronRight size={15} aria-hidden="true" /></span></td>
    </tr>)}</tbody></table></div>
}

export function SubmissionControl({ api, onCreate }: { api: ConferenceApi; onCreate?: () => void }) {
  const state = useSubmissionSwitch(api)
  const write = useWrite()
  const paused = state.data?.paused
  return <>
    {state.error && <ReadState error={state.error} retry={state.refresh} />}
    {onCreate ? <>
      {paused && <span className="meeting-muted">已暂停提交</span>}
      <button className="meeting-primary" onClick={onCreate}><Plus />{paused ? '撰写指令' : '提交指令'}</button>
    </> : <button className="meeting-secondary" disabled={paused === undefined || write.busy} onClick={() => {
      void write.run(async () => { await api.setSubmissionPaused(!paused); state.refresh() })
    }}>{paused ? <Play /> : <Pause />}{paused ? '恢复提交' : '暂停提交'}</button>}
    {write.error && <span className="meeting-error" role="alert">{write.error}</span>}
  </>
}

export function Instructions({ api, rounds, userId, review, canManageIntake }: {
  api: ConferenceApi; rounds: Round[]; userId: string; review: boolean; canManageIntake: boolean
}) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState(review ? 'submitted' : '')
  const [round, setRound] = useState('')
  const [submitter, setSubmitter] = useState('')
  const [timeRange, setTimeRange] = useState<TimeRange>(emptyTimeRange)
  const submitters = useConferenceQuery('instruction-submitters', signal => review ? api.instructionSubmitters(signal) : Promise.resolve([]))
  const [cursors, setCursors] = useState<string[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [create, setCreate] = useState(false)
  const params = new URLSearchParams({ limit: '20' })
  const submitterId = review ? submitter : userId
  if (submitterId) params.set('submitterId', submitterId)
  if (query.trim()) params.set('query', query.trim())
  if (round) params.set('round', round)
  if (status) params.set('statuses', status)
  applyTimeRange(params, timeRange)
  if (cursors.length) params.set('cursor', cursors[cursors.length - 1])
  const list = useConferenceQuery(params.toString(), signal => api.instructions(params, signal))
  const write = useWrite()
  const updated = () => { setCursors([]); list.refresh() }
  const defaultStatus = review ? 'submitted' : ''
  const filtered = Boolean(query.trim() || round || submitter || status !== defaultStatus || hasTimeRange(timeRange))
  return <>
    <div className="meeting-title"><h1>{review ? '指令批改' : '我的指令'}</h1><div><Refresh onClick={() => { list.refresh(); if (review) submitters.refresh() }} />
      {(!review || canManageIntake) && <SubmissionControl api={api} onCreate={review ? undefined : () => setCreate(true)} />}</div></div>
    <div className="meeting-tools">
      <label className="meeting-search"><Search size={15} /><input type="search" aria-label="搜索指令" placeholder="搜索标题或正文" maxLength={250}
        value={query} onChange={e => { setQuery(e.target.value); setCursors([]) }} /></label>
      <select aria-label="筛选指令状态" value={status} onChange={e => { setStatus(e.target.value); setCursors([]) }}>
        <option value="">全部状态</option>{Object.entries(instructionStatus).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select>
      <select aria-label="筛选会期" value={round} onChange={e => { setRound(e.target.value); setCursors([]) }}>
        <option value="">全部会期</option><option value="none">未关联会期</option>{rounds.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
      {review && <select aria-label="筛选提交者" value={submitter} onChange={e => { setSubmitter(e.target.value); setCursors([]) }}>
        <option value="">全部提交者</option>{submitters.data?.map(s => <option key={s.userId} value={s.userId}>{s.name}</option>)}</select>}
      <TimeRangeFilter value={timeRange} onChange={next => { setTimeRange(next); setCursors([]) }} label="按提交时间筛选" />
      {filtered && <button type="button" className="meeting-text-button" onClick={() => {
        setQuery(''); setStatus(defaultStatus); setRound(''); setSubmitter(''); setTimeRange(emptyTimeRange); setCursors([])
      }}>清除筛选</button>}
    </div>
    {review && submitters.error && <ReadState error={submitters.error} retry={submitters.refresh} />}
    {list.data ? <>
      {list.data.items.length ? <InstructionTable items={list.data.items} onSelect={setSelected} /> : <Empty>{review && status === 'submitted' ? '当前没有待批改的指令' : '当前条件下没有指令'}</Empty>}
      <div className="meeting-pagination"><span>共 {list.data.total} 条</span>
        {cursors.length > 0 && <button onClick={() => setCursors(c => c.slice(0, -1))}><ChevronLeft />上一页</button>}
        {list.data.nextCursor && <button onClick={() => setCursors([...cursors, list.data!.nextCursor!])}>下一页<ChevronRight /></button>}
      </div>
    </> : <ReadState error={list.error} retry={list.refresh} />}
    {selected && <InstructionReader api={api} id={selected} userId={userId} review={review}
      onClose={() => setSelected(null)} onUpdated={updated} />}
    {create && <MeetingDialog title="提交指令" busy={write.busy} onClose={() => setCreate(false)}>
      <InstructionForm api={api} rounds={rounds} busy={write.busy} error={write.error} submit={(body, roundId, files) => {
        void write.run(async () => { await api.submit({ ...body, roundId }, files); setCreate(false); updated() })
      }} /></MeetingDialog>}
  </>
}
export function InstructionReader({ api, id, userId, review, onClose, onUpdated }: {
  api: ConferenceApi; id: string; userId: string; review: boolean; onClose: () => void; onUpdated: () => void
}) {
  const detail = useConferenceQuery(id, signal => api.detail(id, signal))
  const write = useWrite()
  const [edit, setEdit] = useState(false)
  const [decision, setDecision] = useState('approved')
  const item = detail.data
  const priorRound = item?.roundName ?? undefined
  const latest = item?.revisions.at(-1)
  const files = useAttachments(api, 'instructions', id, latest?.number)
  const attachments = (revision: number) => <AttachmentList api={api} kind="instructions" id={id}
    files={files.data?.filter(f => f.revisionNumber === revision)} />
  const save = (operation: () => Promise<unknown>) => write.run(async () => {
    await operation(); setEdit(false); detail.refresh(); onUpdated()
  })
  return <MeetingDialog title={latest?.title ?? '指令详情'} busy={write.busy} onClose={onClose}>
    {item && latest ? <>
      <div className="meeting-detail-meta"><Status value={item.status} /><span>第 {latest.number} 版 · {dateTime(latest.submittedAt)}</span>
        {latest.simulationAtMs != null && <span>{simulationStamp(latest.simulationAtMs)}</span>}</div>
      {edit ? <InstructionForm api={api} prior={latest} priorRound={priorRound} busy={write.busy}
        submit={(body, _, selected) => void save(() => api.revise(id, { ...body, expectedVersion: item.version }, selected))} /> :
        <><p className="meeting-prose">{latest.content}</p>{attachments(latest.number)}</>}
      {files.error && <ReadState error={files.error} retry={files.refresh} />}
      {!edit && item.status === 'returned' && item.submitterId === userId &&
        <button className="meeting-secondary" onClick={() => setEdit(true)}>修改并重提</button>}
      {item.revisions.length > 1 && <details><summary>历史版本（{item.revisions.length - 1}）</summary>
        {item.revisions.slice(0, -1).map(r => <article key={r.number}><strong>第 {r.number} 版 · {r.title}</strong>
          {r.simulationAtMs != null && <small className="meeting-muted">{simulationStamp(r.simulationAtMs)}</small>}<p className="meeting-prose">{r.content}</p>
          {attachments(r.number)}</article>)}</details>}
      {item.reviews.length > 0 && <ReviewHistory item={item} />}
      {review && <form className="meeting-form meeting-section-line" onSubmit={e => {
        const field = formValues(e)
        void save(() => api.review(id, { expectedVersion: item.version, decision: decision || null, feedback: field('feedback'), internalNote: field('internalNote') }))
      }}><label>批改决定<select value={decision} onChange={e => setDecision(e.target.value)}>
        {Object.entries(instructionStatus).filter(([key]) => key !== 'submitted').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        <option value="">仅添加备注</option></select></label>
        <label>给代表的反馈<textarea name="feedback" rows={2} maxLength={20000} required={['returned', 'rejected', 'feedbacked'].includes(decision)} /></label>
        <label>内部备注<textarea name="internalNote" rows={2} maxLength={20000} /></label>
        <button className="meeting-primary" disabled={write.busy}>保存批改</button></form>}
      {write.error && <p className="meeting-error" role="alert">{write.error} <button onClick={detail.refresh}>刷新详情</button></p>}
    </> : <ReadState error={detail.error} retry={detail.refresh} />}
  </MeetingDialog>
}
function ReviewHistory({ item }: { item: InstructionDetail }) {
  return <section className="meeting-section-line"><h3>批改记录</h3>{item.reviews.map(r => <article className="meeting-record" key={r.id}>
    <strong>{instructionStatus[r.toStatus]} · 第 {r.revisionNumber} 版</strong><small>{[dateTime(r.createdAt), simulationStamp(r.simulationAtMs)].filter(Boolean).join(' · ')}</small>
    {r.feedback && <p className="meeting-prose">{r.feedback}</p>}{r.internalNote && <p className="meeting-prose">内部备注 · {r.internalNote}</p>}
  </article>)}</section>
}

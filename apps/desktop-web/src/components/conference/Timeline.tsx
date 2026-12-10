import { useEffect, useState, type FormEvent } from 'react'
import { CalendarClock, ChevronLeft, ChevronRight, Gauge, Pause, Play } from 'lucide-react'
import { simulationDate, simulationDay, simulationHms, type SimulationDate, type TimeAnchor,
  type TimelineAction, type TimelineChange, type TimelineState } from '../../api/timeline.ts'
import { dateTime, useConferenceQuery, useWrite, type ConferenceApi } from './data.ts'
import { MeetingDialog } from './MeetingDialog.tsx'
import { Empty, ReadState } from './QueryState.tsx'
import { useInbox } from './inboxState.ts'

const actionLabels: Record<TimelineAction, string> = { setTime: '设定时间', setRate: '调整流速', pause: '暂停', resume: '恢复' }

function project(anchor: TimeAnchor, now: number) {
  return Math.min(8.64e15, anchor.simulationAtMs + Math.trunc(Math.max(0, now - anchor.realAtMs) * anchor.rate))
}
type Sample = TimelineState & { receivedAt: number }
function currentDate(state: Sample) {
  const now = state.serverNowMs + (performance.now() - state.receivedAt)
  return simulationDate(state.anchor ? project(state.anchor, now) : state.serverNowMs)
}

function useTimeline(api: ConferenceApi) {
  const { timelineChange, connected } = useInbox()
  // Recalibrate after sleep or clock drift even when the current anchor has not changed.
  return useConferenceQuery('timeline', async signal => ({ ...await api.timeline(signal), receivedAt: performance.now() }), connected ? 60000 : 5000, timelineChange)
}

function SimulationClock({ state }: { state: Sample }) {
  const [, tick] = useState(0)
  const rate = state.anchor!.rate
  useEffect(() => {
    if (!rate) return
    const timer = window.setInterval(() => tick(t => t + 1), 250)
    return () => window.clearInterval(timer)
  }, [rate])
  const date = currentDate(state)
  return <div className="simulation-clock"><p>{simulationDay(date)}</p><strong role="timer" aria-label="模拟时刻">{simulationHms(date)}</strong>
    <span className="meeting-muted">{rate ? '流速 ' + rate + '×' : '已暂停'}</span></div>
}

export function OverviewClock({ api }: { api: ConferenceApi }) {
  const state = useTimeline(api)
  if (!state.data) return <ReadState error={state.error} retry={state.refresh} />
  return state.data.anchor ? <SimulationClock state={state.data} /> : <p className="meeting-muted">本会尚未设定模拟时间</p>
}

type Editor = { mode: 'setTime' | 'setRate'; version: number; date: SimulationDate; rate: number }
export function Timeline({ api, canManage }: { api: ConferenceApi; canManage: boolean }) {
  const state = useTimeline(api)
  const [editor, setEditor] = useState<Editor | null>(null)
  const write = useWrite()
  const snapshot = state.data
  const anchor = snapshot?.anchor
  const open = (mode: Editor['mode']) => {
    if (snapshot) setEditor({ mode, version: snapshot.version, date: currentDate(snapshot), rate: anchor?.rate ?? 1 })
  }
  const pauseOrResume = () => {
    if (anchor) void write.run(async () => {
      await api.changeTimeline({ action: anchor.rate ? 'pause' : 'resume', expectedVersion: anchor.version })
      state.refresh()
    })
  }
  return <>
    <div className="meeting-title"><h1>时间轴</h1>
      {canManage && snapshot && <button className={anchor ? 'meeting-secondary' : 'meeting-primary'} onClick={() => open('setTime')}>
        <CalendarClock />{anchor ? '跳转时间' : '设定起始时间'}</button>}</div>
    {!snapshot ? <ReadState error={state.error} retry={state.refresh} /> : !anchor ? <Empty>本会尚未设定模拟时间</Empty> : <>
      <SimulationClock state={snapshot} />
      {canManage && <><div className="meeting-tools">
        <button className="meeting-secondary" disabled={write.busy} onClick={pauseOrResume}>
          {anchor.rate ? <Pause /> : <Play />}{anchor.rate ? '暂停时间轴' : '恢复时间轴'}</button>
        <button className="meeting-secondary" onClick={() => open('setRate')}><Gauge />调整流速</button>
      </div>{write.error && <p className="meeting-error" role="alert">{write.error}</p>}
        <AnchorHistory api={api} key={anchor.version} /></>}
    </>}
    {canManage && editor && <TimelineEditor api={api} editor={editor} latestVersion={snapshot?.version}
      onClose={() => setEditor(null)} onSaved={() => { setEditor(null); state.refresh() }} />}
  </>
}

function TimelineEditor({ api, editor, latestVersion, onClose, onSaved }: {
  api: ConferenceApi; editor: Editor; latestVersion?: number; onClose: () => void; onSaved: () => void
}) {
  const write = useWrite()
  const settingTime = editor.mode === 'setTime'
  const title = !settingTime ? '调整流速' : editor.version ? '跳转时间' : '设定起始时间'
  const stale = latestVersion !== undefined && editor.version !== latestVersion
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (stale) return
    const form = new FormData(event.currentTarget)
    const change: TimelineChange = { action: editor.mode, expectedVersion: editor.version, rate: Number(form.get('rate')) }
    if (settingTime) {
      const [hour, minute, second = 0] = String(form.get('clock')).split(':').map(Number)
      change.time = { era: form.get('era') as SimulationDate['era'], year: Number(form.get('year')), month: Number(form.get('month')),
        day: Number(form.get('day')), hour, minute, second }
    }
    void write.run(async () => { await api.changeTimeline(change); onSaved() })
  }
  return <MeetingDialog title={title} onClose={onClose} busy={write.busy}><form className="meeting-form" onSubmit={save}>
    {settingTime && <><div className="simulation-date-fields">
      <label>纪元<select name="era" defaultValue={editor.date.era}><option value="CE">公元</option><option value="BCE">公元前</option></select></label>
      <label>年<input name="year" type="number" required min="1" max="275761" defaultValue={editor.date.year} /></label>
      <label>月<input name="month" type="number" required min="1" max="12" defaultValue={editor.date.month} /></label>
      <label>日<input name="day" type="number" required min="1" max="31" defaultValue={editor.date.day} /></label>
    </div><label>时刻<input name="clock" type="time" step="1" required defaultValue={simulationHms(editor.date)} /></label></>}
    <label>模拟时间流速（倍）<input name="rate" type="number" step="any" min="0" required defaultValue={settingTime ? editor.rate : editor.rate || 1} /></label>
    {stale ? <p role="alert">时间轴已更新，请关闭后重新打开。</p> : write.error && <p role="alert">{write.error}</p>}
    <button className="meeting-primary" disabled={write.busy || stale}>{title}</button>
  </form></MeetingDialog>
}

function AnchorHistory({ api }: { api: ConferenceApi }) {
  const [pages, setPages] = useState<number[]>([])
  const before = pages.at(-1)
  const history = useConferenceQuery('anchors-' + before, signal => api.timelineAnchors(before, signal))
  const next = history.data?.nextBeforeVersion
  return <><div className="meeting-section-title"><h2>时间调整记录</h2></div>
    {history.data ? <><div className="meeting-table-scroll"><table className="meeting-table"><thead>
      <tr><th>模拟时间</th><th>操作</th><th>流速</th><th>操作时间</th></tr></thead><tbody>
      {history.data.items.map(a => { const d = simulationDate(a.simulationAtMs)
        return <tr key={a.version}><td>{simulationDay(d)}<small>{simulationHms(d)}</small></td>
          <td>{actionLabels[a.action]}</td><td>{a.rate}×</td><td>{dateTime(a.realAtMs)}</td></tr>
      })}</tbody></table></div>
      <div className="meeting-pagination">{before && <button onClick={() => setPages(p => p.slice(0, -1))}><ChevronLeft />上一页</button>}
        {next && <button onClick={() => setPages(p => [...p, next])}>下一页<ChevronRight /></button>}</div></>
      : <ReadState error={history.error} retry={history.refresh} />}</>
}

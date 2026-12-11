import { useState } from 'react'
import { Clock3, CornerDownRight, Pause, Pencil, Play, Plus, SkipForward, Square } from 'lucide-react'
import type { Round } from '../../api/conference.ts'
import type { RoundAction, RoundPlan } from '../../api/rounds.ts'
import { dateTime, formValues, useConferenceQuery, useWrite, type ConferenceApi } from './data.ts'
import { ReadState, Refresh } from './QueryState.tsx'
import { MeetingDialog } from './MeetingDialog.tsx'
import { RoundPlanEditor } from './RoundPlanEditor.tsx'
import { RoundCountdown } from './RoundCountdown.tsx'
import { useInbox } from './inboxState.ts'
import { intakeLabels, roundStatus, type useRoundState } from './roundData.ts'

export function Rounds({ api, live, rounds, refresh }: { api: ConferenceApi; live: ReturnType<typeof useRoundState>; rounds: Round[]; refresh: () => void }) {
  const { roundChange } = useInbox()
  const plan = useConferenceQuery('round-plan', api.roundPlan, undefined, [roundChange, live.data?.version].join('/'))
  const [editing, setEditing] = useState<RoundPlan | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'manual' | 'extend' | 'finish' | 'exitLoop'; version: number; previousId: string | null } | null>(null)
  const write = useWrite()
  const reload = () => { live.refresh(); plan.refresh(); refresh() }
  const state = live.data
  const loop = plan.data?.loop
  const first = plan.data?.steps.find(s => s.key === loop?.firstKey)
  const last = plan.data?.steps.find(s => s.key === loop?.lastKey)
  const finalKey = plan.data?.steps.at(-1)?.key
  const repeats = loop && state?.step?.key === loop.lastKey && (loop.cycles == null || (state.current?.cycleNumber ?? 0) < loop.cycles)
  const advanceLabel = repeats ? '进入下一轮' : state?.step?.key === finalKey ? '完成计划' : '推进回合'
  const act = (action: RoundAction, version: number, seconds?: number) => void write.run(async () => {
    await api.controlRound(version, action, seconds); setDialog(null); reload()
  })
  if (editing) return <RoundPlanEditor api={api} plan={editing} close={() => setEditing(null)} saved={() => { setEditing(null); reload() }} />
  return <><div className="meeting-title"><h1>回合</h1><div><Refresh onClick={reload} />
    <button className="meeting-secondary" disabled={!plan.data} onClick={() => setEditing(plan.data!)}><Pencil />编排回合</button></div></div>
    {state ? <section className="round-live" aria-label="现场控制">
      <div className="meeting-section-title"><h2>{state.current?.name ?? roundStatus[state.status]}</h2><RoundCountdown state={state} /></div>
      {state.step && <>{state.step.task && <p className="meeting-prose">{state.step.task}</p>}<p className="meeting-muted">{intakeLabels[state.step.intake]} · {state.step.durationSeconds == null ? '手动推进' : roundStatus[state.status]}</p></>}
      <div className="meeting-tools">
        {state.status === 'manual' && <button className="meeting-primary" onClick={() => setDialog({ kind: 'manual', previousId: state.current?.id ?? null, version: state.version })}>
          <Plus />{state.current ? '推进会期' : '开始第一会期'}</button>}
        {state.status === 'ready' && <button className="meeting-primary" disabled={write.busy} onClick={() => act('start', state.version)}><Play />开始计划</button>}
        {state.step && <>
          <button className="meeting-primary" disabled={write.busy} onClick={() => act('advance', state.version)}><SkipForward />{advanceLabel}</button>
          {state.step.durationSeconds != null && <>
            <button className="meeting-secondary" disabled={write.busy} onClick={() => act(state.status === 'paused' ? 'resume' : 'pause', state.version)}>
              {state.status === 'paused' ? <Play /> : <Pause />}{state.status === 'paused' ? '恢复倒计时' : '暂停倒计时'}</button>
            <button className="meeting-secondary" disabled={write.busy} onClick={() => setDialog({ kind: 'extend', version: state.version, previousId: null })}><Plus />加时</button></>}
          {state.current?.cycleNumber != null && loop && finalKey !== loop.lastKey && <button className="meeting-secondary" disabled={write.busy}
            onClick={() => setDialog({ kind: 'exitLoop', version: state.version, previousId: null })}><CornerDownRight />跳出循环</button>}
          <button className="meeting-secondary" disabled={write.busy} onClick={() => setDialog({ kind: 'finish', version: state.version, previousId: null })}><Square />结束计划</button>
        </>}
      </div></section> : <ReadState error={live.error} retry={live.refresh} />}
    {write.error && !dialog && <p role="alert" className="meeting-error">{write.error}</p>}
    {plan.data ? plan.data.steps.length > 0 && <section><div className="meeting-section-title"><h2>回合计划</h2></div>
      {loop && <p className="meeting-muted">{loop.cycles == null ? '持续循环' : '共 ' + loop.cycles + ' 轮'} · {first?.name}{loop.firstKey !== loop.lastKey && <> → {last?.name}</>}</p>}
      <ol className="round-plan-list">{plan.data.steps.map((s, i) => <li key={s.key} aria-current={state?.step?.key === s.key ? 'step' : undefined}>
        <span className="round-order">{i + 1}</span><div><strong>{s.name}</strong><small>{s.durationSeconds == null ? '手动推进' :
          s.durationSeconds % 60 === 0 ? s.durationSeconds / 60 + ' 分钟' : s.durationSeconds + ' 秒'} · {intakeLabels[s.intake]}</small></div>
        {state?.step?.key === s.key && <span className="meeting-muted">当前</span>}</li>)}</ol></section> : <ReadState error={plan.error} retry={plan.refresh} />}
    {rounds.length > 0 && <section><div className="meeting-section-title"><h2>回合记录</h2></div>
      <ol className="meeting-timeline">{rounds.toReversed().map(r => <li key={r.id}><Clock3 size={17} />
        <div><strong>{r.name}</strong><small>{dateTime(r.startedAt)}</small>{r.step?.task && <small>{r.step.task}</small>}</div><span>{r.id === state?.current?.id ? '当前' : '已结束'}</span></li>)}</ol></section>}
    {dialog && <MeetingDialog title={dialog.kind === 'manual' ? '开始回合' : dialog.kind === 'extend' ? '回合加时' : dialog.kind === 'exitLoop' ? '跳出循环' : '结束回合计划'}
      busy={write.busy} onClose={() => setDialog(null)}>
      <form className="meeting-form" onSubmit={e => {
        const value = formValues(e)
        if (dialog.kind === 'manual') void write.run(async () => { await api.advance(dialog.previousId, value('name')); setDialog(null); reload() })
        else act(dialog.kind, dialog.version, dialog.kind === 'extend' ? Number(value('seconds')) : undefined)
      }}>
        {dialog.kind === 'manual' && <label>回合名称<input name="name" defaultValue={`第 ${rounds.length + 1} 会期`} maxLength={100} required /></label>}
        {dialog.kind === 'extend' && <label>增加时长（秒）<input name="seconds" type="number" min={1} max={2147483647} defaultValue={60} required /></label>}
        {dialog.kind === 'finish' && <p>结束当前回合并停止执行后续计划项？</p>}
        {dialog.kind === 'exitLoop' && <p>立即结束当前回合，进入循环后的「{plan.data?.steps[plan.data.steps.findIndex(s => s.key === loop?.lastKey) + 1]?.name}」？</p>}
        {write.error && <p role="alert" className="meeting-error">{write.error}</p>}
        <button className="meeting-primary" disabled={write.busy}>{dialog.kind === 'manual' ? '开始回合' : dialog.kind === 'extend' ? '加时' : dialog.kind === 'exitLoop' ? '跳出循环' : '结束计划'}</button>
      </form></MeetingDialog>}
  </>
}

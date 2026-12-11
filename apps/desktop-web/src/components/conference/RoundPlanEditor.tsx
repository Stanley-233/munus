import { useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, Copy, FolderOpen, Plus, Save, Trash2 } from 'lucide-react'
import type { RoundLoop, RoundPlan, RoundStep } from '../../api/rounds.ts'
import { type ConferenceApi, useConferenceQuery, useWrite } from './data.ts'
import { ReadState } from './QueryState.tsx'
import { intakeLabels } from './roundData.ts'
import { saveJsonDraft } from './saveJsonDraft.ts'

const newStep = (): RoundStep => ({ key: crypto.randomUUID(), name: '', task: '', durationSeconds: null, intake: 'all', templateIds: [] })
function validLoop(loop: RoundLoop, steps: RoundStep[]) {
  const first = steps.findIndex(s => s.key === loop.firstKey)
  return first >= 0 && steps.findIndex(s => s.key === loop.lastKey) >= first &&
    (loop.cycles == null || (Number.isInteger(loop.cycles) && loop.cycles >= 1 && loop.cycles <= 2147483647))
}
function readPlan(text: string): Pick<RoundPlan, 'steps' | 'loop'> {
  const { steps, loop } = JSON.parse(text) ?? {}
  if (!Array.isArray(steps) || steps.length > 1000 || !steps.every(s => s && typeof s.key === 'string' && s.key.trim() &&
    typeof s.name === 'string' && (s.task == null || typeof s.task === 'string') && Object.hasOwn(intakeLabels, s.intake) &&
    (s.durationSeconds == null || (Number.isSafeInteger(s.durationSeconds) && s.durationSeconds > 0)) &&
    (s.templateIds == null || (Array.isArray(s.templateIds) && s.templateIds.every((id: unknown) => typeof id === 'string')))) ||
    new Set(steps.map(s => s.key)).size !== steps.length) throw new Error('请选择有效的 Munus 回合计划 JSON。')
  if (loop != null && !validLoop(loop, steps)) throw new Error('请检查草稿中的循环范围和轮数。')
  return { steps: steps.map(s => ({ ...s, task: s.task ?? '', durationSeconds: s.durationSeconds ?? null, templateIds: s.templateIds ?? [] })),
    loop: loop == null ? null : { firstKey: loop.firstKey, lastKey: loop.lastKey, cycles: loop.cycles ?? null } }
}

function RoundDuration({ seconds, change }: { seconds: number; change: (seconds: number) => void }) {
  const [unit, setUnit] = useState(seconds % 60 === 0 ? 60 : 1)
  return <div className="round-duration"><label>时长<input type="number" min={1 / unit} max={2147483647 / unit}
    step="any" required value={seconds ? Number((seconds / unit).toFixed(6)) : ''}
    onChange={e => change(Math.round(Number(e.target.value) * unit))} /></label>
    <label>单位<select value={unit} onChange={e => setUnit(Number(e.target.value))}>
      <option value={60}>分钟</option><option value={1}>秒</option></select></label></div>
}

export function RoundPlanEditor({ api, plan, close, saved }: { api: ConferenceApi; plan: RoundPlan; close: () => void; saved: () => void }) {
  const [steps, setSteps] = useState<RoundStep[]>(() => plan.steps.length ? plan.steps : [newStep()])
  const [loop, setLoop] = useState<RoundLoop | null>(plan.loop)
  const templates = useConferenceQuery('plan-templates', api.templates)
  const write = useWrite()
  const file = useRef<HTMLInputElement>(null)
  const update = (index: number, patch: Partial<RoundStep>) => setSteps(items => items.map((s, i) => i === index ? { ...s, ...patch } : s))
  const move = (from: number, to: number) => setSteps(items => {
    const next = [...items]
    next.splice(to, 0, ...next.splice(from, 1))
    return next
  })
  return <><div className="meeting-title"><h1>编排回合</h1><button className="meeting-secondary" onClick={close}><ArrowLeft />返回回合</button></div>
    <form className="meeting-form round-editor" onSubmit={e => {
      e.preventDefault()
      void write.run(async () => { await api.publishRoundPlan(plan.version, steps, loop); saved() })
    }}>
      <div className="template-file-actions">
        <button type="button" className="meeting-text-button" onClick={() => file.current?.click()}><FolderOpen />打开本地草稿</button>
        <button type="button" className="meeting-text-button" onClick={() => void write.run(() => saveJsonDraft('回合计划.json', { steps, loop }))}><Save />保存本地草稿</button>
        <input ref={file} type="file" hidden accept=".json,application/json" aria-label="打开回合计划 JSON" onChange={e => {
          const f = e.target.files?.[0]; e.target.value = ''
          if (f) void write.run(async () => {
            if (f.size > 8_000_000) throw new Error('计划文件过大。')
            const imported = readPlan(await f.text())
            if (plan.steps.slice(0, plan.lockedCount).some((s, i) => imported.steps[i]?.key !== s.key))
              throw new Error('草稿必须保留已开始的回合及顺序。')
            if (plan.lockedCount && (imported.loop?.firstKey !== plan.loop?.firstKey || imported.loop?.lastKey !== plan.loop?.lastKey || imported.loop?.cycles !== plan.loop?.cycles))
              throw new Error('草稿必须保留执行中的循环设置。')
            setSteps([...plan.steps.slice(0, plan.lockedCount), ...imported.steps.slice(plan.lockedCount)])
            setLoop(imported.loop)
          })
        }} />
      </div>
      {steps.map((s, i) => i < plan.lockedCount ? <div className="round-locked-step" key={s.key}>
        <span>{i + 1}. {s.name}</span><small className="meeting-muted">已开始</small>
        <button type="button" className="meeting-icon-button" title="复制到计划末尾" aria-label={'复制到计划末尾 ' + s.name}
          onClick={() => setSteps([...steps, { ...s, key: crypto.randomUUID() }])}><Copy size={15} /></button>
      </div> : <fieldset key={s.key} className="round-editor-step">
        <legend>第 {i + 1} 项</legend>
        <div className="round-step-heading"><label>回合名称<input required maxLength={100} value={s.name} onChange={e => update(i, { name: e.target.value })} /></label>
          <div className="design-actions">
            <button type="button" aria-label="上移回合" title="上移" disabled={i <= plan.lockedCount} onClick={() => move(i, i - 1)}><ArrowUp /></button>
            <button type="button" aria-label="下移回合" title="下移" disabled={i === steps.length - 1} onClick={() => move(i, i + 1)}><ArrowDown /></button>
            <button type="button" aria-label="复制回合" title="复制" onClick={() => setSteps([...steps.slice(0, i+1), { ...s, key: crypto.randomUUID() }, ...steps.slice(i+1)])}><Copy /></button>
            <button type="button" aria-label="移除回合" title="移除" disabled={plan.lockedCount > 0 && (s.key === loop?.firstKey || s.key === loop?.lastKey)}
              onClick={() => setSteps(steps.filter(item => item.key !== s.key))}><Trash2 /></button>
          </div></div>
        <label>代表任务<textarea rows={2} maxLength={20000} value={s.task} onChange={e => update(i, { task: e.target.value })} /></label>
        <div className="round-rule-fields"><label>推进方式<select value={s.durationSeconds == null ? 'manual' : 'timed'} onChange={e => update(i, { durationSeconds: e.target.value === 'manual' ? null : 600 })}>
          <option value="manual">手动推进</option><option value="timed">倒计时结束后推进</option></select></label>
          {s.durationSeconds != null && <RoundDuration seconds={s.durationSeconds} change={durationSeconds => update(i, { durationSeconds })} />}
          <label>指令提交<select value={s.intake} onChange={e => update(i, { intake: e.target.value as RoundStep['intake'], templateIds: [] })}>
            {Object.entries(intakeLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label></div>
        {s.intake === 'templates' && <fieldset><legend>可提交的指令模板</legend>{templates.data ? templates.data.length
          ? templates.data.map(t => <label className="meeting-check" key={t.id}><input type="checkbox" checked={s.templateIds.includes(t.id)}
            onChange={e => update(i, { templateIds: e.target.checked ? [...s.templateIds, t.id] : s.templateIds.filter(id => id !== t.id) })} />{t.name}</label>)
          : <p className="meeting-muted">本会还没有可选模板。</p> : <ReadState error={templates.error} retry={templates.refresh} />}</fieldset>}
      </fieldset>)}
      <div className="meeting-tools"><button type="button" className="meeting-secondary" onClick={() => setSteps([...steps, newStep()])}><Plus />添加回合</button></div>
      <fieldset className="round-editor-step" disabled={plan.lockedCount > 0}><legend>循环设置</legend>
        <div className="round-rule-fields"><label>执行方式<select value={loop == null ? 'once' : loop.cycles == null ? 'forever' : 'count'}
          onChange={e => setLoop(e.target.value === 'once' ? null : {
            firstKey: loop?.firstKey ?? steps[0]?.key ?? '', lastKey: loop?.lastKey ?? steps.at(-1)?.key ?? '',
            cycles: e.target.value === 'forever' ? null : 2,
          })}>
          <option value="once">执行一次</option><option value="count" disabled={!steps.length}>指定轮数</option><option value="forever" disabled={!steps.length}>持续循环</option>
        </select></label>
        {loop?.cycles != null && <label>总轮数<input type="number" required min={1} max={2147483647} value={loop.cycles || ''}
          onChange={e => setLoop({ ...loop, cycles: Number(e.target.value) })} /></label>}</div>
        {loop && <div className="round-rule-fields">{(['firstKey', 'lastKey'] as const).map(key =>
          <label key={key}>{key === 'firstKey' ? '循环起点' : '循环终点'}<select required value={steps.some(s => s.key === loop[key]) ? loop[key] : ''}
            onChange={e => setLoop({ ...loop, [key]: e.target.value })}><option value="" disabled>选择回合</option>
            {steps.map((s, i) => <option key={s.key} value={s.key}>{i + 1}. {s.name || '未命名回合'}</option>)}</select></label>)}</div>}
      </fieldset>
      {loop && !validLoop(loop, steps) && <p className="meeting-error">请选择顺序有效的循环范围和正整数轮数。</p>}
      <div className="meeting-tools"><button className="meeting-primary" disabled={write.busy || (loop != null && !validLoop(loop, steps)) || steps.some(s => s.intake === 'templates' && !s.templateIds.length)}><Save />{steps.length ? '发布计划' : '恢复自由推进'}</button></div>
      {write.error && <p role="alert" className="meeting-error">{write.error}</p>}
    </form></>
}

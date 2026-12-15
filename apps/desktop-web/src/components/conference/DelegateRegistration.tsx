import { useRef, useState } from 'react'
import { Download, FileUp } from 'lucide-react'
import { formatApiError, MunusApiError, type MunusClient } from '../../api/munusClient.ts'
import type { GroupResponse, WorkspaceResponse } from '../../api/types.ts'
import { MeetingDialog } from './MeetingDialog.tsx'
import { parseText, prepareRoster, readRoster, saveRoster, type Entry } from './delegateSheet.ts'
import type { Application } from '../../api/registration.ts'

export function DelegateRegistration({ client, workspace, groups, onRegistered, onClose, applications }: {
  applications?: Application[]
  client: MunusClient
  workspace: WorkspaceResponse
  groups: GroupResponse[] | null
  onRegistered: () => void
  onClose: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState('')
  const [placements, setPlacements] = useState(() => applications?.map(a => ['mun-' + a.id.slice(0, 8), '', '', '', '']))
  const [entries, setEntries] = useState<Entry[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [issues, setIssues] = useState<Record<string, readonly string[]>>({})
  const [validated, setValidated] = useState(false)
  const [done, setDone] = useState(false)
  const [showPasswords, setShowPasswords] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const invalid = Object.keys(issues).length

  async function run(task: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await task() }
    catch (err) { setError(formatApiError(err, '操作失败，请重试。')) }
    finally { setBusy(false) }
  }

  async function check(batch: Entry[], confirm: boolean) {
    setValidated(false)
    setIssues({})
    try {
      await client.registerDelegates(workspace.id, batch.map(item => item.row), confirm, applications?.map(a => a.id))
    } catch (err) {
      if (err instanceof MunusApiError && err.fieldErrors && Object.keys(err.fieldErrors).some(key => key.startsWith('rows['))) {
        setIssues(err.fieldErrors)
        return
      }
      throw err
    }
    if (confirm) {
      setSource('')
      setDone(true)
      onRegistered()
    } else setValidated(true)
  }

  function preview(file?: File) {
    void run(async () => {
      if (placements?.some(row => !row[0].trim())) throw new Error('请为每位报名人填写用户名。')
      const batch = prepareRoster(placements ? [['用户名', '席位', '席位简称', '职务', '用户组'], ...placements] :
        file ? await readRoster(file) : parseText(source), groups)
      applications?.forEach((a, i) => { batch[i].applicant = a.answers.find(x => !x.fileId && x.value)?.value || a.id })
      setEntries(batch)
      await check(batch, false)
    })
  }

  const close = () => done ? setDiscarding(!discarding) : onClose()
  return <MeetingDialog title={done ? `已注册 ${entries.length} 名代表` : '批量注册代表'} busy={busy} onClose={close}>
    <div className="delegate-import meeting-form">
      {discarding ? <>
        <p>已保存账号分发表吗？关闭后无法再查看这批初始密码。</p>
        <div className="delegate-actions">
          <button className="meeting-secondary" onClick={() => setDiscarding(false)}>返回分发表</button>
          <button className="meeting-primary" onClick={onClose}>确认关闭</button>
        </div>
      </> : !entries.length ? <>
        <p>为「{workspace.name}」创建普通账号并直接加入会议。每批最多 100 人，已有账号请通过邀请入会。</p>
        {placements && applications ? <div className="meeting-table-scroll">
          <table className="meeting-table signup-placements"><thead><tr><th>报名人</th>
            <th>用户名</th><th>席位</th><th>简称</th><th>职务</th>{groups && <th>用户组</th>}</tr></thead>
            <tbody>{applications.map((a, i) => {
              const change = (column: number, value: string) => setPlacements(placements.map((row, r) =>
                r === i ? row.map((cell, c) => c === column ? value : cell) : row))
              return <tr key={a.id}><td>{a.answers.find(x => !x.fileId && x.value)?.value || a.id}
                <small>{a.id.slice(0, 8)}</small></td>
                {['用户名', '席位', '简称', '职务'].map((label, c) => <td key={c}><input aria-label={label}
                  disabled={busy} value={placements[i][c]} onChange={e => change(c, e.target.value)} /></td>)}
                {groups && <td><select aria-label="用户组" disabled={busy} value={placements[i][4]} onChange={e => change(4, e.target.value)}>
                  <option value="">不分组</option>{groups.map(g => <option key={g.id}>{g.name}</option>)}</select></td>}
              </tr>
            })}</tbody></table></div> : <>
        <div className="delegate-actions">
          <input hidden type="file" ref={input} accept=".xlsx,.csv" onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) preview(file)
          }} />
          <button className="meeting-secondary" disabled={busy} onClick={() => input.current?.click()}><FileUp />选择 Excel 或 CSV</button>
          <button className="meeting-text-button" disabled={busy} onClick={() => void run(() => saveRoster([], !!groups))}>
            <Download size={16} />下载模板</button>
        </div>
        <label>或从表格粘贴名单（含表头）
          <textarea rows={7} value={source} disabled={busy} spellCheck={false} autoComplete="off"
            placeholder={'用户名\t席位\t席位简称\t职务\nFR01\t法兰西共和国\t法国\t常驻代表'}
            onChange={e => setSource(e.target.value)} />
        </label>
        <p className="meeting-muted">必填列为「用户名」。可选列有初始密码、席位、席位简称、职务{groups && '、用户组'}。
          初始密码留空时自动生成，代表首次登录时须更换密码。</p>
        {groups && <p className="meeting-muted">每行可填一个已有用户组。{groups.length ? `本会已有：${groups.map(g => g.name).join('、')}。` : '本会还没有用户组，请留空。'}</p>}
        </>}
        <button className="meeting-primary" disabled={busy || (!placements && !source.trim())} onClick={() => preview()}>
          {busy ? '处理中…' : '预览名单'}</button>
      </> : <>
        {done ? <p role="status">代表已加入「{workspace.name}」。请保存分发表并单独发送各自的账号和初始密码，关闭后无法再次查看。</p>
          : <p>准备为「{workspace.name}」注册 {entries.length} 名代表，其中 {entries.filter(e => e.generated).length} 人使用自动生成的密码。</p>}
        {invalid > 0 && <p className="meeting-error" role="alert">有 {invalid} 行需要修改，尚未注册任何账号。</p>}
        <div className="meeting-table-scroll">
          <table className="meeting-table"><thead><tr>
            <th>{placements ? '报名人' : '行'}</th><th>用户名</th><th>初始密码</th><th>席位</th><th>简称</th><th>职务</th>{groups && <th>用户组</th>}
          </tr></thead><tbody>{entries.map(({ line, row, group, generated }, index) => {
            const problems = issues[`rows[${index}]`]
            return <tr key={line}><td>{entries[index].applicant ?? line}</td>
              <td>{row.username || '—'}{problems && <div className="meeting-error">{problems.join(' ')}</div>}</td>
              <td>{showPasswords ? <code>{row.password}</code> : generated ? '自动生成' : '已填写'}</td>
              <td>{row.representation || '—'}</td><td>{row.seatShortName || '—'}</td><td>{row.roleName || '—'}</td>
              {groups && <td>{group || '—'}</td>}</tr>
          })}</tbody></table>
        </div>
        <div className="delegate-actions">
          {!done && <button className="meeting-secondary" disabled={busy} onClick={() => {
            setEntries([]); setIssues({}); setError(''); setShowPasswords(false)
          }}>{placements ? '修改名单' : '重新导入'}</button>}
          {done && <label className="meeting-check"><input type="checkbox" checked={showPasswords}
            onChange={e => setShowPasswords(e.target.checked)} />显示初始密码</label>}
          {!invalid && <button className={done ? 'meeting-primary' : 'meeting-secondary'} disabled={busy}
            onClick={() => void run(() => saveRoster(entries, !!groups))}><Download />保存账号分发表</button>}
          {done ? <button className="meeting-secondary" disabled={busy} onClick={close}>完成</button> :
            <button className="meeting-primary" disabled={busy || !!invalid}
              onClick={() => void run(() => check(entries, validated))}>
              {busy ? '处理中…' : validated ? `确认注册 ${entries.length} 人` : '重新校验'}</button>}
        </div>
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </MeetingDialog>
}

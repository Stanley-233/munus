import type { ReactNode } from 'react'
import { Inbox, RotateCw } from 'lucide-react'
import type { Round } from '../../api/conference.ts'

export function ReadState({ error, retry }: { error?: string; retry: () => void }) {
  return error ? <p role="alert" className="meeting-error">{error} <button type="button" className="meeting-text-button" onClick={retry}>重试</button></p>
    : <p role="status" className="meeting-muted">正在读取…</p>
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="meeting-empty"><Inbox size={24} strokeWidth={1.4} /><span>{children}</span></div>
}
export function Refresh({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="meeting-icon-button" title="刷新" aria-label="刷新" disabled={disabled} onClick={onClick}><RotateCw size={16} /></button>
}
export function RoundField({ rounds }: { rounds: Round[] }) {
  return <label>关联会期<select name="roundId" defaultValue=""><option value="">整场会议</option>
    {rounds.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
}

export interface SimulationDate {
  era: 'BCE' | 'CE'
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

export type TimelineAction = 'setTime' | 'setRate' | 'pause' | 'resume'
export interface TimelineChange {
  expectedVersion: number
  action: TimelineAction
  time?: SimulationDate
  rate?: number
}
export interface TimeAnchor {
  version: number
  realAtMs: number
  simulationAtMs: number
  rate: number
  action: TimelineAction
}
export interface TimelineState {
  version: number
  serverNowMs: number
  anchor: TimeAnchor | null
  simulationTime: SimulationDate | null
}
export interface AnchorPage { items: TimeAnchor[]; nextBeforeVersion: number | null }

export function simulationDate(ms: number): SimulationDate {
  const d = new Date(ms)
  const year = d.getUTCFullYear()
  return { era: year <= 0 ? 'BCE' : 'CE', year: year <= 0 ? 1 - year : year, month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds() }
}

export const simulationDay = (d: SimulationDate) => (d.era === 'BCE' ? '公元前 ' : '公元 ') + d.year + ' 年 ' + d.month + ' 月 ' + d.day + ' 日'
export const simulationHms = (d: SimulationDate) => [d.hour, d.minute, d.second].map(v => String(v).padStart(2, '0')).join(':')
export function simulationStamp(ms: number | null) {
  if (ms == null) return null
  const date = simulationDate(ms)
  return '模拟时间 ' + simulationDay(date) + ' ' + simulationHms(date)
}

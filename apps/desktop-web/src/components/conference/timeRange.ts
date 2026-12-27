export interface TimeRange {
  from: string
  to: string
}

export const emptyTimeRange: TimeRange = { from: '', to: '' }

export function hasTimeRange(range: TimeRange): boolean {
  return Boolean(range.from || range.to)
}

export function parseLocalInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return null
  const ms = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    0,
    0,
  ).getTime()
  return Number.isNaN(ms) ? null : ms
}

export function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function applyTimeRange(params: URLSearchParams, range: TimeRange): void {
  const fromMs = parseLocalInput(range.from)
  const toMs = parseLocalInput(range.to)
  if (fromMs !== null) params.set('from', String(fromMs))
  // datetime-local has minute precision; include the full selected end minute.
  if (toMs !== null) params.set('to', String(toMs + 59_999))
}

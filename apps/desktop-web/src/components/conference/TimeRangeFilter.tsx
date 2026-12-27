import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Calendar, X } from 'lucide-react'
import { emptyTimeRange, hasTimeRange, parseLocalInput, toLocalInput, type TimeRange } from './timeRange.ts'

function formatCompact(value: string, currentYear: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return value
  const [, year, month, day, hour, minute] = match
  const prefix = Number(year) === currentYear ? `${month}/${day}` : `${year}/${month}/${day}`
  return `${prefix} ${hour}:${minute}`
}

function describeRange(range: TimeRange): string {
  const currentYear = new Date().getFullYear()
  if (range.from && range.to) {
    const sameDay = range.from.slice(0, 10) === range.to.slice(0, 10)
    const start = formatCompact(range.from, currentYear)
    const end = sameDay ? range.to.slice(11, 16) : formatCompact(range.to, currentYear)
    return `${start} – ${end}`
  }
  if (range.from) return `${formatCompact(range.from, currentYear)} 起`
  if (range.to) return `${formatCompact(range.to, currentYear)} 止`
  return '全部时间'
}

function buildPreset(kind: '30m' | '1h' | '6h' | 'today' | '7d'): TimeRange {
  const now = new Date()
  if (kind === '30m') return { from: toLocalInput(new Date(now.getTime() - 30 * 60_000)), to: '' }
  if (kind === '1h') return { from: toLocalInput(new Date(now.getTime() - 60 * 60_000)), to: '' }
  if (kind === '6h') return { from: toLocalInput(new Date(now.getTime() - 6 * 60 * 60_000)), to: '' }
  if (kind === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0)
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59)
    return { from: toLocalInput(start), to: toLocalInput(end) }
  }
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0)
  return { from: toLocalInput(weekStart), to: '' }
}

const presets: { id: '30m' | '1h' | '6h' | 'today' | '7d'; label: string }[] = [
  { id: '30m', label: '最近 30 分钟' },
  { id: '1h', label: '最近 1 小时' },
  { id: '6h', label: '最近 6 小时' },
  { id: 'today', label: '今天' },
  { id: '7d', label: '最近 7 天' },
]

export function TimeRangeFilter({
  value,
  onChange,
  label = '按时间筛选',
}: {
  value: TimeRange
  onChange: (next: TimeRange) => void
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<TimeRange>(value)
  const rootRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useLayoutEffect(() => {
    const el = popoverRef.current
    if (!open || !el) return
    el.dataset.align = 'start'
    if (el.getBoundingClientRect().right > window.innerWidth - 12) {
      el.dataset.align = 'end'
    }
  }, [open])

  const draftFromMs = parseLocalInput(draft.from)
  const draftToMs = parseLocalInput(draft.to)
  const invalid = draftFromMs !== null && draftToMs !== null && draftFromMs > draftToMs + 59_999
  const active = hasTimeRange(value)

  const toggle = () => {
    if (!open) {
      setDraft(value)
      setOpen(true)
    } else {
      setOpen(false)
    }
  }

  const apply = (next: TimeRange) => {
    onChange(next)
    setOpen(false)
  }

  return (
    <div ref={rootRef} className="meeting-time-filter">
      <div className={`meeting-time-trigger${active ? ' is-active' : ''}`}>
        <button
          type="button"
          className="meeting-time-button"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={toggle}
        >
          <Calendar size={15} aria-hidden="true" />
          <span>{describeRange(value)}</span>
        </button>
        {active && (
          <button
            type="button"
            className="meeting-time-clear"
            aria-label="清除时间筛选"
            title="清除时间筛选"
            onClick={() => apply(emptyTimeRange)}
          >
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      {open && (
        <div
          ref={popoverRef}
          className="meeting-time-popover"
          role="dialog"
          aria-label={label}
        >
          <div className="meeting-time-presets">
            {presets.map(preset => (
              <button
                key={preset.id}
                type="button"
                className="meeting-time-preset"
                onClick={() => apply(buildPreset(preset.id))}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="meeting-time-fields">
            <label>
              <span>开始时间</span>
              <input
                type="datetime-local"
                value={draft.from}
                max={draft.to || undefined}
                onChange={e => setDraft(prev => ({ ...prev, from: e.target.value }))}
              />
            </label>
            <label>
              <span>结束时间</span>
              <input
                type="datetime-local"
                value={draft.to}
                min={draft.from || undefined}
                onChange={e => setDraft(prev => ({ ...prev, to: e.target.value }))}
              />
            </label>
          </div>

          {invalid && (
            <p className="meeting-error meeting-time-error" role="alert">
              开始时间不能晚于结束时间
            </p>
          )}

          <div className="meeting-time-actions">
            <button
              type="button"
              className="meeting-text-button"
              onClick={() => apply(emptyTimeRange)}
            >
              清空
            </button>
            <button
              type="button"
              className="meeting-primary"
              disabled={invalid}
              onClick={() => apply(draft)}
            >
              应用
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

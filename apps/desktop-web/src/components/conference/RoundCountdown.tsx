import { useEffect, useState } from 'react'
import type { RoundSample } from './roundData.ts'

export function RoundCountdown({ state }: { state: RoundSample }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (state.deadlineMs == null) return
    const timer = window.setInterval(() => setNow(performance.now()), 250)
    return () => window.clearInterval(timer)
  }, [state.deadlineMs])
  const remaining = state.deadlineMs == null ? state.remainingMs :
    state.deadlineMs - state.serverNowMs - Math.max(0, now - state.receivedAt)
  if (remaining == null) return null
  const seconds = Math.ceil(Math.max(0, remaining) / 1000)
  return <span className="round-countdown" role="timer" aria-label="回合剩余时间">
    {state.status === 'paused' ? '暂停于 ' : '剩余 '}{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
}

import { useEffect, useEffectEvent, useState, type FormEvent } from 'react'
import { formatApiError, type MunusClient } from '../../api/munusClient.ts'

export type ConferenceApi = ReturnType<MunusClient['conference']>
export const dateTime = (value: number) => new Date(value).toLocaleString('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

export function useConferenceQuery<T>(key: string, fetchData: (signal: AbortSignal) => Promise<T>) {
  const read = useEffectEvent(fetchData)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>()
  const request = key + ':' + revision
  useEffect(() => {
    const controller = new AbortController()
    read(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ key: request, data })
    }).catch(err => {
      if (!controller.signal.aborted) setResult({ key: request, error: formatApiError(err, '读取失败，请重试。') })
    })
    return () => controller.abort()
  }, [request])
  return { ...(result?.key === request ? result : {}), refresh: () => setRevision(x => x + 1) }
}

export function useWrite() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (operation: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setError('')
    try { await operation() } catch (err) { setError(formatApiError(err, '操作失败，请重试。')) }
    finally { setBusy(false) }
  }
  return { busy, error, run }
}
export function formValues(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  const fields = new FormData(event.currentTarget)
  return (key: string) => String(fields.get(key) ?? '').trim()
}

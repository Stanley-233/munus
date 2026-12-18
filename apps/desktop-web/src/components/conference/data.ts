import { createContext, useContext, useEffect, useEffectEvent, useState, type FormEvent } from 'react'
import { formatApiError, type MunusClient } from '../../api/munusClient.ts'
import type { FieldValues, TemplateDefinition, TemplateField } from '../../api/conference.ts'
import type { SeatDetails } from '../../api/types.ts'

// A numeric field in an older template keeps its original literal "field" prefix.
export function canonicalTitlePattern(pattern: string, fields: TemplateField[]) {
  return pattern.replace(/field\{([0-9]+)\}/g, (match, number: string) =>
    fields.some(f => f.key === number) ? match : '{field' + number + '}')
}

export type TitleSeat = Pick<SeatDetails, 'representation' | 'seatShortName'> & { username?: string }

export function titlePreview(definition: TemplateDefinition, values: FieldValues, seat: TitleSeat | undefined, round: string) {
  const name = seat?.representation ?? seat?.username ?? ''
  const tokens = new Map<string, string | string[]>([['席位', name], ['席位简称', seat?.seatShortName ?? name], ['会期', round]])
  // Published versions can contain a custom field that predates a system token of the same name.
  for (const field of definition.fields) {
    tokens.set(field.key, Object.hasOwn(values, field.key) ? values[field.key] : '')
  }
  return canonicalTitlePattern(definition.titlePattern ?? '', definition.fields).replace(/\{([^{}]+)\}/g, (_, key: string) => {
    const value = tokens.get(key)
    return Array.isArray(value) ? value.join('、') : (value ?? '').trim()
  }).trim()
}

export type ConferenceApi = ReturnType<MunusClient['conference']>
export const AttachmentsEnabled = createContext(false)

export function useAttachments(api: ConferenceApi, kind: 'messages' | 'instructions', id: string, revision?: number) {
  const enabled = useContext(AttachmentsEnabled)
  return useConferenceQuery([enabled, kind, id, revision].join('/'), signal =>
    enabled && (kind === 'messages' || revision) ? api.attachments(kind, id, signal) : Promise.resolve([]))
}

export const dateTime = (value: number) => new Date(value).toLocaleString('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

export function useConferenceQuery<T>(key: string, fetchData: (signal: AbortSignal) => Promise<T>, pollMs?: number, change?: string | number) {
  const read = useEffectEvent(fetchData)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>()
  const request = key + ':' + revision
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const data = await read(controller.signal)
        if (!controller.signal.aborted) setResult({ key: request, data })
      } catch (err) {
        if (!controller.signal.aborted) setResult({ key: request, error: formatApiError(err, '读取失败，请重试。') })
      } finally {
        if (pollMs && !controller.signal.aborted) timer = setTimeout(load, pollMs)
      }
    }
    void load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [request, pollMs, change])
  return { ...(result?.key === request ? result : {}), refresh: () => setRevision(x => x + 1) }
}

export function useSubmissionSwitch(api: ConferenceApi) {
  return useConferenceQuery('submission-switch', api.submissionSwitch, 5000)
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

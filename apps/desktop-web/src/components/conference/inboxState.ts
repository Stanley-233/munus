import { createContext, useContext } from 'react'

export const InboxContext = createContext({ unread: 0, messagesChange: '', timelineChange: '', roundChange: '', connected: false })
export const useInbox = () => useContext(InboxContext)

export interface InboxSnapshot {
  delivered: number
  revoked: number
  unread: number
  directDelivered: number
  latestDirectId: string | null
  timelineVersion: number
  roundVersion: number
}

// The conference server emits a single JSON data line per frame and comment-only heartbeats.
export async function readInboxStream(response: Response, receive: (snapshot: InboxSnapshot) => void) {
  if (!response.body || !response.headers.get('Content-Type')?.startsWith('text/event-stream'))
    throw new Error('会议收件连接未就绪')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      pending += value
      let end = pending.indexOf('\n')
      while (end >= 0) {
        const line = pending.slice(0, end)
        pending = pending.slice(end + 1)
        if (line.startsWith('data:')) receive(JSON.parse(line.slice(5)) as InboxSnapshot)
        end = pending.indexOf('\n')
      }
    }
  } finally { await reader.cancel(); reader.releaseLock() }
}

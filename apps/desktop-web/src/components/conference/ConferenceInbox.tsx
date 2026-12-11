import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Mail, X } from 'lucide-react'
import { MunusApiError, type MunusClient } from '../../api/munusClient.ts'
import { publishInboxCount } from '../../dsh/conferenceBridge.ts'
import { InboxContext, readInboxStream, type InboxSnapshot } from './inboxState.ts'
import { MessageReader } from './Messages.tsx'

function InboxNotice({ open, dismiss }: { open: () => void; dismiss: () => void }) {
  const [host, setHost] = useState<HTMLElement>(document.body)
  useLayoutEffect(() => {
    // A native modal makes the rest of the document inert. Keep the notice usable over an open draft.
    const update = () => setHost(document.activeElement?.closest<HTMLDialogElement>('dialog:modal') ??
      Array.from(document.querySelectorAll<HTMLDialogElement>('dialog:modal')).at(-1) ?? document.body)
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
    return () => observer.disconnect()
  }, [])
  return createPortal(<aside className="meeting-inbox-notice" aria-label="收件提醒">
    <span role="status"><Mail size={16} aria-hidden="true" />收到新的非对称消息</span>
    <button type="button" onClick={open}>查看</button>
    <button type="button" aria-label="关闭提醒" onClick={dismiss}><X size={15} /></button>
  </aside>, host)
}

export function ConferenceInbox({ client, workspaceId, userId, onForbidden, children }: {
  client: MunusClient; workspaceId: string | null; userId: string; onForbidden: () => void; children: ReactNode
}) {
  const api = useMemo(() => workspaceId ? client.conference(workspaceId) : null, [client, workspaceId])
  const [state, setState] = useState<InboxSnapshot>()
  const [connected, setConnected] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const forbidden = useEffectEvent(onForbidden)
  useEffect(() => {
    if (!api) return
    const events = api.events
    const controller = new AbortController()
    let retry: ReturnType<typeof setTimeout>
    let previous: InboxSnapshot | undefined
    let delay = 500
    async function connect() {
      try {
        const response = await events(controller.signal)
        await readInboxStream(response, next => {
          if (controller.signal.aborted) return
          if (previous && next.directDelivered > previous.directDelivered && next.latestDirectId !== previous.latestDirectId)
            setNotice(next.latestDirectId)
          else setNotice(id => id === next.latestDirectId ? id : null)
          previous = next
          setState(next)
          setConnected(true)
          delay = 500
        })
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof MunusApiError && (error.status === 401 || error.status === 403)) {
          setState(undefined); setNotice(null); setOpened(null); setConnected(false)
          if (error.status === 403) forbidden()
          return
        }
      }
      if (!controller.signal.aborted) {
        setConnected(false)
        retry = setTimeout(connect, delay)
        delay = Math.min(15000, delay * 2)
      }
    }
    void connect()
    return () => { controller.abort(); clearTimeout(retry) }
  }, [api])

  const unread = state?.unread ?? 0
  useLayoutEffect(() => {
    if (!workspaceId) return
    publishInboxCount(workspaceId, unread)
    return () => publishInboxCount(workspaceId, 0)
  }, [workspaceId, unread])
  const value = {
    unread, connected, messagesChange: [state?.delivered, state?.revoked, unread, connected].join('/'),
    roundChange: [state?.roundVersion, connected].join('/'),
    timelineChange: [state?.timelineVersion, connected].join('/'),
  }
  return <InboxContext.Provider value={value}>{children}
    {api && notice && <InboxNotice open={() => { setOpened(notice); setNotice(null) }} dismiss={() => setNotice(null)} />}
    {api && opened && <MessageReader api={api} id={opened} userId={userId} canPublish={false}
      onClose={() => setOpened(null)} onRevoked={() => setOpened(null)} />}
  </InboxContext.Provider>
}

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Mail, X } from 'lucide-react'
import { MunusApiError, type MunusClient } from '../../api/munusClient.ts'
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

interface ScopedInboxState {
  scopeKey: string
  snapshot?: InboxSnapshot
  connected: boolean
  notice: string | null
  opened: string | null
}

export function ConferenceInbox({ client, workspaceId, userId, onForbidden, children }: {
  client: MunusClient; workspaceId: string | null; userId: string | null; onForbidden: () => void; children: ReactNode
}) {
  const scopeKey = userId && workspaceId ? `${userId}/${workspaceId}` : null
  const api = useMemo(() => (userId && workspaceId) ? client.conference(workspaceId) : null, [client, userId, workspaceId])
  const [scoped, setScoped] = useState<ScopedInboxState | null>(null)
  const forbidden = useEffectEvent(onForbidden)

  useEffect(() => {
    if (!api || !scopeKey) return
    const activeScope = scopeKey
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
          const hasNewDirect = Boolean(
            previous && next.directDelivered > previous.directDelivered && next.latestDirectId !== previous.latestDirectId,
          )
          previous = next
          setScoped(prev => {
            const current = prev?.scopeKey === activeScope
              ? prev
              : { scopeKey: activeScope, connected: false, notice: null, opened: null }
            const notice = hasNewDirect
              ? next.latestDirectId
              : current.notice === next.latestDirectId ? current.notice : null
            return { ...current, snapshot: next, connected: true, notice }
          })
          delay = 500
        })
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof MunusApiError && (error.status === 401 || error.status === 403)) {
          setScoped(prev => prev?.scopeKey === activeScope ? null : prev)
          if (error.status === 403) forbidden()
          return
        }
      }
      if (!controller.signal.aborted) {
        setScoped(prev => prev?.scopeKey === activeScope ? { ...prev, connected: false } : prev)
        retry = setTimeout(connect, delay)
        delay = Math.min(15000, delay * 2)
      }
    }
    void connect()
    return () => { controller.abort(); clearTimeout(retry) }
  }, [api, scopeKey])

  const active = scopeKey && scoped?.scopeKey === scopeKey ? scoped : null
  const state = active?.snapshot
  const connected = active?.connected ?? false
  const notice = active?.notice ?? null
  const opened = active?.opened ?? null

  const unread = state?.unread ?? 0
  const value = {
    unread, connected, messagesChange: [state?.delivered, state?.revoked, unread, connected].join('/'),
    roundChange: [state?.roundVersion, connected].join('/'),
    timelineChange: [state?.timelineVersion, connected].join('/'),
  }
  return <InboxContext.Provider value={value}>{children}
    {api && userId && scopeKey && notice && (
      <InboxNotice
        open={() => setScoped(prev => prev?.scopeKey === scopeKey ? { ...prev, opened: notice, notice: null } : prev)}
        dismiss={() => setScoped(prev => prev?.scopeKey === scopeKey ? { ...prev, notice: null } : prev)}
      />
    )}
    {api && userId && scopeKey && opened && (
      <MessageReader
        api={api}
        id={opened}
        userId={userId}
        canPublish={false}
        onClose={() => setScoped(prev => prev?.scopeKey === scopeKey ? { ...prev, opened: null } : prev)}
        onRevoked={() => setScoped(prev => prev?.scopeKey === scopeKey ? { ...prev, opened: null } : prev)}
      />
    )}
  </InboxContext.Provider>
}

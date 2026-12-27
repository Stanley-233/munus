import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { formatApiError, MunusClient } from './api/munusClient.ts'
import type {
  AccountResponse,
  JoinedWorkspaceResponse,
  SessionResponse,
  WorkspaceAccessResponse,
  WorkspaceResponse,
} from './api/types.ts'
import { AuthScreen } from './components/AuthScreen.tsx'
import DesktopPluginsModal from './components/DesktopPluginsModal.tsx'
import ServerSettings from './components/ServerSettings.tsx'
import { WorkbenchShell } from './components/WorkbenchShell.tsx'
import { ConferenceInbox } from './components/conference/ConferenceInbox.tsx'
import { AttachmentsEnabled } from './components/conference/data.ts'
import { publishConference } from './dsh/conferenceBridge.ts'
import { bindInstructionTools } from './dsh/instructionTools.ts'

const MAX_TIMEOUT_MS = 2_000_000_000
const INITIAL_RESTORE_TIMEOUT_MS = 5000

function readInviteTokenFromLocation(): string {
  const params = new URLSearchParams(window.location.search)
  return (params.get('invite') ?? params.get('invitation') ?? params.get('token') ?? '').trim()
}

function clearInviteQueryParam(): void {
  const url = new URL(window.location.href)
  const keys = ['invite', 'invitation', 'token']
  if (!keys.some((key) => url.searchParams.has(key)) && url.searchParams.get('view') !== 'conference') return
  for (const key of keys) {
    url.searchParams.delete(key)
  }
  if (url.searchParams.get('view') === 'conference') url.searchParams.delete('view')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

export type Surface = 'chat' | 'conference' | 'plugin'

export default function OnlineWorkspace({ dshEnabled }: { dshEnabled: boolean }) {
  const client = useMemo(() => MunusClient.forWindow(), [])
  const [pendingInviteToken, setPendingInviteToken] = useState<string>(() => readInviteTokenFromLocation())
  const [requestedConference, setRequestedConference] = useState(
    () => new URLSearchParams(window.location.search).get('view') === 'conference',
  )
  const mayRestoreOnStartup = client.mayRestoreSession
  const [restoring, setRestoring] = useState(() => mayRestoreOnStartup)
  const [surface, setSurfaceState] = useState<Surface>(() =>
    mayRestoreOnStartup || !dshEnabled ? 'conference' : 'chat',
  )
  const [chatMounted, setChatMounted] = useState(() => dshEnabled && !mayRestoreOnStartup)
  const userSelectedSurface = useRef(false)
  const surfaceRef = useRef<Surface>(surface)
  useEffect(() => {
    surfaceRef.current = surface
  }, [surface])

  const [authOpen, setAuthOpen] = useState(() => !mayRestoreOnStartup && (Boolean(pendingInviteToken) || requestedConference))
  const [serverSettingsOpen, setServerSettingsOpen] = useState(false)
  const [desktopPluginsOpen, setDesktopPluginsOpen] = useState(false)
  const [expiresAt, setExpiresAt] = useState<string | null>(null)
  const accessRequest = useRef(0)

  const [user, setUser] = useState<AccountResponse | null>(null)
  const [workspaces, setWorkspaces] = useState<WorkspaceResponse[]>([])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null)
  const [accessRecord, setAccessRecord] = useState<{ id: string; access: WorkspaceAccessResponse } | null>(null)
  const activeAccess = accessRecord && accessRecord.id === activeWorkspaceId ? accessRecord.access : null
  const [accessLoading, setAccessLoading] = useState(false)
  const [sessionNotice, setSessionNotice] = useState<string | null>(null)
  const [workspaceBanner, setWorkspaceBanner] = useState<string | null>(null)

  const selectSurface = useCallback(
    (next: Surface, fromUser = true) => {
      if (fromUser) userSelectedSurface.current = true
      const resolved: Surface = next === 'chat' && !dshEnabled ? 'conference' : next
      setSurfaceState(resolved)
      if (resolved === 'chat' && dshEnabled) setChatMounted(true)
    },
    [dshEnabled],
  )

  const clearAuthenticatedState = useCallback(
    (notice: string | null) => {
      const wasInConference = surfaceRef.current === 'conference'
      const wasInPlugin = surfaceRef.current === 'plugin'
      client.setSession(null)
      accessRequest.current++
      setExpiresAt(null)
      setUser(null)
      setWorkspaces([])
      setActiveWorkspaceId(null)
      setAccessRecord(null)
      setAccessLoading(false)
      setWorkspaceBanner(null)
      setSessionNotice(notice)
      setAuthOpen(Boolean(notice) && (wasInConference || !dshEnabled))
      if (wasInPlugin) return
      if (dshEnabled) {
        setSurfaceState('chat')
        setChatMounted(true)
      } else {
        setSurfaceState('conference')
      }
    },
    [client, dshEnabled],
  )

  useEffect(() => {
    clearInviteQueryParam()
  }, [])

  // Session lifetimes can exceed 24.85 days (32-bit signed setTimeout limit), so chunk waits.
  useEffect(() => {
    if (!expiresAt) return
    const targetMs = Date.parse(expiresAt)
    if (Number.isNaN(targetMs)) return
    let timer: number | undefined
    const schedule = () => {
      const remaining = targetMs - Date.now()
      if (remaining <= 0) {
        clearAuthenticatedState('登录已过期，请重新登录。')
        return
      }
      timer = window.setTimeout(schedule, Math.min(remaining, MAX_TIMEOUT_MS))
    }
    schedule()
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [expiresAt, clearAuthenticatedState])

  const workspace = workspaces.find(ws => ws.id === activeWorkspaceId)
  useLayoutEffect(() => {
    if (user && workspace && activeAccess)
      return bindInstructionTools(client, workspace.id, workspace.name, user.username)
  }, [client, user, workspace, activeAccess])
  useLayoutEffect(() => {
    publishConference(user ? {
      username: user.username,
      workspace: workspace && activeAccess ? {
        id: workspace.id, name: workspace.name,
        role: activeAccess.isOwner ? '所有者' : activeAccess.isPermissionAdministrator ? '权限管理员' : '成员',
      } : null,
    } : null)
  }, [user, workspace, activeAccess])
  useLayoutEffect(() => () => publishConference(null), [])

  useEffect(() => {
    client.setUnauthorizedHandler(() => {
      clearAuthenticatedState('当前登录会话已过期或被撤销，请重新登录。')
    })
    return () => {
      client.setUnauthorizedHandler(undefined)
    }
  }, [clearAuthenticatedState, client])

  const loadWorkspaceContext = useCallback(
    async (preferredWorkspaceId?: string) => {
      const request = ++accessRequest.current
      const list = await client.listWorkspaces()
      if (request !== accessRequest.current) return
      setWorkspaces(list)

      const selected =
        (preferredWorkspaceId ? list.find((ws) => ws.id === preferredWorkspaceId) : undefined) ??
        list[0] ??
        null

      if (!selected) {
        client.rememberWorkspace(undefined)
        setActiveWorkspaceId(null)
        setAccessRecord(null)
        setAccessLoading(false)
        return
      }

      client.rememberWorkspace(selected.id)
      setActiveWorkspaceId(selected.id)
      setAccessLoading(true)
      try {
        const access = await client.getWorkspaceAccess(selected.id)
        if (request === accessRequest.current) setAccessRecord({ id: selected.id, access })
      } catch (error) {
        if (request === accessRequest.current) setAccessRecord(null)
        throw error
      } finally {
        if (request === accessRequest.current) setAccessLoading(false)
      }
    },
    [client],
  )

  const handleAuthenticated = useCallback(
    async (session: SessionResponse, source: 'login' | 'register' | 'resume', options?: { initial?: boolean }) => {
      client.setSession(session.accessToken)
      setSessionNotice(null)
      setWorkspaceBanner(null)
      setWorkspaces([])
      setAccessRecord(null)
      setActiveWorkspaceId(null)
      setUser(session.user)
      setExpiresAt(session.expiresAt)
      setAuthOpen(false)
      setRestoring(false)

      const shouldEnterConference =
        source === 'login' ||
        source === 'register' ||
        Boolean(pendingInviteToken) ||
        requestedConference ||
        (source === 'resume' && options?.initial && !userSelectedSurface.current)
      if (shouldEnterConference) {
        setSurfaceState('conference')
      }
      setRequestedConference(false)

      const loading = loadWorkspaceContext(client.preferredWorkspaceId)
      const request = accessRequest.current
      try {
        await loading
      } catch (err) {
        if (request === accessRequest.current) setWorkspaceBanner(formatApiError(err, '读取会议列表失败。'))
      }
    },
    [client, loadWorkspaceContext, pendingInviteToken, requestedConference],
  )

  const applyRestoredSession = useEffectEvent((session: SessionResponse, initial: boolean) =>
    handleAuthenticated(session, 'resume', { initial }),
  )
  const finishInitialRestoreWithoutSession = useEffectEvent(() => {
    setRestoring(false)
    if (!userSelectedSurface.current && dshEnabled) {
      setSurfaceState('chat')
      setChatMounted(true)
    }
    if (pendingInviteToken || requestedConference) {
      setAuthOpen(true)
    }
  })

  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    const restore = async (initial: boolean) => {
      if (pending || client.hasSession()) return
      pending = true
      let restored = false
      const signal = initial
        ? AbortSignal.any([controller.signal, AbortSignal.timeout(INITIAL_RESTORE_TIMEOUT_MS)])
        : controller.signal
      try {
        const session = await client.resumeSession(signal)
        if (session && !controller.signal.aborted) {
          restored = true
          await applyRestoredSession(session, initial)
        }
      } catch {
        // Keep the saved binding when the conference server is temporarily unavailable.
      } finally {
        pending = false
        if (initial && !restored && !controller.signal.aborted && !client.hasSession()) {
          finishInitialRestoreWithoutSession()
        }
      }
    }
    if (mayRestoreOnStartup) {
      void restore(true)
    }
    const retryRestore = () => { void restore(false) }
    window.addEventListener('online', retryRestore)
    window.addEventListener('focus', retryRestore)
    return () => {
      controller.abort()
      window.removeEventListener('online', retryRestore)
      window.removeEventListener('focus', retryRestore)
    }
  }, [client, mayRestoreOnStartup])

  const handleWorkspaceJoined = useCallback(
    async (workspace: JoinedWorkspaceResponse) => {
      setPendingInviteToken('')
      await loadWorkspaceContext(workspace.id)
      setWorkspaceBanner(null)
    },
    [loadWorkspaceContext],
  )

  const handleSelectWorkspace = useCallback(
    async (workspaceId: string) => {
      const request = ++accessRequest.current
      client.rememberWorkspace(workspaceId)
      setActiveWorkspaceId(workspaceId)
      setAccessRecord(null)
      setAccessLoading(true)
      setWorkspaceBanner(null)
      try {
        const access = await client.getWorkspaceAccess(workspaceId)
        if (request === accessRequest.current) setAccessRecord({ id: workspaceId, access })
      } catch (err) {
        if (request === accessRequest.current) setWorkspaceBanner(formatApiError(err, '读取工作区权限失败。'))
      } finally {
        if (request === accessRequest.current) setAccessLoading(false)
      }
    },
    [client],
  )

  const handleRefreshWorkspaces = useCallback(
    async (preferredWorkspaceId?: string) => {
      await loadWorkspaceContext(preferredWorkspaceId ?? activeWorkspaceId ?? undefined)
    },
    [activeWorkspaceId, loadWorkspaceContext],
  )

  const handleLogout = useCallback(() => {
    const revoke = client.logout()
    clearAuthenticatedState(null)
    void revoke.catch(() => { /* The local session is already closed. */ })
  }, [client, clearAuthenticatedState])

  const inboxWorkspace = user && activeAccess ? activeWorkspaceId : null

  return (
    <AttachmentsEnabled value={!!activeAccess?.enabledPlugins?.includes('attachments')}>
      <ConferenceInbox
        client={client}
        userId={user?.id ?? null}
        workspaceId={inboxWorkspace}
        onForbidden={() => {
          setAccessRecord(null)
          void handleRefreshWorkspaces().catch(err => setWorkspaceBanner(formatApiError(err, '刷新会议列表失败。')))
        }}
      >
        <WorkbenchShell
          dshEnabled={dshEnabled}
          surface={surface}
          onSelectSurface={next => selectSurface(next, true)}
          chatMounted={chatMounted}
          restoring={restoring}
          client={client}
          user={user}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          activeAccess={activeAccess}
          accessLoading={accessLoading}
          workspaceBanner={workspaceBanner}
          pendingInviteToken={pendingInviteToken}
          onOpenAuth={() => setAuthOpen(true)}
          onLogout={handleLogout}
          onOpenServerSettings={import.meta.env.PROD ? () => setServerSettingsOpen(true) : undefined}
          onOpenDesktopPlugins={() => setDesktopPluginsOpen(true)}
          onDismissBanner={() => setWorkspaceBanner(null)}
          onClearPendingInvite={() => setPendingInviteToken('')}
          onSelectWorkspace={handleSelectWorkspace}
          onRefreshWorkspaces={handleRefreshWorkspaces}
          onWorkspaceJoined={handleWorkspaceJoined}
          onRefreshAccess={handleRefreshWorkspaces}
        />
        {!user && authOpen && (
          <AuthScreen
            onClose={() => {
              setRequestedConference(false)
              setAuthOpen(false)
            }}
            client={client}
            sessionNotice={sessionNotice}
            pendingInviteToken={pendingInviteToken}
            onDismissPendingInvite={() => setPendingInviteToken('')}
            onAuthenticated={handleAuthenticated}
          />
        )}
        {import.meta.env.PROD && serverSettingsOpen && (
          <ServerSettings onClose={() => setServerSettingsOpen(false)} />
        )}
        {desktopPluginsOpen && (
          <DesktopPluginsModal onClose={() => setDesktopPluginsOpen(false)} />
        )}
      </ConferenceInbox>
    </AttachmentsEnabled>
  )
}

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
import { WorkbenchShell } from './components/WorkbenchShell.tsx'
import { ConferenceInbox } from './components/conference/ConferenceInbox.tsx'
import { accountEvent, adminEvent, conferenceEvent, getMeetingLayout, logoutEvent, publishConference, showMeetingContent } from './dsh/conferenceBridge.ts'
import { InstanceAdmin } from './components/InstanceAdmin.tsx'
import { bindInstructionTools } from './dsh/instructionTools.ts'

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

type Surface = 'chat' | 'conference' | 'admin'
function OnlineWorkspace({ surface, setSurface }: { surface: Surface; setSurface: (next: Surface) => void }) {
  const client = useMemo(() => MunusClient.forWindow(), [])
  const [pendingInviteToken, setPendingInviteToken] = useState<string>(() => readInviteTokenFromLocation())
  const [requestedConference, setRequestedConference] = useState(() => new URLSearchParams(window.location.search).get('view') === 'conference')
  const [authOpen, setAuthOpen] = useState(() => Boolean(pendingInviteToken) || requestedConference)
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

  const clearAuthenticatedState = useCallback(
    (notice: string | null) => {
      client.setSession(null)
      accessRequest.current++
      setAuthOpen(false)
      if (getMeetingLayout().content) showMeetingContent(false)
      setSurface('chat')
      setExpiresAt(null)
      setUser(null)
      setWorkspaces([])
      setActiveWorkspaceId(null)
      setAccessRecord(null)
      setAccessLoading(false)
      setWorkspaceBanner(null)
      setSessionNotice(notice)
    },
    [client, setSurface],
  )

  useEffect(() => {
    clearInviteQueryParam()
    const login = () => setAuthOpen(true)
    window.addEventListener(accountEvent, login)
    return () => window.removeEventListener(accountEvent, login)
  }, [])

  useEffect(() => {
    if (!expiresAt) return
    const timer = window.setTimeout(() => clearAuthenticatedState('登录已过期，请重新登录。'),
      Math.max(0, Date.parse(expiresAt) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [expiresAt, clearAuthenticatedState])

  const workspace = workspaces.find(ws => ws.id === activeWorkspaceId)
  useLayoutEffect(() => {
    if (user && workspace && activeAccess)
      return bindInstructionTools(client, workspace.id, workspace.name, user.username)
  }, [client, user, workspace, activeAccess])
  useLayoutEffect(() => {
    publishConference(user ? {
      username: user.username,
      isInstanceAdministrator: user.isInstanceAdministrator,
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
    async (session: SessionResponse, source: 'login' | 'register' | 'resume') => {
      client.setSession(session.accessToken)
      setSessionNotice(null)
      setWorkspaceBanner(null)
      setWorkspaces([])
      setAccessRecord(null)
      setActiveWorkspaceId(null)
      setUser(session.user)
      setExpiresAt(session.expiresAt)
      setAuthOpen(false)
      if (pendingInviteToken || requestedConference || source === 'register') setSurface('conference')
      setRequestedConference(false)
      const loading = loadWorkspaceContext(client.preferredWorkspaceId)
      const request = accessRequest.current
      try { await loading } catch (err) {
        if (request === accessRequest.current) setWorkspaceBanner(formatApiError(err, '读取会议列表失败。'))
      }
    },
    [client, loadWorkspaceContext, pendingInviteToken, requestedConference, setSurface],
  )

  const applyRestoredSession = useEffectEvent((session: SessionResponse) => handleAuthenticated(session, 'resume'))
  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    const restore = async () => {
      if (pending || client.hasSession()) return
      pending = true
      try {
        const session = await client.resumeSession(controller.signal)
        if (session && !controller.signal.aborted) await applyRestoredSession(session)
      } catch {
        // Keep the window binding when the conference server is temporarily unavailable.
      } finally { pending = false }
    }
    void restore()
    window.addEventListener('online', restore)
    window.addEventListener('focus', restore)
    window.addEventListener(accountEvent, restore)
    return () => {
      controller.abort()
      window.removeEventListener('online', restore)
      window.removeEventListener('focus', restore)
      window.removeEventListener(accountEvent, restore)
    }
  }, [client])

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

  useEffect(() => {
    if (!user) return
    const meeting = () => {
      setSurface('conference')
      void handleRefreshWorkspaces().catch(err => setWorkspaceBanner(formatApiError(err, '刷新会议列表失败。')))
    }
    const admin = () => setSurface('admin')
    const logout = () => {
      const revoke = client.logout()
      clearAuthenticatedState(null)
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('button.munus-account-action')?.focus())
      void revoke.catch(() => { /* The local session is already closed. */ })
    }
    window.addEventListener(logoutEvent, logout)
    window.addEventListener(conferenceEvent, meeting)
    if (user.isInstanceAdministrator) window.addEventListener(adminEvent, admin)
    return () => {
      window.removeEventListener(logoutEvent, logout)
      window.removeEventListener(conferenceEvent, meeting)
      window.removeEventListener(adminEvent, admin)
    }
  }, [user, setSurface, handleRefreshWorkspaces, client, clearAuthenticatedState])

  const back = (label: string) => {
    setSurface('chat')
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.focus())
  }
  if (!user) {
    if (!authOpen) return null
    return (
      <AuthScreen
        onClose={() => { setRequestedConference(false); setAuthOpen(false) }}
        client={client}
        sessionNotice={sessionNotice}
        pendingInviteToken={pendingInviteToken}
        onDismissPendingInvite={() => setPendingInviteToken('')}
        onAuthenticated={handleAuthenticated}
      />
    )
  }
  const inboxWorkspace = activeAccess ? activeWorkspaceId : null
  return <ConferenceInbox key={user.id + '/' + inboxWorkspace} client={client} userId={user.id} workspaceId={inboxWorkspace}
    onForbidden={() => { setAccessRecord(null); void handleRefreshWorkspaces().catch(err => setWorkspaceBanner(formatApiError(err, '刷新会议列表失败。'))) }}>
    {surface === 'admin' && user.isInstanceAdministrator && <InstanceAdmin client={client} user={user} onBack={() => {
      back('系统管理')
      void handleRefreshWorkspaces().catch(err => setWorkspaceBanner(formatApiError(err, '刷新会议列表失败。')))
    }} />}
    {surface === 'conference' && <WorkbenchShell
      onClose={() => {
        if (getMeetingLayout().content) showMeetingContent(false)
        back('会议工作台')
      }}
      client={client}
      user={user}
      workspaces={workspaces}
      activeWorkspaceId={activeWorkspaceId}
      activeAccess={activeAccess}
      accessLoading={accessLoading}
      workspaceBanner={workspaceBanner}
      pendingInviteToken={pendingInviteToken}
      onDismissBanner={() => setWorkspaceBanner(null)}
      onClearPendingInvite={() => setPendingInviteToken('')}
      onSelectWorkspace={handleSelectWorkspace}
      onRefreshWorkspaces={handleRefreshWorkspaces}
      onWorkspaceJoined={handleWorkspaceJoined}
      onRefreshAccess={handleRefreshWorkspaces}
    />}
  </ConferenceInbox>
}

export default OnlineWorkspace

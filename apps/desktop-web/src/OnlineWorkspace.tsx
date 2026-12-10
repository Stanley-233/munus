import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { accountEvent, publishConference } from './dsh/conferenceBridge.ts'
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

function OnlineWorkspace() {
  const client = useMemo(() => new MunusClient(), [])
  const [pendingInviteToken, setPendingInviteToken] = useState<string>(() => readInviteTokenFromLocation())
  const [open, setOpen] = useState(() => Boolean(pendingInviteToken) ||
    new URLSearchParams(window.location.search).get('view') === 'conference')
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
      setOpen(false)
      setExpiresAt(null)
      setUser(null)
      setWorkspaces([])
      setActiveWorkspaceId(null)
      setAccessRecord(null)
      setAccessLoading(false)
      setWorkspaceBanner(null)
      setSessionNotice(notice)
    },
    [client],
  )

  useEffect(() => {
    clearInviteQueryParam()
    const toggle = () => setOpen(value => !value)
    window.addEventListener(accountEvent, toggle)
    return () => window.removeEventListener(accountEvent, toggle)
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
        setActiveWorkspaceId(null)
        setAccessRecord(null)
        setAccessLoading(false)
        return
      }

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
    async (session: SessionResponse, source: 'login' | 'register') => {
      client.setSession(session.accessToken)
      setSessionNotice(null)
      setWorkspaceBanner(
        source === 'register'
          ? '账号注册成功，已进入工作台。可随时通过邀请加入一个或多个工作区。'
          : null,
      )
      try {
        await loadWorkspaceContext()
        setUser(session.user)
        setExpiresAt(session.expiresAt)
        setOpen(Boolean(pendingInviteToken) || source === 'register')
      } catch (err) {
        client.setSession(null)
        throw err
      }
    },
    [client, loadWorkspaceContext, pendingInviteToken],
  )

  const handleWorkspaceJoined = useCallback(
    async (workspace: JoinedWorkspaceResponse) => {
      setPendingInviteToken('')
      await loadWorkspaceContext(workspace.id)
      setWorkspaceBanner(`已加入工作区「${workspace.name}」。`)
    },
    [loadWorkspaceContext],
  )

  const handleSelectWorkspace = useCallback(
    async (workspaceId: string) => {
      const request = ++accessRequest.current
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

  const handleLogout = useCallback(async () => {
    const revoke = client.logout()
    clearAuthenticatedState(null)
    try {
      await revoke
    } catch { /* The local session is already closed. */ }
  }, [clearAuthenticatedState, client])

  if (!open) return null
  if (!user) {
    return (
      <AuthScreen
        onClose={() => setOpen(false)}
        client={client}
        sessionNotice={sessionNotice}
        pendingInviteToken={pendingInviteToken}
        onDismissPendingInvite={() => setPendingInviteToken('')}
        onAuthenticated={handleAuthenticated}
      />
    )
  }

  return (
    <WorkbenchShell
      onClose={() => setOpen(false)}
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
      onLogout={handleLogout}
    />
  )
}

export default OnlineWorkspace

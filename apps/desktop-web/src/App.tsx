import { useCallback, useEffect, useMemo, useState } from 'react'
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

function readInviteTokenFromLocation(): string {
  const params = new URLSearchParams(window.location.search)
  return (params.get('invite') ?? params.get('invitation') ?? params.get('token') ?? '').trim()
}

function clearInviteQueryParam(): void {
  const url = new URL(window.location.href)
  const keys = ['invite', 'invitation', 'token']
  if (!keys.some((key) => url.searchParams.has(key))) return
  for (const key of keys) {
    url.searchParams.delete(key)
  }
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
}

function App() {
  const client = useMemo(() => new MunusClient(), [])
  const [pendingInviteToken, setPendingInviteToken] = useState<string>(() => readInviteTokenFromLocation())

  const [user, setUser] = useState<AccountResponse | null>(null)
  const [workspaces, setWorkspaces] = useState<WorkspaceResponse[]>([])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null)
  const [activeAccess, setActiveAccess] = useState<WorkspaceAccessResponse | null>(null)
  const [accessLoading, setAccessLoading] = useState(false)
  const [sessionNotice, setSessionNotice] = useState<string | null>(null)
  const [workspaceBanner, setWorkspaceBanner] = useState<string | null>(null)

  const clearAuthenticatedState = useCallback(
    (notice: string | null) => {
      client.setSession(null)
      setUser(null)
      setWorkspaces([])
      setActiveWorkspaceId(null)
      setActiveAccess(null)
      setAccessLoading(false)
      setWorkspaceBanner(null)
      setSessionNotice(notice)
    },
    [client],
  )

  useEffect(() => {
    if (pendingInviteToken) {
      clearInviteQueryParam()
    }
  }, [pendingInviteToken])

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
      const list = await client.listWorkspaces()
      setWorkspaces(list)

      const selected =
        (preferredWorkspaceId ? list.find((ws) => ws.id === preferredWorkspaceId) : undefined) ??
        list[0] ??
        null

      if (!selected) {
        setActiveWorkspaceId(null)
        setActiveAccess(null)
        return
      }

      setActiveWorkspaceId(selected.id)
      setAccessLoading(true)
      try {
        const access = await client.getWorkspaceAccess(selected.id)
        setActiveAccess(access)
      } finally {
        setAccessLoading(false)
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
      } catch (err) {
        client.setSession(null)
        throw err
      }
    },
    [client, loadWorkspaceContext],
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
      setActiveWorkspaceId(workspaceId)
      setAccessLoading(true)
      setWorkspaceBanner(null)
      try {
        const access = await client.getWorkspaceAccess(workspaceId)
        setActiveAccess(access)
      } catch (err) {
        setWorkspaceBanner(formatApiError(err, '读取工作区权限失败。'))
      } finally {
        setAccessLoading(false)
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

  const handleRefreshAccess = useCallback(async () => {
    if (!activeWorkspaceId) return
    const list = await client.listWorkspaces()
    setWorkspaces(list)
    if (!list.some((ws) => ws.id === activeWorkspaceId)) {
      const next = list[0] ?? null
      setActiveWorkspaceId(next?.id ?? null)
      if (next) {
        setActiveAccess(await client.getWorkspaceAccess(next.id))
      } else {
        setActiveAccess(null)
      }
      return
    }
    const access = await client.getWorkspaceAccess(activeWorkspaceId)
    setActiveAccess(access)
  }, [activeWorkspaceId, client])

  const handleLogout = useCallback(async () => {
    try {
      await client.logout()
    } catch {
      // Clear local memory session even if the server already expired/revoked the token.
    } finally {
      clearAuthenticatedState(null)
    }
  }, [clearAuthenticatedState, client])

  if (!user) {
    return (
      <AuthScreen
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
      onRefreshAccess={handleRefreshAccess}
      onLogout={handleLogout}
    />
  )
}

export default App

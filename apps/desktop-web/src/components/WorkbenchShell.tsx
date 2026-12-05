import { useEffect, useRef, useState } from 'react'
import type { MunusClient } from '../api/munusClient.ts'
import type {
  AccountResponse,
  JoinedWorkspaceResponse,
  WorkspaceAccessResponse,
  WorkspaceResponse,
} from '../api/types.ts'
import { DshWorkbenchHost } from '../dsh/DshWorkbenchHost.tsx'
import { ManagementDrawer, type ManagementTab } from './ManagementDrawer.tsx'
import { AcceptInvitationModal, CreateWorkspaceModal } from './WorkspaceModals.tsx'

interface WorkbenchShellProps {
  client: MunusClient
  user: AccountResponse
  workspaces: WorkspaceResponse[]
  activeWorkspaceId: string | null
  activeAccess: WorkspaceAccessResponse | null
  accessLoading: boolean
  workspaceBanner: string | null
  pendingInviteToken: string
  onDismissBanner: () => void
  onClearPendingInvite: () => void
  onSelectWorkspace: (workspaceId: string) => Promise<void>
  onRefreshWorkspaces: (preferredWorkspaceId?: string) => Promise<void>
  onWorkspaceJoined: (workspace: JoinedWorkspaceResponse) => Promise<void>
  onRefreshAccess: () => Promise<void>
  onLogout: () => Promise<void>
}

function roleLabel(workspace: WorkspaceResponse): string {
  if (workspace.isOwner) return '所有者'
  if (workspace.isPermissionAdministrator) return '权限管理员'
  return '成员'
}

export function WorkbenchShell({
  client,
  user,
  workspaces,
  activeWorkspaceId,
  activeAccess,
  accessLoading,
  workspaceBanner,
  pendingInviteToken,
  onDismissBanner,
  onClearPendingInvite,
  onSelectWorkspace,
  onRefreshWorkspaces,
  onWorkspaceJoined,
  onRefreshAccess,
  onLogout,
}: WorkbenchShellProps) {
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<ManagementTab | null>(null)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showAcceptModal, setShowAcceptModal] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  const switcherRef = useRef<HTMLDivElement | null>(null)

  const activeWorkspace = workspaces.find((ws) => ws.id === activeWorkspaceId) ?? null
  const canAdminister = Boolean(activeAccess && (activeAccess.isOwner || activeAccess.isPermissionAdministrator))
  const canManageInvitations = Boolean(
    activeAccess &&
      (activeAccess.isOwner ||
        activeAccess.isPermissionAdministrator ||
        activeAccess.permissionKeys.includes('workspace.invitations.manage')),
  )

  useEffect(() => {
    if (!switcherOpen) return
    const handlePointerDown = (event: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) {
        setSwitcherOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSwitcherOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [switcherOpen])

  const handleWorkspaceCreated = async (workspace: WorkspaceResponse) => {
    await onRefreshWorkspaces(workspace.id)
  }

  const handleInvitationAccepted = async (workspace: JoinedWorkspaceResponse) => {
    await onWorkspaceJoined(workspace)
  }

  const handleLogoutClick = async () => {
    setLoggingOut(true)
    try {
      await onLogout()
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <div className="munus-shell" data-testid="munus-workbench-shell">
      <header className="munus-topbar">
        <div className="munus-topbar-left">
          <button
            type="button"
            className="munus-topbar-brand"
            onClick={() => {
              setDrawerTab(null)
              setSwitcherOpen(false)
            }}
            title="回到 Agent 对话工作台"
          >
            <span className="munus-brand-dot" aria-hidden="true">M</span>
            <span>Munus</span>
          </button>

          <div className="munus-switcher" ref={switcherRef}>
            <button
              type="button"
              className="munus-switcher-trigger"
              aria-expanded={switcherOpen}
              onClick={() => setSwitcherOpen((open) => !open)}
              data-testid="workspace-switcher-trigger"
            >
              <span className="munus-switcher-name">
                {activeWorkspace ? activeWorkspace.name : '未加入工作区'}
              </span>
              {activeWorkspace ? (
                <span className="munus-chip munus-chip-compact">{roleLabel(activeWorkspace)}</span>
              ) : null}
              <span className="munus-caret" aria-hidden="true">▾</span>
            </button>

            {switcherOpen ? (
              <div className="munus-popover" role="menu" data-testid="workspace-switcher-menu">
                <div className="munus-popover-section">
                  <div className="munus-popover-heading">切换工作区 ({workspaces.length})</div>
                  {workspaces.length === 0 ? (
                    <p className="munus-muted-text munus-small-text munus-popover-empty">
                      当前账号尚未加入任何工作区。
                    </p>
                  ) : (
                    <ul className="munus-popover-list">
                      {workspaces.map((ws) => (
                        <li key={ws.id}>
                          <button
                            type="button"
                            role="menuitem"
                            className={`munus-popover-item${ws.id === activeWorkspaceId ? ' is-selected' : ''}`}
                            onClick={() => {
                              setSwitcherOpen(false)
                              void onSelectWorkspace(ws.id)
                            }}
                            data-testid={`workspace-option-${ws.name}`}
                          >
                            <span className="munus-popover-item-name">{ws.name}</span>
                            <span className="munus-chip munus-chip-compact">{roleLabel(ws)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="munus-popover-divider" />

                <div className="munus-popover-actions">
                  <button
                    type="button"
                    role="menuitem"
                    className="munus-popover-item"
                    onClick={() => {
                      setSwitcherOpen(false)
                      setShowAcceptModal(true)
                    }}
                    data-testid="open-accept-invitation-btn"
                  >
                    接受邀请加入工作区
                  </button>
                  {user.isInstanceAdministrator ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="munus-popover-item"
                      onClick={() => {
                        setSwitcherOpen(false)
                        setShowCreateModal(true)
                      }}
                      data-testid="open-create-workspace-btn"
                    >
                      + 创建新工作区
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          {activeWorkspace && !accessLoading ? (
            <div className="munus-topbar-actions">
              {canAdminister ? (
                <>
                  <button
                    type="button"
                    className={`munus-nav-btn${drawerTab === 'members' ? ' is-active' : ''}`}
                    onClick={() => setDrawerTab('members')}
                    data-testid="nav-members-btn"
                  >
                    成员与管理员
                  </button>
                  <button
                    type="button"
                    className={`munus-nav-btn${drawerTab === 'groups' ? ' is-active' : ''}`}
                    onClick={() => setDrawerTab('groups')}
                    data-testid="nav-groups-btn"
                  >
                    组与权限
                  </button>
                </>
              ) : null}
              {canManageInvitations ? (
                <button
                  type="button"
                  className={`munus-nav-btn${drawerTab === 'invitations' ? ' is-active' : ''}`}
                  onClick={() => setDrawerTab('invitations')}
                  data-testid="nav-invitations-btn"
                >
                  邀请管理
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="munus-topbar-right">
          <div className="munus-user-pill" data-testid="current-user-pill">
            <span>{user.username}</span>
            {user.isInstanceAdministrator ? (
              <span className="munus-chip munus-chip-accent">实例管理员</span>
            ) : null}
          </div>
          <button
            type="button"
            className="munus-btn munus-btn-ghost munus-btn-sm"
            onClick={() => void handleLogoutClick()}
            disabled={loggingOut}
            data-testid="logout-btn"
          >
            {loggingOut ? '退出中...' : '退出登录'}
          </button>
        </div>
      </header>

      {workspaceBanner ? (
        <div className="munus-strip munus-strip-info" role="status">
          <span>{workspaceBanner}</span>
          <button type="button" className="munus-link-inline" onClick={onDismissBanner}>
            关闭
          </button>
        </div>
      ) : null}

      {pendingInviteToken ? (
        <div className="munus-strip munus-strip-info" role="status" data-testid="pending-invite-strip">
          <span>检测到待接受的工作区邀请链接，可立即确认加入工作区。</span>
          <div className="munus-row-gap">
            <button
              type="button"
              className="munus-btn munus-btn-primary munus-btn-sm"
              onClick={() => setShowAcceptModal(true)}
              data-testid="open-pending-invite-btn"
            >
              接受此邀请
            </button>
            <button
              type="button"
              className="munus-link-inline"
              onClick={onClearPendingInvite}
              data-testid="dismiss-pending-invite-btn"
            >
              忽略
            </button>
          </div>
        </div>
      ) : null}

      {workspaces.length === 0 ? (
        <div className="munus-strip munus-strip-prompt" role="status" data-testid="empty-workspace-strip">
          <span>当前账号尚未加入工作区，可接受工作区邀请或由实例管理员创建工作区。</span>
          <div className="munus-row-gap">
            <button
              type="button"
              className="munus-btn munus-btn-secondary munus-btn-sm"
              onClick={() => setShowAcceptModal(true)}
              data-testid="empty-accept-invitation-btn"
            >
              接受邀请
            </button>
            {user.isInstanceAdministrator ? (
              <button
                type="button"
                className="munus-btn munus-btn-primary munus-btn-sm"
                onClick={() => setShowCreateModal(true)}
              >
                创建工作区
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <DshWorkbenchHost />

      {drawerTab && activeWorkspace && activeAccess ? (
        <ManagementDrawer
          key={activeWorkspace.id}
          client={client}
          workspace={activeWorkspace}
          access={activeAccess}
          currentUser={user}
          activeTab={drawerTab}
          onTabChange={setDrawerTab}
          onClose={() => setDrawerTab(null)}
          onAccessChanged={onRefreshAccess}
        />
      ) : null}

      {showCreateModal && user.isInstanceAdministrator ? (
        <CreateWorkspaceModal
          client={client}
          onClose={() => setShowCreateModal(false)}
          onCreated={handleWorkspaceCreated}
        />
      ) : null}

      {showAcceptModal ? (
        <AcceptInvitationModal
          client={client}
          initialToken={pendingInviteToken}
          onClose={() => setShowAcceptModal(false)}
          onAccepted={handleInvitationAccepted}
        />
      ) : null}
    </div>
  )
}

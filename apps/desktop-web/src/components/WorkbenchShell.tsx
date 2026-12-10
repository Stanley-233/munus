import { useState } from 'react'
import type { MunusClient } from '../api/munusClient.ts'
import type {
  AccountResponse,
  JoinedWorkspaceResponse,
  WorkspaceAccessResponse,
  WorkspaceResponse,
} from '../api/types.ts'
import { ManagementDrawer, type ManagementTab } from './ManagementDrawer.tsx'
import { AcceptInvitationModal, CreateWorkspaceModal } from './WorkspaceModals.tsx'

interface WorkbenchShellProps {
  onClose: () => void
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
  onClose,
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
  const [drawerTab, setDrawerTab] = useState<ManagementTab | null>(null)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showAcceptModal, setShowAcceptModal] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  const activeWorkspace = workspaces.find((ws) => ws.id === activeWorkspaceId) ?? null
  const canAdminister = Boolean(activeAccess && (activeAccess.isOwner || activeAccess.isPermissionAdministrator))
  const canManageInvitations = Boolean(
    activeAccess &&
      (activeAccess.isOwner ||
        activeAccess.isPermissionAdministrator ||
        activeAccess.permissionKeys.includes('workspace.invitations.manage')),
  )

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
    <aside className="munus-conference-pane" aria-labelledby="munus-conference-title" data-testid="munus-workbench-shell">
      <header className="munus-pane-header">
        <h2 id="munus-conference-title" className="munus-card-title">会议工作区</h2>
        <button type="button" className="munus-icon-btn" aria-label="收起会议面板" onClick={onClose}>×</button>
      </header>
      <div className="munus-pane-body">
        {activeWorkspace && (
          <section className="munus-pane-section">
            <label className="munus-field">
              <span className="munus-field-label">当前会议</span>
              <select className="munus-input" value={activeWorkspace.id} data-testid="workspace-switcher-trigger"
                onChange={event => void onSelectWorkspace(event.target.value)}>
                {workspaces.map(ws => <option key={ws.id} value={ws.id}>{ws.name}</option>)}
              </select>
            </label>
            <p className="munus-muted-text munus-small-text">
              {accessLoading ? '正在读取会议权限…' : activeAccess ? `${roleLabel(activeWorkspace)} · 在对话中输入 @会议 可引用此会议。` : '会议权限暂不可用。'}
            </p>
            {canAdminister && (
              <>
                <button type="button" className="munus-pane-action" onClick={() => setDrawerTab('members')} data-testid="nav-members-btn">成员与管理员</button>
                <button type="button" className="munus-pane-action" onClick={() => setDrawerTab('groups')} data-testid="nav-groups-btn">用户组与权限</button>
              </>
            )}
            {canManageInvitations && (
              <button type="button" className="munus-pane-action" onClick={() => setDrawerTab('invitations')} data-testid="nav-invitations-btn">邀请管理</button>
            )}
          </section>
        )}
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

        <section className="munus-pane-section">
          {workspaces.length === 0 && <p className="munus-muted-text" data-testid="empty-workspace-strip">你还没有加入会议工作区。</p>}
          <button type="button" className="munus-pane-action" onClick={() => setShowAcceptModal(true)} data-testid="open-accept-invitation-btn">通过邀请加入会议</button>
          {user.isInstanceAdministrator &&
            <button type="button" className="munus-pane-action" onClick={() => setShowCreateModal(true)} data-testid="open-create-workspace-btn">创建工作区</button>}
        </section>
      </div>
      <footer className="munus-pane-footer">
        <span data-testid="current-user-pill">{user.username}{user.isInstanceAdministrator && ' · 实例管理员'}</span>
        <button type="button" className="munus-btn munus-btn-ghost munus-btn-sm" disabled={loggingOut}
          onClick={() => void handleLogoutClick()} data-testid="logout-btn">{loggingOut ? '正在退出…' : '退出登录'}</button>
      </footer>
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
    </aside>
  )
}

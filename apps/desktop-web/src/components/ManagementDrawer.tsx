import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { formatApiError, MunusApiError, type MunusClient } from '../api/munusClient.ts'
import type {
  AccountResponse,
  CreatedInvitationResponse,
  GroupResponse,
  InvitationResponse,
  InvitationStatus,
  PermissionBundle,
  PermissionCatalogResponse,
  WorkspaceAccessResponse,
  WorkspaceMemberResponse,
  WorkspaceResponse,
} from '../api/types.ts'

export type ManagementTab = 'invitations' | 'members' | 'groups'

interface WorkspaceManagementSnapshot {
  invitations: InvitationResponse[]
  members: WorkspaceMemberResponse[]
  groups: GroupResponse[]
  catalog: PermissionCatalogResponse
}

async function fetchManagementSnapshot(
  client: MunusClient,
  workspaceId: string,
  canManageInvitations: boolean,
  canAdminister: boolean,
): Promise<WorkspaceManagementSnapshot> {
  const [invitations, members, groups, catalog] = await Promise.all([
    canManageInvitations ? client.listInvitations(workspaceId) : Promise.resolve([]),
    canAdminister ? client.listMembers(workspaceId) : Promise.resolve([]),
    canAdminister ? client.listGroups(workspaceId) : Promise.resolve([]),
    canAdminister
      ? client.getPermissionCatalog(workspaceId)
      : Promise.resolve({ permissions: [], bundles: [] }),
  ])
  return { invitations, members, groups, catalog }
}

const INVITATION_STATUS_LABEL: Record<InvitationStatus, string> = {
  pending: '待使用',
  redeemed: '已核销',
  revoked: '已撤销',
  expired: '已过期',
}

interface ManagementDrawerProps {
  client: MunusClient
  workspace: WorkspaceResponse
  access: WorkspaceAccessResponse
  currentUser: AccountResponse
  activeTab: ManagementTab
  onTabChange: (tab: ManagementTab) => void
  onClose: () => void
  onAccessChanged: () => Promise<void>
}

export function ManagementDrawer({
  client,
  workspace,
  access,
  currentUser,
  activeTab,
  onTabChange,
  onClose,
  onAccessChanged,
}: ManagementDrawerProps) {
  const canAdminister = access.isOwner || access.isPermissionAdministrator
  const canManageInvitations = canAdminister || access.permissionKeys.includes('workspace.invitations.manage')

  const availableTabs = useMemo(() => {
    const tabs: { id: ManagementTab; label: string }[] = []
    if (canManageInvitations) {
      tabs.push({ id: 'invitations', label: '邀请管理' })
    }
    if (canAdminister) {
      tabs.push({ id: 'members', label: '成员与管理员' })
      tabs.push({ id: 'groups', label: '用户组与权限' })
    }
    return tabs
  }, [canAdminister, canManageInvitations])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    if (availableTabs.length === 0) {
      onClose()
      return
    }
    if (!availableTabs.some((tab) => tab.id === activeTab)) {
      onTabChange(availableTabs[0].id)
    }
  }, [activeTab, availableTabs, onClose, onTabChange])

  const [members, setMembers] = useState<WorkspaceMemberResponse[]>([])
  const [groups, setGroups] = useState<GroupResponse[]>([])
  const [catalog, setCatalog] = useState<PermissionCatalogResponse>({ permissions: [], bundles: [] })
  const [invitations, setInvitations] = useState<InvitationResponse[]>([])
  const [loading, setLoading] = useState(true)
  const [bannerError, setBannerError] = useState<string | null>(null)
  const [bannerInfo, setBannerInfo] = useState<string | null>(null)

  // Invitation form state
  const [expiresInHours, setExpiresInHours] = useState(24)
  const [inviteGroupIds, setInviteGroupIds] = useState<string[]>([])
  const [createdInvitation, setCreatedInvitation] = useState<CreatedInvitationResponse | null>(null)
  const [copiedToken, setCopiedToken] = useState(false)

  // Group editor state (null = new group, string = existing group id)
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [groupName, setGroupName] = useState('')
  const [selectedPermissionKeys, setSelectedPermissionKeys] = useState<string[]>([])
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null)
  const [selectedMemberToAdd, setSelectedMemberToAdd] = useState('')
  const [mutating, setMutating] = useState(false)

  const handlePermissionError = useCallback(
    async (err: unknown, fallback: string) => {
      setBannerError(formatApiError(err, fallback))
      if (err instanceof MunusApiError && err.status === 403) {
        await onAccessChanged()
      }
    },
    [onAccessChanged],
  )

  const refreshData = useCallback(async () => {
    setLoading(true)
    setBannerError(null)
    try {
      const snapshot = await fetchManagementSnapshot(
        client,
        workspace.id,
        canManageInvitations,
        canAdminister,
      )
      setInvitations(snapshot.invitations)
      setMembers(snapshot.members)
      setGroups(snapshot.groups)
      setCatalog(snapshot.catalog)
    } catch (err) {
      await handlePermissionError(err, '加载工作区管理数据失败。')
    } finally {
      setLoading(false)
    }
  }, [canAdminister, canManageInvitations, client, handlePermissionError, workspace.id])

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const snapshot = await fetchManagementSnapshot(
          client,
          workspace.id,
          canManageInvitations,
          canAdminister,
        )
        if (!active) return
        setInvitations(snapshot.invitations)
        setMembers(snapshot.members)
        setGroups(snapshot.groups)
        setCatalog(snapshot.catalog)
      } catch (err) {
        if (!active) return
        await handlePermissionError(err, '加载工作区管理数据失败。')
      } finally {
        if (active) {
          setLoading(false)
        }
      }
    }

    void load()
    return () => {
      active = false
    }
  }, [canAdminister, canManageInvitations, client, handlePermissionError, workspace.id])

  const groupNameById = useMemo(
    () => new Map(groups.map((group) => [group.id, group.name])),
    [groups],
  )

  const memberNameById = useMemo(
    () => new Map(members.map((member) => [member.userId, member.username])),
    [members],
  )

  const catalogKeySet = useMemo(
    () => new Set(catalog.permissions.map((permission) => permission.key)),
    [catalog.permissions],
  )

  const editingGroup = useMemo(
    () => (editingGroupId ? groups.find((group) => group.id === editingGroupId) ?? null : null),
    [editingGroupId, groups],
  )

  const legacyGroupKeys = useMemo(() => {
    if (!editingGroup) return []
    return editingGroup.permissionKeys.filter((key) => !catalogKeySet.has(key))
  }, [catalogKeySet, editingGroup])

  const startNewGroup = () => {
    setEditingGroupId(null)
    setGroupName('')
    setSelectedPermissionKeys([])
    setConfirmDeleteGroupId(null)
    setSelectedMemberToAdd('')
    setBannerError(null)
    setBannerInfo(null)
  }

  const selectGroupForEdit = (group: GroupResponse) => {
    setEditingGroupId(group.id)
    setGroupName(group.name)
    setSelectedPermissionKeys([...group.permissionKeys])
    setConfirmDeleteGroupId(null)
    setSelectedMemberToAdd('')
    setBannerError(null)
    setBannerInfo(null)
  }

  const handleTogglePermissionKey = (key: string) => {
    setSelectedPermissionKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    )
  }

  const handleApplyBundle = (bundle: PermissionBundle) => {
    setSelectedPermissionKeys(Array.from(new Set(bundle.permissionKeys)))
    setBannerInfo(`已应用推荐组合「${bundle.name}」的权限键（保存用户组时提交显式集合）。`)
  }

  const handleSaveGroup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = groupName.trim()
    if (trimmed.length < 1 || trimmed.length > 100) {
      setBannerError('用户组名称需为 1–100 个字符。')
      return
    }
    const permissionKeys = Array.from(new Set(selectedPermissionKeys)).sort()
    setMutating(true)
    setBannerError(null)
    setBannerInfo(null)
    try {
      const saved = editingGroupId
        ? await client.updateGroup(workspace.id, editingGroupId, trimmed, permissionKeys)
        : await client.createGroup(workspace.id, trimmed, permissionKeys)
      await refreshData()
      await onAccessChanged()
      selectGroupForEdit(saved)
      setBannerInfo(editingGroupId ? `已更新用户组「${saved.name}」。` : `已创建用户组「${saved.name}」。`)
    } catch (err) {
      await handlePermissionError(err, '保存用户组失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleDeleteGroup = async (groupId: string) => {
    setMutating(true)
    setBannerError(null)
    setBannerInfo(null)
    try {
      await client.deleteGroup(workspace.id, groupId)
      if (editingGroupId === groupId) {
        startNewGroup()
      }
      setConfirmDeleteGroupId(null)
      await refreshData()
      await onAccessChanged()
      setBannerInfo('已删除用户组。')
    } catch (err) {
      await handlePermissionError(err, '删除用户组失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleAddMemberToGroup = async () => {
    if (!editingGroupId || !selectedMemberToAdd) return
    setMutating(true)
    setBannerError(null)
    setBannerInfo(null)
    try {
      await client.addGroupMember(workspace.id, editingGroupId, selectedMemberToAdd)
      setSelectedMemberToAdd('')
      await refreshData()
      await onAccessChanged()
      setBannerInfo('已将成员加入该用户组。')
    } catch (err) {
      await handlePermissionError(err, '添加组成员失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleRemoveMemberFromGroup = async (groupId: string, userId: string) => {
    setMutating(true)
    setBannerError(null)
    setBannerInfo(null)
    try {
      await client.removeGroupMember(workspace.id, groupId, userId)
      await refreshData()
      await onAccessChanged()
      setBannerInfo('已从用户组移出成员。')
    } catch (err) {
      await handlePermissionError(err, '移出组成员失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleTogglePermissionAdmin = async (member: WorkspaceMemberResponse) => {
    setMutating(true)
    setBannerError(null)
    setBannerInfo(null)
    try {
      await client.setPermissionAdministrator(
        workspace.id,
        member.userId,
        !member.isPermissionAdministrator,
      )
      await refreshData()
      await onAccessChanged()
      setBannerInfo(
        member.isPermissionAdministrator
          ? `已撤销 ${member.username} 的权限管理员身份。`
          : `已任命 ${member.username} 为权限管理员。`,
      )
    } catch (err) {
      await handlePermissionError(err, '更新权限管理员失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleCreateInvitation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!Number.isInteger(expiresInHours) || expiresInHours < 1 || expiresInHours > 168) {
      setBannerError('有效期需为 1–168 小时之间的整数。')
      return
    }
    setMutating(true)
    setBannerError(null)
    setBannerInfo(null)
    setCopiedToken(false)
    try {
      const created = await client.createInvitation(
        workspace.id,
        expiresInHours,
        canAdminister ? inviteGroupIds : [],
      )
      setCreatedInvitation(created)
      setInviteGroupIds([])
      await refreshData()
    } catch (err) {
      await handlePermissionError(err, '创建邀请失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleRevokeInvitation = async (invitationId: string) => {
    setMutating(true)
    setBannerError(null)
    setBannerInfo(null)
    try {
      await client.revokeInvitation(workspace.id, invitationId)
      await refreshData()
      setBannerInfo('已撤销该邀请。')
    } catch (err) {
      await handlePermissionError(err, '撤销邀请失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleCopyToken = async () => {
    if (!createdInvitation) return
    try {
      await navigator.clipboard.writeText(createdInvitation.token)
      setCopiedToken(true)
    } catch {
      setCopiedToken(false)
    }
  }

  const availableMembersForGroup = useMemo(() => {
    if (!editingGroup) return []
    const existing = new Set(editingGroup.userIds)
    return members.filter((member) => !existing.has(member.userId))
  }, [editingGroup, members])

  return (
    <div className="munus-drawer-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="munus-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="munus-drawer-title"
        onClick={(e) => e.stopPropagation()}
        data-testid="management-drawer"
      >
        <header className="munus-drawer-header">
          <div>
            <h2 id="munus-drawer-title" className="munus-card-title">
              工作区管理 · {workspace.name}
            </h2>
            <p className="munus-muted-text munus-small-text">
              {access.isOwner
                ? '所有者'
                : access.isPermissionAdministrator
                  ? '权限管理员'
                  : '授权成员'}
              {access.permissionKeys.length > 0
                ? ` · 有效权限 ${access.permissionKeys.length} 项`
                : ''}
            </p>
          </div>
          <button
            type="button"
            className="munus-icon-btn"
            onClick={onClose}
            aria-label="关闭管理面板"
            data-testid="close-management-drawer"
          >
            ×
          </button>
        </header>

        <nav className="munus-drawer-tabs" aria-label="管理板块">
          {availableTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`munus-tab-btn${activeTab === tab.id ? ' is-active' : ''}`}
              onClick={() => {
                setBannerError(null)
                setBannerInfo(null)
                onTabChange(tab.id)
              }}
              data-testid={`drawer-tab-${tab.id}`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="munus-drawer-body">
          {bannerError ? (
            <div className="munus-banner munus-banner-error" role="alert" data-testid="drawer-error">
              {bannerError}
            </div>
          ) : null}
          {bannerInfo ? (
            <div className="munus-banner munus-banner-info" role="status" data-testid="drawer-info">
              {bannerInfo}
            </div>
          ) : null}

          {loading ? (
            <p className="munus-muted-text">正在加载工作区数据...</p>
          ) : null}

          {activeTab === 'invitations' && canManageInvitations ? (
            <div className="munus-stack" data-testid="invitations-panel">
              {createdInvitation ? (
                <section className="munus-token-card" data-testid="created-invitation-banner">
                  <div className="munus-row-between">
                    <strong className="munus-token-title">一次性邀请令牌（仅展示这一次）</strong>
                    <button
                      type="button"
                      className="munus-link-inline"
                      onClick={() => setCreatedInvitation(null)}
                    >
                      隐藏
                    </button>
                  </div>
                  <p className="munus-muted-text munus-small-text">
                    请立即复制并发送给受邀者；关闭或刷新后服务端无法再次找回明文令牌。
                  </p>
                  <div className="munus-token-box">
                    <code className="munus-token-code" data-testid="created-invitation-token">
                      {createdInvitation.token}
                    </code>
                    <button
                      type="button"
                      className="munus-btn munus-btn-secondary"
                      onClick={() => void handleCopyToken()}
                    >
                      {copiedToken ? '已复制' : '复制'}
                    </button>
                  </div>
                </section>
              ) : null}

              <form className="munus-section-card munus-form" onSubmit={(e) => void handleCreateInvitation(e)}>
                <h3 className="munus-section-title">生成邀请</h3>
                <label className="munus-field">
                  <span className="munus-field-label">有效期（小时，1–168）</span>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    className="munus-input"
                    value={expiresInHours}
                    onChange={(e) => setExpiresInHours(Number(e.target.value))}
                    disabled={mutating}
                    data-testid="invite-hours-input"
                  />
                </label>

                {canAdminister ? (
                  <div className="munus-field">
                    <span className="munus-field-label">预选加入用户组（可选）</span>
                    {groups.length === 0 ? (
                      <p className="munus-muted-text munus-small-text">暂无用户组，将创建普通成员邀请。</p>
                    ) : (
                      <div className="munus-checkbox-grid">
                        {groups.map((group) => {
                          const checked = inviteGroupIds.includes(group.id)
                          return (
                            <label key={group.id} className="munus-checkbox-row">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setInviteGroupIds((prev) =>
                                    prev.includes(group.id)
                                      ? prev.filter((id) => id !== group.id)
                                      : [...prev, group.id],
                                  )
                                }
                                disabled={mutating}
                                data-testid={`invite-group-${group.id}`}
                              />
                              <span>{group.name}</span>
                            </label>
                          )
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="munus-muted-text munus-small-text">
                    仅工作区所有者或权限管理员可为邀请预选用户组；当前账号可创建普通成员邀请。
                  </p>
                )}

                <div className="munus-row-end">
                  <button
                    type="submit"
                    className="munus-btn munus-btn-primary"
                    disabled={mutating}
                    data-testid="create-invitation-submit"
                  >
                    {mutating ? '生成中...' : '创建邀请'}
                  </button>
                </div>
              </form>

              <section className="munus-section-card">
                <div className="munus-row-between">
                  <h3 className="munus-section-title">邀请记录 ({invitations.length})</h3>
                  <button
                    type="button"
                    className="munus-btn munus-btn-ghost munus-btn-sm"
                    onClick={() => void refreshData()}
                    disabled={loading || mutating}
                  >
                    刷新
                  </button>
                </div>

                {invitations.length === 0 ? (
                  <p className="munus-muted-text munus-small-text">当前工作区尚无邀请记录。</p>
                ) : (
                  <ul className="munus-list">
                    {invitations.map((invitation) => (
                      <li key={invitation.id} className="munus-list-item" data-testid={`invitation-row-${invitation.id}`}>
                        <div className="munus-list-main">
                          <div className="munus-row-gap">
                            <span className={`munus-badge munus-badge-${invitation.status}`}>
                              {INVITATION_STATUS_LABEL[invitation.status]}
                            </span>
                            <span className="munus-small-text munus-muted-text">
                              过期时间：{new Date(invitation.expiresAt).toLocaleString('zh-CN')}
                            </span>
                          </div>
                          {invitation.groupIds.length > 0 ? (
                            <div className="munus-chip-row">
                              {invitation.groupIds.map((groupId) => (
                                <span key={groupId} className="munus-chip">
                                  {groupNameById.get(groupId) ?? groupId.slice(0, 8)}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="munus-small-text munus-muted-text">普通邀请（无预选用户组）</span>
                          )}
                        </div>
                        {invitation.status === 'pending' ? (
                          <button
                            type="button"
                            className="munus-btn munus-btn-danger munus-btn-sm"
                            onClick={() => void handleRevokeInvitation(invitation.id)}
                            disabled={mutating}
                            data-testid={`revoke-invitation-${invitation.id}`}
                          >
                            撤销
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          ) : null}

          {activeTab === 'members' && canAdminister ? (
            <section className="munus-section-card" data-testid="members-panel">
              <div className="munus-row-between">
                <h3 className="munus-section-title">工作区成员 ({members.length})</h3>
                <button
                  type="button"
                  className="munus-btn munus-btn-ghost munus-btn-sm"
                  onClick={() => void refreshData()}
                  disabled={loading || mutating}
                >
                  刷新
                </button>
              </div>
              {!access.isOwner ? (
                <p className="munus-muted-text munus-small-text">
                  仅工作区所有者可任免权限管理员；权限管理员可在「用户组与权限」管理组成员。
                </p>
              ) : null}

              <ul className="munus-list">
                {members.map((member) => {
                  const memberGroups = groups.filter((group) => group.userIds.includes(member.userId))
                  const canToggleAdmin =
                    access.isOwner && !member.isOwner && member.userId !== currentUser.id
                  return (
                    <li key={member.userId} className="munus-list-item" data-testid={`member-row-${member.username}`}>
                      <div className="munus-list-main">
                        <div className="munus-row-gap">
                          <strong>{member.username}</strong>
                          {member.userId === currentUser.id ? (
                            <span className="munus-chip">当前账号</span>
                          ) : null}
                          {member.isOwner ? (
                            <span className="munus-badge munus-badge-owner">所有者</span>
                          ) : member.isPermissionAdministrator ? (
                            <span className="munus-badge munus-badge-admin">权限管理员</span>
                          ) : (
                            <span className="munus-badge munus-badge-member">成员</span>
                          )}
                        </div>
                        {memberGroups.length > 0 ? (
                          <div className="munus-chip-row">
                            {memberGroups.map((group) => (
                              <span key={group.id} className="munus-chip">
                                {group.name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="munus-small-text munus-muted-text">未分配用户组</span>
                        )}
                      </div>

                      {canToggleAdmin ? (
                        <button
                          type="button"
                          className={`munus-btn munus-btn-sm ${
                            member.isPermissionAdministrator ? 'munus-btn-danger' : 'munus-btn-secondary'
                          }`}
                          onClick={() => void handleTogglePermissionAdmin(member)}
                          disabled={mutating}
                          data-testid={`toggle-admin-${member.username}`}
                        >
                          {member.isPermissionAdministrator ? '撤销权限管理员' : '设为权限管理员'}
                        </button>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </section>
          ) : null}

          {activeTab === 'groups' && canAdminister ? (
            <div className="munus-stack" data-testid="groups-panel">
              <section className="munus-section-card">
                <div className="munus-row-between">
                  <h3 className="munus-section-title">用户组列表 ({groups.length})</h3>
                  <button
                    type="button"
                    className="munus-btn munus-btn-secondary munus-btn-sm"
                    onClick={startNewGroup}
                    disabled={mutating}
                    data-testid="new-group-btn"
                  >
                    + 新建用户组
                  </button>
                </div>

                {groups.length === 0 ? (
                  <p className="munus-muted-text munus-small-text">尚未创建用户组，可在下方新建。</p>
                ) : (
                  <ul className="munus-list">
                    {groups.map((group) => (
                      <li
                        key={group.id}
                        className={`munus-list-item${editingGroupId === group.id ? ' is-selected' : ''}`}
                        data-testid={`group-row-${group.name}`}
                      >
                        <div className="munus-list-main">
                          <div className="munus-row-gap">
                            <strong>{group.name}</strong>
                            <span className="munus-small-text munus-muted-text">
                              {group.permissionKeys.length} 项权限 · {group.userIds.length} 名成员
                            </span>
                          </div>
                        </div>

                        <div className="munus-row-gap">
                          <button
                            type="button"
                            className="munus-btn munus-btn-ghost munus-btn-sm"
                            onClick={() => selectGroupForEdit(group)}
                            disabled={mutating}
                            data-testid={`edit-group-${group.name}`}
                          >
                            编辑
                          </button>
                          {confirmDeleteGroupId === group.id ? (
                            <button
                              type="button"
                              className="munus-btn munus-btn-danger munus-btn-sm"
                              onClick={() => void handleDeleteGroup(group.id)}
                              disabled={mutating}
                              data-testid={`confirm-delete-group-${group.name}`}
                            >
                              确认删除
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="munus-btn munus-btn-ghost munus-btn-sm"
                              onClick={() => setConfirmDeleteGroupId(group.id)}
                              disabled={mutating}
                              data-testid={`delete-group-${group.name}`}
                            >
                              删除
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <form className="munus-section-card munus-form" onSubmit={(e) => void handleSaveGroup(e)}>
                <div className="munus-row-between">
                  <h3 className="munus-section-title">
                    {editingGroup ? `编辑用户组：${editingGroup.name}` : '新建用户组'}
                  </h3>
                  {editingGroup ? (
                    <button type="button" className="munus-link-inline" onClick={startNewGroup}>
                      切换为新建
                    </button>
                  ) : null}
                </div>

                <label className="munus-field">
                  <span className="munus-field-label">用户组名称</span>
                  <input
                    type="text"
                    className="munus-input"
                    placeholder="例如：Secretariat / 主席团"
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    disabled={mutating}
                    data-testid="group-name-input"
                  />
                </label>

                {catalog.bundles.length > 0 ? (
                  <div className="munus-field">
                    <span className="munus-field-label">推荐权限组合</span>
                    <div className="munus-bundle-list">
                      {catalog.bundles.map((bundle) => (
                        <div key={bundle.key} className="munus-bundle-card" data-testid={`bundle-${bundle.key}`}>
                          <div>
                            <div className="munus-row-gap">
                              <strong>{bundle.name}</strong>
                              {bundle.recommendedFor ? (
                                <span className="munus-chip">{bundle.recommendedFor}</span>
                              ) : null}
                            </div>
                            <p className="munus-muted-text munus-small-text">{bundle.description}</p>
                            <div className="munus-chip-row">
                              {bundle.permissionKeys.map((key) => (
                                <code key={key} className="munus-code-chip">
                                  {key}
                                </code>
                              ))}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="munus-btn munus-btn-secondary munus-btn-sm"
                            onClick={() => handleApplyBundle(bundle)}
                            disabled={mutating}
                            data-testid={`apply-bundle-${bundle.key}`}
                          >
                            采用组合
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="munus-field">
                  <span className="munus-field-label">显式权限键（保存时完整覆盖该组权限）</span>
                  {catalog.permissions.length === 0 ? (
                    <p className="munus-muted-text munus-small-text">当前后端未注册可分配权限键。</p>
                  ) : (
                    <div className="munus-permission-list">
                      {catalog.permissions.map((permission) => {
                        const checked = selectedPermissionKeys.includes(permission.key)
                        return (
                          <label key={permission.key} className="munus-permission-row">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleTogglePermissionKey(permission.key)}
                              disabled={mutating}
                              data-testid={`perm-checkbox-${permission.key}`}
                            />
                            <div>
                              <div className="munus-row-gap">
                                <span className="munus-perm-name">{permission.name}</span>
                                <code className="munus-code-chip">{permission.key}</code>
                              </div>
                              <p className="munus-muted-text munus-small-text">{permission.description}</p>
                            </div>
                          </label>
                        )
                      })}
                      {legacyGroupKeys.map((key) => (
                        <label key={key} className="munus-permission-row">
                          <input
                            type="checkbox"
                            checked={selectedPermissionKeys.includes(key)}
                            onChange={() => handleTogglePermissionKey(key)}
                            disabled={mutating}
                          />
                          <div>
                            <div className="munus-row-gap">
                              <span className="munus-perm-name">已保留的历史权限</span>
                              <code className="munus-code-chip">{key}</code>
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div className="munus-row-end">
                  <button
                    type="submit"
                    className="munus-btn munus-btn-primary"
                    disabled={mutating}
                    data-testid="save-group-submit"
                  >
                    {mutating ? '保存中...' : editingGroup ? '保存用户组权限' : '创建用户组'}
                  </button>
                </div>
              </form>

              {editingGroup ? (
                <section className="munus-section-card" data-testid="group-members-panel">
                  <h3 className="munus-section-title">
                    组内成员管理 · {editingGroup.name} ({editingGroup.userIds.length})
                  </h3>

                  <div className="munus-inline-add">
                    <select
                      className="munus-input"
                      value={selectedMemberToAdd}
                      onChange={(e) => setSelectedMemberToAdd(e.target.value)}
                      disabled={mutating || availableMembersForGroup.length === 0}
                      data-testid="add-group-member-select"
                    >
                      <option value="">
                        {availableMembersForGroup.length === 0
                          ? '所有工作区成员均已在该组'
                          : '选择要加入该组的成员'}
                      </option>
                      {availableMembersForGroup.map((member) => (
                        <option key={member.userId} value={member.userId}>
                          {member.username}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="munus-btn munus-btn-secondary"
                      disabled={mutating || !selectedMemberToAdd}
                      onClick={() => void handleAddMemberToGroup()}
                      data-testid="add-group-member-submit"
                    >
                      加入组
                    </button>
                  </div>

                  {editingGroup.userIds.length === 0 ? (
                    <p className="munus-muted-text munus-small-text">该用户组暂无成员。</p>
                  ) : (
                    <ul className="munus-list">
                      {editingGroup.userIds.map((userId) => {
                        const username = memberNameById.get(userId) ?? userId
                        return (
                          <li key={userId} className="munus-list-item">
                            <span>{username}</span>
                            <button
                              type="button"
                              className="munus-btn munus-btn-danger munus-btn-sm"
                              onClick={() => void handleRemoveMemberFromGroup(editingGroup.id, userId)}
                              disabled={mutating}
                              data-testid={`remove-group-member-${username}`}
                            >
                              移出
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </section>
              ) : null}
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  )
}

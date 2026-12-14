import { useCallback, useEffect, useRef, useState } from 'react'
import { formatApiError, MunusApiError, type MunusClient } from '../api/munusClient.ts'
import { Invitations } from './conference/Invitations.tsx'
import { MemberBoard } from './conference/MemberBoard.tsx'
import { DelegateRegistration } from './conference/DelegateRegistration.tsx'
import { GroupEditor } from './conference/GroupEditor.tsx'
import { MeetingDialog } from './conference/MeetingDialog.tsx'
import { formValues, useWrite } from './conference/data.ts'
import type {
  AccountResponse,
  GroupResponse,
  InvitationResponse,
  PermissionCatalogResponse,
  SeatDetails,
  WorkspaceAccessResponse,
  WorkspaceMemberResponse,
  WorkspaceResponse,
} from '../api/types.ts'

export type ManagementTab = 'invitations' | 'members'

function SeatEditor({ member, onClose, onSave }: {
  member: WorkspaceMemberResponse; onClose: () => void
  onSave: (seat: SeatDetails) => Promise<void>
}) {
  const write = useWrite()
  return <MeetingDialog title={`编辑席位 · ${member.username}`} onClose={onClose} busy={write.busy}>
    <form className="meeting-form" onSubmit={e => {
      const field = formValues(e)
      void write.run(() => onSave({
        representation: field('representation'), seatShortName: field('seatShortName'), roleName: field('roleName'),
      }))
    }}>
      <label>席位<input name="representation" maxLength={150} defaultValue={member.representation ?? ''} /></label>
      <label>席位简称<input name="seatShortName" maxLength={150} defaultValue={member.seatShortName ?? ''}
        placeholder="可选，留空时标题使用席位名称" /></label>
      <label>职务<input name="roleName" maxLength={150} defaultValue={member.roleName ?? ''} /></label>
      {write.error && <p role="alert">{write.error}</p>}
      <button className="meeting-primary" disabled={write.busy}>保存席位</button>
    </form>
  </MeetingDialog>
}

interface WorkspaceManagementSnapshot {
  invitations: InvitationResponse[]
  members: WorkspaceMemberResponse[]
  groups: GroupResponse[]
  catalog: PermissionCatalogResponse
}

async function fetchManagementSnapshot(
  client: MunusClient,
  workspaceId: string,
  tab: ManagementTab,
  canAdminister: boolean,
): Promise<WorkspaceManagementSnapshot> {
  const [invitations, members, groups, catalog] = await Promise.all([
    tab === 'invitations' ? client.listInvitations(workspaceId) : Promise.resolve([]),
    canAdminister && tab === 'members' ? client.listMembers(workspaceId) : Promise.resolve([]),
    canAdminister ? client.listGroups(workspaceId) : Promise.resolve([]),
    canAdminister && tab === 'members'
      ? client.getPermissionCatalog(workspaceId)
      : Promise.resolve({ permissions: [], bundles: [] }),
  ])
  return { invitations, members, groups, catalog }
}

interface ConferenceManagementProps {
  client: MunusClient
  workspace: WorkspaceResponse
  access: WorkspaceAccessResponse
  currentUser: AccountResponse
  activeTab: ManagementTab
  onAccessChanged: () => Promise<void>
}

export function ConferenceManagement({
  client,
  workspace,
  access,
  currentUser,
  activeTab,
  onAccessChanged,
}: ConferenceManagementProps) {
  const canAdminister = access.isOwner || access.isPermissionAdministrator
  const canRegister = access.permissionKeys.includes('workspace.members.register')
  const [registering, setRegistering] = useState(false)
  const canManageInvitations = canAdminister || access.permissionKeys.includes('workspace.invitations.manage')

  const [members, setMembers] = useState<WorkspaceMemberResponse[]>([])
  const [editingSeat, setEditingSeat] = useState<WorkspaceMemberResponse | null>(null)
  const [editingGroupsOf, setEditingGroupsOf] = useState<WorkspaceMemberResponse | null>(null)
  const [groups, setGroups] = useState<GroupResponse[]>([])
  const [catalog, setCatalog] = useState<PermissionCatalogResponse>({ permissions: [], bundles: [] })
  const [invitations, setInvitations] = useState<InvitationResponse[]>([])
  const [loading, setLoading] = useState(true)
  const [bannerError, setBannerError] = useState<string | null>(null)

  const [editor, setEditor] = useState<{ group: GroupResponse | null } | null>(null)
  const [deletingGroup, setDeletingGroup] = useState<GroupResponse | null>(null)
  const editorTrigger = useRef<HTMLElement | null>(null)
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
        activeTab,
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
  }, [activeTab, canAdminister, client, handlePermissionError, workspace.id])

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const snapshot = await fetchManagementSnapshot(
          client,
          workspace.id,
          activeTab,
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
  }, [activeTab, canAdminister, client, handlePermissionError, workspace.id])

  const openEditor = (group: GroupResponse | null) => {
    editorTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setEditingGroupsOf(null)
    setBannerError(null)
    setEditor({ group })
  }

  const closeEditor = () => {
    setEditor(null)
    requestAnimationFrame(() => {
      const trigger = editorTrigger.current
      if (trigger?.isConnected && !trigger.closest('[hidden]')) trigger.focus()
      else document.querySelector<HTMLButtonElement>('[data-testid="new-group-btn"]')?.focus()
    })
  }

  const handleSaveGroup = async (name: string, keys: string[]) => {
    if (!editor || mutating) return
    setMutating(true)
    setBannerError(null)
    try {
      if (editor.group) await client.updateGroup(workspace.id, editor.group.id, name, keys)
      else await client.createGroup(workspace.id, name, keys)
      await refreshData()
      closeEditor()
      await onAccessChanged()
    } catch (err) {
      await handlePermissionError(err, '保存用户组失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleDeleteGroup = async (groupId: string) => {
    setMutating(true)
    setBannerError(null)
    try {
      await client.deleteGroup(workspace.id, groupId)
      setDeletingGroup(null)
      await refreshData()
      await onAccessChanged()
    } catch (err) {
      await handlePermissionError(err, '删除用户组失败。')
    } finally {
      setMutating(false)
    }
  }

  const setGroupMembership = async (groupId: string, userId: string, enabled: boolean) => {
    setMutating(true)
    setBannerError(null)
    try {
      if (enabled) await client.addGroupMember(workspace.id, groupId, userId)
      else await client.removeGroupMember(workspace.id, groupId, userId)
      await refreshData()
      if (userId === currentUser.id) await onAccessChanged()
    } catch (err) {
      await handlePermissionError(err, '更新成员的用户组失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleTogglePermissionAdmin = async (member: WorkspaceMemberResponse) => {
    setMutating(true)
    setBannerError(null)
    try {
      await client.setPermissionAdministrator(
        workspace.id,
        member.userId,
        !member.isPermissionAdministrator,
      )
      await refreshData()
      await onAccessChanged()
    } catch (err) {
      await handlePermissionError(err, '更新权限管理员失败。')
    } finally {
      setMutating(false)
    }
  }

  const handleCreateInvitation = async (hours: number, maxUses: number, groupIds: string[]) => {
    setMutating(true)
    setBannerError(null)
    try {
      const created = await client.createInvitation(workspace.id, hours, canAdminister ? groupIds : [], maxUses)
      setInvitations(previous => [created.invitation, ...previous])
      return created
    } catch (err) {
      await handlePermissionError(err, '创建邀请失败。')
      return null
    } finally {
      setMutating(false)
    }
  }

  const handleRevokeInvitation = async (invitationId: string) => {
    setMutating(true)
    setBannerError(null)
    try {
      await client.revokeInvitation(workspace.id, invitationId)
      await refreshData()
    } catch (err) {
      await handlePermissionError(err, '撤销邀请失败。')
    } finally {
      setMutating(false)
    }
  }

  if (activeTab === 'invitations') {
    return canManageInvitations && <Invitations invitations={invitations} groups={groups} canAdminister={canAdminister}
      loading={loading} busy={mutating} error={bannerError} onClearError={() => setBannerError(null)}
      onRefresh={refreshData} onCreate={handleCreateInvitation} onRevoke={handleRevokeInvitation} />
  }

  return (
    <section className="meeting-management" aria-label="会议管理">
          {canRegister && !canAdminister && <>
            <div className="meeting-title"><h1>成员与用户组</h1>
              <button className="meeting-primary" onClick={() => setRegistering(true)}>批量注册代表</button></div>
            <p className="meeting-muted">你可以为本会注册代表并设置席位。查看全部成员和分配用户组需要会议管理权限。</p>
          </>}
          {canRegister && registering && <DelegateRegistration client={client} workspace={workspace}
            groups={canAdminister ? groups : null} onClose={() => setRegistering(false)}
            onRegistered={() => void refreshData()} />}
          {editingGroupsOf && <MeetingDialog title={`编辑用户组 · ${editingGroupsOf.username}`}
            onClose={() => setEditingGroupsOf(null)} busy={mutating}>
            {groups.length > 0 ? <>
              <p className="meeting-muted">勾选后加入用户组，取消勾选后移出。更改会立即保存。</p>
              <div className="munus-checkbox-grid">{groups.map(group => (
                <label key={group.id} className="munus-checkbox-row">
                  <input type="checkbox" checked={group.userIds.includes(editingGroupsOf.userId)}
                    disabled={mutating} onChange={e => void setGroupMembership(group.id, editingGroupsOf.userId, e.target.checked)} />
                  <span>{group.name}</span>
                </label>
              ))}</div>
            </> : <><p>本会议还没有用户组。</p><button type="button" className="meeting-secondary" onClick={() => openEditor(null)}>创建用户组</button></>}
            {bannerError && <p role="alert" className="meeting-error">{bannerError}</p>}
          </MeetingDialog>}
          {editingSeat && <SeatEditor key={editingSeat.userId} member={editingSeat}
            onClose={() => setEditingSeat(null)} onSave={async seat => {
              await client.updateSeat(workspace.id, editingSeat.userId, seat)
              setEditingSeat(null)
              await refreshData()
            }} />}
          {deletingGroup && <MeetingDialog title={`删除用户组「${deletingGroup.name}」？`}
            onClose={() => setDeletingGroup(null)} busy={mutating}>
            <p>组内 {deletingGroup.userIds.length} 名成员将失去通过此组获得的权限，仍保留会议席位。</p>
            {bannerError && <p className="meeting-error" role="alert">{bannerError}</p>}
            <div className="munus-row-end"><button className="meeting-secondary" disabled={mutating} onClick={() => setDeletingGroup(null)}>取消</button>
              <button className="munus-btn munus-btn-danger" disabled={mutating} data-testid={`confirm-delete-group-${deletingGroup.name}`}
                onClick={() => void handleDeleteGroup(deletingGroup.id)}>删除用户组</button></div>
          </MeetingDialog>}
          {bannerError && !editingGroupsOf && !deletingGroup ? (
            <div className="munus-banner munus-banner-error" role="alert" data-testid="drawer-error">
              {bannerError}
            </div>
          ) : null}
          {loading && !mutating ? (
            <p className="munus-muted-text">正在加载工作区数据...</p>
          ) : null}

          {canAdminister && <>
            <div hidden={!!editor}><MemberBoard groups={groups} members={members} busy={mutating} loading={loading}
              onRegister={canRegister ? () => setRegistering(true) : undefined}
              userId={currentUser.id} isOwner={access.isOwner} onRefresh={() => void refreshData()}
              onEditGroup={openEditor} onDeleteGroup={group => { setBannerError(null); setDeletingGroup(group) }}
              onEditSeat={setEditingSeat} onEditMembership={member => { setBannerError(null); setEditingGroupsOf(member) }}
              onToggleAdmin={handleTogglePermissionAdmin} onMembership={setGroupMembership} /></div>
            {editor && <GroupEditor group={editor.group} catalog={catalog} busy={mutating}
              onSave={handleSaveGroup} onBack={() => { setBannerError(null); closeEditor() }} />}
          </>}
    </section>
  )
}

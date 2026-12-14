import { useMemo, useState } from 'react'
import {
  ContactRound, GripVertical, Pencil, Plus, RefreshCw, Search, ShieldMinus,
  ShieldPlus, Trash2, UserRoundPlus, UsersRound, X, type LucideIcon,
} from 'lucide-react'
import type { GroupResponse, WorkspaceMemberResponse } from '../../api/types.ts'
import '../../styles/member-board.css'

const memberType = 'application/x-munus-conference-member'

function IconAction({ icon: Icon, label, disabled, onClick, danger, testId }: {
  icon: LucideIcon; label: string; disabled: boolean; onClick: () => void; danger?: boolean; testId?: string
}) {
  return <button type="button" className={`meeting-icon-button${danger ? ' roster-danger' : ''}`}
    title={label} aria-label={label} onClick={onClick} disabled={disabled} data-testid={testId}><Icon /></button>
}

interface MemberBoardProps {
  groups: GroupResponse[]
  members: WorkspaceMemberResponse[]
  busy: boolean
  loading: boolean
  isOwner: boolean
  userId: string
  onRefresh: () => void
  onRegister?: () => void
  onEditGroup: (group: GroupResponse | null) => void
  onDeleteGroup: (group: GroupResponse) => void
  onEditSeat: (member: WorkspaceMemberResponse) => void
  onEditMembership: (member: WorkspaceMemberResponse) => void
  onToggleAdmin: (member: WorkspaceMemberResponse) => void
  onMembership: (groupId: string, userId: string, enabled: boolean) => void
}

export function MemberBoard({ groups, members, busy, loading, isOwner, userId, onRefresh, onRegister, onEditGroup,
  onDeleteGroup, onEditSeat, onEditMembership, onToggleAdmin, onMembership }: MemberBoardProps) {
  const [query, setQuery] = useState('')
  const [groupFilter, setGroupFilter] = useState('')
  const [dragging, setDragging] = useState('')
  const [target, setTarget] = useState('')
  const memberNames = useMemo(() => new Map(members.map(m => [m.userId, m.username])), [members])
  const memberGroups = useMemo(() => {
    const index = new Map<string, GroupResponse[]>()
    for (const group of groups) {
      for (const id of group.userIds) {
        const existing = index.get(id)
        if (existing) existing.push(group)
        else index.set(id, [group])
      }
    }
    return index
  }, [groups])
  const selectedFilter = groupFilter === 'ungrouped' || groups.some(g => g.id === groupFilter) ? groupFilter : ''
  const term = query.trim().toLocaleLowerCase()
  const results = members.filter(member => {
    const assigned = memberGroups.get(member.userId) ?? []
    const matchesGroup = selectedFilter === 'ungrouped' ? assigned.length === 0
      : !selectedFilter || assigned.some(g => g.id === selectedFilter)
    return matchesGroup && [member.username, member.representation, member.seatShortName, member.roleName]
      .some(value => value?.toLocaleLowerCase().includes(term))
  })
  const resetDrag = () => { setDragging(''); setTarget('') }
  const disabled = busy || loading

  return <div className="roster" data-testid="members-panel">
    <div className="meeting-title"><h1>成员与用户组</h1>
      <div>
        {onRegister && <button className="meeting-secondary" disabled={disabled} onClick={onRegister}>
          <UserRoundPlus />批量注册代表</button>}
        <button className="meeting-primary" disabled={disabled} data-testid="new-group-btn" onClick={() => onEditGroup(null)}>
          <Plus />新建用户组</button>
      </div></div>
    <div className="roster-board">
      <section aria-labelledby="roster-members-title">
        <header className="roster-heading"><h2 id="roster-members-title">会议成员 <span>{members.length}</span></h2>
          <IconAction icon={RefreshCw} label="刷新成员与用户组" disabled={disabled} onClick={onRefresh} /></header>
        <div className="meeting-tools roster-tools">
          <label className="meeting-search"><Search size={15} aria-hidden="true" />
            <input type="search" aria-label="按账号、席位、席位简称或职务搜索" placeholder="搜索成员或席位"
              value={query} onChange={e => setQuery(e.target.value)} /></label>
          <select value={selectedFilter} onChange={e => setGroupFilter(e.target.value)} aria-label="按用户组筛选成员">
            <option value="">全部成员</option><option value="ungrouped">未分组</option>
            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        </div>
        <ul className="roster-people">{results.map(member => {
          const assigned = memberGroups.get(member.userId) ?? []
          const seat = member.representation && member.seatShortName && member.seatShortName !== member.representation
            ? `${member.representation}（${member.seatShortName}）` : member.representation ?? member.seatShortName
          const info = [seat, member.roleName].filter(Boolean).join(' · ')
          const adminAction = member.isPermissionAdministrator ? '撤销权限管理员' : '设为权限管理员'
          return <li key={member.userId} draggable={!disabled} data-testid={`member-row-${member.username}`}
            onDragStart={e => {
              e.dataTransfer.setData(memberType, member.userId)
              e.dataTransfer.effectAllowed = 'copy'
              setDragging(member.userId)
            }} onDragEnd={resetDrag}>
            <GripVertical className="roster-grip" size={16} aria-hidden="true" />
            <div className="roster-person">
              <div className="roster-person-name"><strong>{member.username}</strong>
                {member.userId === userId && <small>我</small>}
                {(member.isOwner || member.isPermissionAdministrator) && <small>{member.isOwner ? '所有者' : '权限管理员'}</small>}</div>
              {info && <p>{info}</p>}
              <p>{assigned.length ? assigned.map(g => g.name).join('、') : '未分组'}</p>
            </div>
            <div className="roster-actions">
              <IconAction icon={UsersRound} label={`编辑用户组 · ${member.username}`} disabled={disabled} onClick={() => onEditMembership(member)} />
              <IconAction icon={ContactRound} label={`编辑席位 · ${member.username}`} disabled={disabled} onClick={() => onEditSeat(member)} />
              {isOwner && !member.isOwner && member.userId !== userId &&
                <IconAction icon={member.isPermissionAdministrator ? ShieldMinus : ShieldPlus} label={`${adminAction} · ${member.username}`}
                  disabled={disabled} testId={`toggle-admin-${member.username}`} onClick={() => onToggleAdmin(member)} />}
            </div>
          </li>
        })}</ul>
        {results.length === 0 && !loading && <div className="roster-empty">没有符合条件的成员
          {(term || selectedFilter) && <button className="meeting-text-button" onClick={() => { setQuery(''); setGroupFilter('') }}>清除筛选</button>}</div>}
      </section>
      <section aria-labelledby="roster-groups-title" data-testid="groups-panel">
        <header className="roster-heading"><h2 id="roster-groups-title">用户组 <span>{groups.length}</span></h2></header>
        <p className="roster-help">将成员拖入用户组。同一成员可以加入多个组。</p>
        <ul className="roster-groups">{groups.map(group => {
          const canDrop = !!dragging && !disabled && !group.userIds.includes(dragging)
          return <li key={group.id} data-testid={`group-row-${group.name}`}
            className={`roster-group${target === group.id && canDrop ? ' is-over' : ''}`}
            onDragOver={e => {
              if (!canDrop || !e.dataTransfer.types.includes(memberType)) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
              setTarget(group.id)
            }} onDragLeave={e => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTarget('')
            }} onDrop={e => {
              e.preventDefault()
              if (canDrop && e.dataTransfer.getData(memberType) === dragging) onMembership(group.id, dragging, true)
              resetDrag()
            }}>
            <header><UsersRound size={17} aria-hidden="true" /><div><h3>{group.name}</h3>
              <small>{group.userIds.length} 名成员 · {group.permissionKeys.length} 项权限</small></div>
              <div className="roster-actions">
                <IconAction icon={Pencil} label={`编辑用户组「${group.name}」`} disabled={disabled}
                  testId={`edit-group-${group.name}`} onClick={() => onEditGroup(group)} />
                <IconAction icon={Trash2} label={`删除用户组「${group.name}」`} disabled={disabled} danger
                  testId={`delete-group-${group.name}`} onClick={() => onDeleteGroup(group)} />
              </div></header>
            {group.userIds.length ? <ul className="roster-group-people">{group.userIds.map(id => {
              const name = memberNames.get(id) ?? id
              return <li key={id}><span>{name}</span><IconAction icon={X} disabled={disabled} label={`从「${group.name}」移出 ${name}`}
                onClick={() => onMembership(group.id, id, false)} /></li>
            })}</ul> : <p className="roster-drop-empty">拖入成员</p>}
          </li>
        })}</ul>
        {groups.length === 0 && !loading && <p className="roster-empty">还没有用户组。新建用户组后即可分配成员。</p>}
      </section>
    </div>
  </div>
}

import { useMemo, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight, ChevronsUpDown, ClipboardCheck, ClipboardList, FileClock, Globe2,
  Files, Tags, LayoutDashboard, Mail, MailPlus, MessageSquare, PanelLeftClose, Plus,
  Clock, Ticket, Timer, UsersRound, FilePenLine, type LucideIcon,
} from 'lucide-react'
import type { MunusClient } from '../api/munusClient.ts'
import type { AccountResponse, JoinedWorkspaceResponse, WorkspaceAccessResponse, WorkspaceResponse } from '../api/types.ts'
import { ConferenceManagement, type ManagementTab } from './ConferenceManagement.tsx'
import { AcceptInvitationModal, CreateWorkspaceModal } from './WorkspaceModals.tsx'
import { InstructionTemplates, MessageTags, MessageTemplates } from './conference/ConferenceDesign.tsx'
import { Instructions, SubmissionControl } from './conference/Instructions.tsx'
import { Messages } from './conference/Messages.tsx'
import { useRoundState } from './conference/roundData.ts'
import { Rounds } from './conference/Rounds.tsx'
import { Overview, Audit } from './conference/Overview.tsx'
import { Timeline } from './conference/Timeline.tsx'
import { Registration } from './conference/Registration.tsx'
import { useConferenceQuery } from './conference/data.ts'
import { ReadState } from './conference/QueryState.tsx'
import { useInbox } from './conference/inboxState.ts'
import { getMeetingLayout, showMeetingContent, subscribeMeetingLayout } from '../dsh/conferenceBridge.ts'
import '../styles/meeting.css'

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
}

type Page = 'overview' | 'rounds' | 'timeline' | 'mine' | 'review' | 'messages' | 'audit' | 'templates' | 'messageTemplates' | 'tags' | 'registration' | ManagementTab
const navigation: { page: Page; label: string; icon: LucideIcon; section: string }[] = [
  { page: 'overview', label: '会议概览', icon: LayoutDashboard, section: '会议' },
  { page: 'rounds', label: '回合', icon: Timer, section: '会议' },
  { page: 'timeline', label: '时间轴', icon: Clock, section: '会议' },
  { page: 'mine', label: '我的指令', icon: ClipboardList, section: '信息流' },
  { page: 'messages', label: '会议消息', icon: Mail, section: '信息流' },
  { page: 'review', label: '指令批改', icon: ClipboardCheck, section: '信息流' },
  { page: 'members', label: '成员与用户组', icon: UsersRound, section: '会务' },
  { page: 'invitations', label: '邀请管理', icon: Ticket, section: '会务' },
  { page: 'registration', label: '报名', icon: FilePenLine, section: '会务' },
  { page: 'templates', label: '指令模板', icon: Files, section: '会议设置' },
  { page: 'messageTemplates', label: '消息模板', icon: MailPlus, section: '会议设置' },
  { page: 'tags', label: '消息标签', icon: Tags, section: '会议设置' },
  { page: 'audit', label: '操作日志', icon: FileClock, section: '会务' },
]

export function WorkbenchShell(props: WorkbenchShellProps) {
  const { workspaces, activeWorkspaceId, activeAccess, user, client } = props
  const workspace = workspaces.find(w => w.id === activeWorkspaceId)
  const { unread } = useInbox()
  const messageLabel = unread ? `会议消息（${unread} 条未读）` : '会议消息'
  const [selected, setSelected] = useState<Page>('overview')
  const layout = useSyncExternalStore(subscribeMeetingLayout, getMeetingLayout)
  const [modal, setModal] = useState<'create' | 'join' | null>(props.pendingInviteToken ? 'join' : null)
  const permitted = (key: string) => !!activeAccess?.permissionKeys.includes(key)
  const manage = !!(activeAccess?.isOwner || activeAccess?.isPermissionAdministrator)
  const canReview = permitted('conference.instructions.review')
  const canManageIntake = permitted('conference.instructions.intake.manage')
  const canPublish = permitted('conference.messages.publish')
  const canAdvance = permitted('conference.rounds.manage')
  const canManageTimeline = permitted('conference.timeline.manage')
  const visible: Record<Page, boolean> = {
    overview: true, rounds: canAdvance, timeline: canManageTimeline, mine: true, messages: true, review: canReview || canManageIntake,
    templates: permitted('conference.instructions.templates.manage'), tags: permitted('conference.messages.templates.manage'),
    messageTemplates: permitted('conference.messages.templates.manage'),
    members: manage || permitted('workspace.members.register'),
    registration: !!activeAccess?.enabledPlugins?.includes('registration') &&
      (permitted('registration.forms.manage') || permitted('registration.entries.review')),
    invitations: manage || permitted('workspace.invitations.manage'), audit: permitted('conference.audit.read'),
  }
  const links = navigation.filter(n => visible[n.page] && workspace)
  const sections = [...new Set(links.map(n => n.section))]
  const page = visible[selected] ? selected : 'overview'
  const role = activeAccess?.isOwner ? '所有者' : activeAccess?.isPermissionAdministrator ? '权限管理员' : '代表'
  const switchWorkspace = (id: string) => { setSelected('overview'); void props.onSelectWorkspace(id) }
  const visit = (next: Page | 'chat') => {
    if (next !== 'chat') setSelected(next)
    showMeetingContent(next !== 'chat')
  }
  const closeInvite = () => { setModal(null); props.onClearPendingInvite() }
  const selector = workspace && <label className="meeting-switch"><Globe2 size={18} />
    <span className="meeting-switch-name" aria-hidden="true">{workspace.name}</span><select value={workspace.id} aria-label="切换会议" title={workspace.name}
    data-testid="workspace-switcher-trigger" onChange={e => switchWorkspace(e.target.value)}>
    {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select><ChevronsUpDown size={14} /></label>
  return <>
    {layout.center && createPortal(<div className="meeting-app meeting-rail" data-testid="munus-workbench-shell">
    <aside className="meeting-sidebar" aria-label="会议导航">
      <div className="meeting-rail-heading"><strong>会议工作台</strong>
        <button className="meeting-icon-button" aria-label="收起会议栏" title="收起会议栏" onClick={props.onClose}><PanelLeftClose /></button></div>
      {selector}
      <nav><button aria-current={layout.inChat ? 'page' : undefined} onClick={() => visit('chat')}><MessageSquare />AI 对话</button>
        {!workspace && <button aria-current={layout.content ? 'page' : undefined} onClick={() => visit('overview')}><Globe2 />我的会议</button>}
        {sections.map(section => {
        const items = links.filter(n => n.section === section)
        return items.length > 0 && <section key={section} aria-label={section}><h2>{section}</h2>{items.map(({ page: id, label, icon: Icon }) =>
          <button key={id} title={id === 'messages' ? messageLabel : label} aria-label={id === 'messages' ? messageLabel : label}
            aria-current={layout.content && page === id ? 'page' : undefined} onClick={() => visit(id)}><Icon /><span>{label}</span>
            {id === 'messages' && unread > 0 && <span className="meeting-unread-count">{unread}</span>}</button>)}</section>
      })}</nav>
      <div className="meeting-sidebar-foot">
        <button title="创建会议" onClick={() => setModal('create')}><Plus /><span>创建会议</span></button>
        <button title="通过邀请加入" onClick={() => setModal('join')}><Ticket /><span>通过邀请加入</span></button>
      </div>
    </aside>
      <div className="meeting-mobile-nav">{selector}<select aria-label="选择会议栏目" value={layout.content ? page : layout.inChat ? 'chat' : ''} onChange={e => visit(e.target.value as Page | 'chat')}>
        {!layout.content && !layout.inChat && <option value="" disabled>会议栏目</option>}
        <option value="chat">AI 对话</option>
        {!workspace && <option value="overview">我的会议</option>}
        {sections.map(section => <optgroup key={section} label={section}>
          {links.filter(n => n.section === section).map(n => <option key={n.page} value={n.page}>
            {n.page === 'messages' && unread > 0 ? `会议消息 · ${unread > 99 ? '99+' : unread}` : n.label}</option>)}
        </optgroup>)}</select>
        <button aria-label="创建会议" title="创建会议" onClick={() => setModal('create')}><Plus /></button>
        <button aria-label="通过邀请加入" title="通过邀请加入" onClick={() => setModal('join')}><Ticket /></button>
        <button aria-label="收起会议栏" title="收起会议栏" onClick={props.onClose}><PanelLeftClose /></button></div>
    </div>, layout.center)}
    {layout.content && createPortal(<section className="meeting-app meeting-main">
      <div className="meeting-scroll" key={activeWorkspaceId ?? 'empty'}><div className="meeting-content">
        {props.workspaceBanner && <div className="meeting-banner" role="status">{props.workspaceBanner}<button onClick={props.onDismissBanner}>关闭</button></div>}
        {!workspace ? <div className="meeting-onboarding"><Globe2 size={38} strokeWidth={1.3} /><h1>我的会议</h1>
          <p>创建一场会议，或使用邀请加入已有会议。</p><div><button className="meeting-primary" onClick={() => setModal('create')}><Plus />创建会议</button>
          <button className="meeting-secondary" onClick={() => setModal('join')}>通过邀请加入<ArrowRight /></button></div></div> :
          !activeAccess ? (props.accessLoading ? <p role="status">正在读取会议…</p> : <button className="meeting-secondary" onClick={() => void props.onSelectWorkspace(workspace.id)}>重新读取会议权限</button>) :
          page === 'registration' ? <Registration client={client} workspace={workspace} access={activeAccess} /> :
          (page === 'members' || page === 'invitations') ?
            <ConferenceManagement key={page} client={client} workspace={workspace} access={activeAccess}
              currentUser={user} activeTab={page} onAccessChanged={props.onRefreshAccess} /> :
          <ConferenceBusiness client={client} workspace={workspace} role={role} user={user} page={page} go={setSelected} canReview={canReview}
            canManageIntake={canManageIntake} canPublish={canPublish} canAdvance={canAdvance} canManageTimeline={canManageTimeline} />}
      </div></div>
    </section>, layout.content)}
    {modal === 'create' && <CreateWorkspaceModal client={client} onClose={() => setModal(null)} onCreated={async w => {
      await props.onRefreshWorkspaces(w.id); setSelected('overview')
    }} />}
    {modal === 'join' && <AcceptInvitationModal client={client} initialToken={props.pendingInviteToken} onClose={closeInvite} onAccepted={props.onWorkspaceJoined} />}
  </>
}

function ConferenceBusiness({ client, workspace, role, user, page, go, canReview, canManageIntake, canPublish, canAdvance, canManageTimeline }: {
  client: MunusClient; workspace: WorkspaceResponse; role: string; user: AccountResponse; page: Exclude<Page, ManagementTab>
  go: (page: Page) => void; canReview: boolean; canManageIntake: boolean; canPublish: boolean; canAdvance: boolean; canManageTimeline: boolean
}) {
  const api = useMemo(() => client.conference(workspace.id), [client, workspace.id])
  const { roundChange } = useInbox()
  const live = useRoundState(api)
  const roundRevision = [roundChange, live.data?.version, live.data?.current?.id].join('/')
  const rounds = useConferenceQuery(workspace.id, api.rounds, undefined, roundRevision)
  if (page === 'templates') return <InstructionTemplates api={api} />
  if (page === 'messageTemplates') return <MessageTemplates api={api} />
  if (page === 'tags') return <MessageTags api={api} />
  if (page === 'audit') return <Audit api={api} />
  if (page === 'timeline') return <Timeline api={api} canManage={canManageTimeline} />
  if (page === 'overview') return <Overview api={api} name={workspace.name} role={role} userId={user.id} live={live} review={canReview}
    canPublish={canPublish} canAdvance={canAdvance} canManageTimeline={canManageTimeline} go={go} />
  if (!rounds.data) return <ReadState error={rounds.error} retry={rounds.refresh} />
  if (page === 'rounds') return <Rounds api={api} live={live} rounds={rounds.data} refresh={rounds.refresh} />
  if (page === 'messages') return <Messages api={api} userId={user.id} rounds={rounds.data} canPublish={canPublish} />
  if (page === 'review' && !canReview) return <div className="meeting-title"><h1>指令批改</h1><div><SubmissionControl api={api} /></div></div>
  return <Instructions key={page} api={api} rounds={rounds.data} userId={user.id}
    review={page === 'review'} canManageIntake={canManageIntake} />
}

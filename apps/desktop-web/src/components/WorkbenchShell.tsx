import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, Blocks, ChevronsUpDown, ClipboardCheck, ClipboardList, Compass, FileClock, Gavel, Globe2,
  Files, Landmark, Map as MapIcon, ScrollText, Shield, Tags, LayoutDashboard, LogIn, Mail, MailPlus, Menu, MessageSquare,
  PanelLeftClose, PanelLeftOpen, Plus, Clock, Ticket, Timer, UsersRound,
  FilePenLine, X, type LucideIcon,
} from 'lucide-react'
import { fetchDesktopPlugins, type DesktopPluginNavItem, type DesktopPluginsResponse } from '../api/desktopPlugins.ts'
import type { MunusClient } from '../api/munusClient.ts'
import type { AccountResponse, JoinedWorkspaceResponse, WorkspaceAccessResponse, WorkspaceResponse } from '../api/types.ts'
import { ConferenceManagement, type ManagementTab } from './ConferenceManagement.tsx'
import { PluginFrame } from './PluginFrame.tsx'
import { ShellFooter } from './ShellFooter.tsx'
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
import '../styles/meeting.css'

const DshWorkbenchHost = lazy(() =>
  import('../dsh/DshWorkbenchHost.tsx').then(module => ({ default: module.DshWorkbenchHost })),
)

export interface WorkbenchShellProps {
  dshEnabled: boolean
  surface: 'conference' | 'chat' | 'plugin'
  onSelectSurface: (next: 'conference' | 'chat' | 'plugin') => void
  chatMounted: boolean
  restoring: boolean
  client: MunusClient
  user: AccountResponse | null
  workspaces: WorkspaceResponse[]
  activeWorkspaceId: string | null
  activeAccess: WorkspaceAccessResponse | null
  accessLoading: boolean
  workspaceBanner: string | null
  pendingInviteToken: string
  onOpenAuth: () => void
  onLogout: () => void
  onOpenServerSettings?: () => void
  onOpenDesktopPlugins?: () => void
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

const pluginIconMap: Record<string, LucideIcon> = {
  landmark: Landmark,
  map: MapIcon,
  scroll: ScrollText,
  gavel: Gavel,
  shield: Shield,
  compass: Compass,
  blocks: Blocks,
}

export function WorkbenchShell(props: WorkbenchShellProps) {
  const { dshEnabled, surface, chatMounted, restoring, workspaces, activeWorkspaceId, activeAccess, user, client } = props
  const workspace = user ? workspaces.find(w => w.id === activeWorkspaceId) : undefined
  const { unread } = useInbox()
  const messageLabel = unread ? `会议消息（${unread} 条未读）` : '会议消息'
  const [selected, setSelected] = useState<Page>('overview')
  const [desktopPlugins, setDesktopPlugins] = useState<DesktopPluginsResponse>({
    plugins: [],
    userPluginsDirectory: '',
    displayOrigin: '',
  })
  const [activePluginKey, setActivePluginKey] = useState<string | null>(null)
  const [mountedPluginKeys, setMountedPluginKeys] = useState<string[]>([])
  const [collapsed, setCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [modal, setModal] = useState<'create' | 'join' | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void fetchDesktopPlugins(controller.signal).then(data => {
      if (!controller.signal.aborted) setDesktopPlugins(data)
    })
    return () => controller.abort()
  }, [])

  const pluginNavItems = useMemo<DesktopPluginNavItem[]>(
    () => desktopPlugins.plugins.flatMap(plugin =>
      plugin.workbench.map(entry => ({
        key: `${plugin.id}/${entry.id}`,
        plugin,
        entry,
      }))),
    [desktopPlugins.plugins],
  )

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
  const activeModal = modal ?? (user && props.pendingInviteToken ? 'join' : null)
  const railCollapsed = collapsed && !mobileNavOpen

  const switchWorkspace = (id: string) => {
    setSelected('overview')
    props.onSelectSurface('conference')
    setMobileNavOpen(false)
    void props.onSelectWorkspace(id)
  }

  const visit = (next: Page | 'chat') => {
    if (next === 'chat') {
      props.onSelectSurface('chat')
    } else {
      setSelected(next)
      props.onSelectSurface('conference')
    }
    setMobileNavOpen(false)
  }

  const visitPlugin = (key: string) => {
    setActivePluginKey(key)
    setMountedPluginKeys(prev => (prev.includes(key) ? prev : [...prev, key]))
    props.onSelectSurface('plugin')
    setMobileNavOpen(false)
  }

  const closeInvite = () => {
    setModal(null)
    props.onClearPendingInvite()
  }

  const renderWorkspaceSwitcher = (compact: boolean) => workspace && (
    <label className={`meeting-switch${compact ? ' is-compact' : ''}`} title={workspace.name}>
      <Globe2 size={17} />
      {!compact && <span className="meeting-switch-name" aria-hidden="true">{workspace.name}</span>}
      <select
        value={workspace.id}
        aria-label="切换会议"
        title={workspace.name}
        data-testid="workspace-switcher-trigger"
        onChange={e => switchWorkspace(e.target.value)}
      >
        {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
      {!compact && <ChevronsUpDown size={14} />}
    </label>
  )

  const activePluginItem = pluginNavItems.find(item => item.key === activePluginKey)
  const activeNavLabel = surface === 'chat'
    ? 'AI 对话'
    : surface === 'plugin'
      ? activePluginItem?.entry.label ?? '桌面插件'
      : !user
        ? '会议工作台'
        : !workspace
          ? '我的会议'
          : navigation.find(n => n.page === page)?.label ?? '会议概览'

  return (
    <main className="munus-shell" data-testid="munus-workbench-shell">
      <header className="munus-mobile-bar">
        <button
          type="button"
          className="meeting-icon-button"
          aria-label="打开导航菜单"
          aria-expanded={mobileNavOpen}
          onClick={() => setMobileNavOpen(true)}
        >
          <span className="munus-icon-badge-wrap">
            <Menu size={18} />
            {unread > 0 && <span className="meeting-unread-dot" aria-hidden="true" />}
          </span>
        </button>
        <div className="munus-mobile-title">
          <img src="/munus.svg" width={20} height={20} alt="" draggable={false} />
          <strong>{workspace ? workspace.name : 'Munus'}</strong>
          <span>{activeNavLabel}</span>
        </div>
        {dshEnabled && (
          <button
            type="button"
            className="meeting-icon-button"
            aria-label={surface === 'chat' ? '返回会议' : '打开 AI 对话'}
            title={surface === 'chat' ? '返回会议' : 'AI 对话'}
            onClick={() => {
              if (surface === 'chat') {
                if (user) visit(page)
                else props.onOpenAuth()
              } else {
                visit('chat')
              }
            }}
          >
            {surface === 'chat' ? <Globe2 size={18} /> : <MessageSquare size={18} />}
          </button>
        )}
      </header>

      {mobileNavOpen && (
        <div className="munus-mobile-backdrop" aria-hidden="true" onClick={() => setMobileNavOpen(false)} />
      )}

      <aside
        className="meeting-sidebar munus-sidebar"
        aria-label="主导航"
        data-collapsed={railCollapsed}
        data-mobile-open={mobileNavOpen}
      >
        <div className="meeting-rail-heading munus-sidebar-head">
          <button
            type="button"
            className="munus-brand-button"
            title={railCollapsed ? '展开侧栏' : 'Munus'}
            onClick={() => {
              if (railCollapsed) setCollapsed(false)
            }}
          >
            <img src="/munus.svg" width={22} height={22} alt="" draggable={false} />
            {!railCollapsed && <span className="munus-brand-wordmark">Munus</span>}
          </button>
          <button
            type="button"
            className="meeting-icon-button munus-collapse-btn"
            aria-label={railCollapsed ? '展开侧栏' : '收起侧栏'}
            title={railCollapsed ? '展开侧栏' : '收起侧栏'}
            onClick={() => setCollapsed(prev => !prev)}
          >
            {railCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
          <button
            type="button"
            className="meeting-icon-button munus-mobile-close-btn"
            aria-label="关闭导航菜单"
            onClick={() => setMobileNavOpen(false)}
          >
            <X />
          </button>
        </div>

        {renderWorkspaceSwitcher(railCollapsed)}

        <nav aria-label="会议与助手导航">
          {dshEnabled && (
            <button
              type="button"
              title="AI 对话"
              aria-label="AI 对话"
              aria-current={surface === 'chat' ? 'page' : undefined}
              onClick={() => visit('chat')}
            >
              <MessageSquare />
              {!railCollapsed && <span>AI 对话</span>}
            </button>
          )}

          {pluginNavItems.length > 0 && (
            <section aria-label="桌面插件">
              {!railCollapsed && <h2>桌面插件</h2>}
              {pluginNavItems.map(item => {
                const Icon = (item.entry.icon && pluginIconMap[item.entry.icon]) || Blocks
                return (
                  <button
                    key={item.key}
                    type="button"
                    title={item.entry.label}
                    aria-label={item.entry.label}
                    aria-current={surface === 'plugin' && activePluginKey === item.key ? 'page' : undefined}
                    onClick={() => visitPlugin(item.key)}
                  >
                    <Icon />
                    {!railCollapsed && <span>{item.entry.label}</span>}
                  </button>
                )
              })}
            </section>
          )}

          {!user && (
            <section aria-label="会议">
              {!railCollapsed && <h2>会议</h2>}
              <button
                type="button"
                title="登录会议工作台"
                aria-label="登录会议工作台"
                aria-current={surface === 'conference' ? 'page' : undefined}
                onClick={() => {
                  setMobileNavOpen(false)
                  props.onOpenAuth()
                }}
              >
                <Globe2 />
                {!railCollapsed && <span>登录会议工作台</span>}
              </button>
            </section>
          )}

          {user && !workspace && (
            <section aria-label="会议">
              {!railCollapsed && <h2>会议</h2>}
              <button
                type="button"
                title="我的会议"
                aria-label="我的会议"
                aria-current={surface === 'conference' ? 'page' : undefined}
                onClick={() => visit('overview')}
              >
                <Globe2 />
                {!railCollapsed && <span>我的会议</span>}
              </button>
            </section>
          )}

          {sections.map(section => {
            const items = links.filter(n => n.section === section)
            return items.length > 0 && (
              <section key={section} aria-label={section}>
                {!railCollapsed && <h2>{section}</h2>}
                {items.map(({ page: id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    title={id === 'messages' ? messageLabel : label}
                    aria-label={id === 'messages' ? messageLabel : label}
                    aria-current={surface === 'conference' && page === id ? 'page' : undefined}
                    onClick={() => visit(id)}
                  >
                    <span className="munus-icon-badge-wrap">
                      <Icon />
                      {railCollapsed && id === 'messages' && unread > 0 && (
                        <span className="meeting-unread-dot" aria-hidden="true" />
                      )}
                    </span>
                    {!railCollapsed && <span>{label}</span>}
                    {!railCollapsed && id === 'messages' && unread > 0 && (
                      <span className="meeting-unread-count">{unread}</span>
                    )}
                  </button>
                ))}
              </section>
            )
          })}
        </nav>

        {user && (
          <div className="meeting-sidebar-foot">
            <button
              type="button"
              title="创建会议"
              aria-label="创建会议"
              onClick={() => {
                setMobileNavOpen(false)
                setModal('create')
              }}
            >
              <Plus />
              {!railCollapsed && <span>创建会议</span>}
            </button>
            <button
              type="button"
              title="通过邀请加入"
              aria-label="通过邀请加入"
              onClick={() => {
                setMobileNavOpen(false)
                setModal('join')
              }}
            >
              <Ticket />
              {!railCollapsed && <span>通过邀请加入</span>}
            </button>
          </div>
        )}

        <ShellFooter
          user={user}
          collapsed={railCollapsed}
          onOpenAuth={() => {
            setMobileNavOpen(false)
            props.onOpenAuth()
          }}
          onLogout={() => {
            setMobileNavOpen(false)
            props.onLogout()
          }}
          onOpenServerSettings={props.onOpenServerSettings
            ? () => {
                setMobileNavOpen(false)
                props.onOpenServerSettings?.()
              }
            : undefined}
          onOpenDesktopPlugins={props.onOpenDesktopPlugins
            ? () => {
                setMobileNavOpen(false)
                props.onOpenDesktopPlugins?.()
              }
            : undefined}
        />
      </aside>

      <div className="munus-stage">
        {surface === 'conference' && (
          <section className="meeting-app meeting-main">
            {restoring && !user ? (
              <div className="munus-boot" role="status">
                <img src="/munus.svg" width={40} height={40} alt="" draggable={false} />
                <span>正在恢复登录会话…</span>
              </div>
            ) : !user ? (
              <div className="meeting-scroll">
                <div className="meeting-content">
                  <div className="meeting-onboarding">
                    <Globe2 size={38} strokeWidth={1.3} />
                    <h1>Munus 会议工作台</h1>
                    <p>登录账号以查看会议概览、提交或批改指令、收发会议消息。</p>
                    <div>
                      <button type="button" className="meeting-primary" onClick={props.onOpenAuth}>
                        <LogIn />登录或注册
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="meeting-scroll" key={activeWorkspaceId ?? 'empty'}>
                <div className="meeting-content">
                  {props.workspaceBanner && (
                    <div className="meeting-banner" role="status">
                      {props.workspaceBanner}
                      <button type="button" onClick={props.onDismissBanner}>关闭</button>
                    </div>
                  )}
                  {!workspace ? (
                    <div className="meeting-onboarding">
                      <Globe2 size={38} strokeWidth={1.3} />
                      <h1>我的会议</h1>
                      <p>创建一场会议，或使用邀请加入已有会议。</p>
                      <div>
                        <button type="button" className="meeting-primary" onClick={() => setModal('create')}>
                          <Plus />创建会议
                        </button>
                        <button type="button" className="meeting-secondary" onClick={() => setModal('join')}>
                          通过邀请加入<ArrowRight />
                        </button>
                      </div>
                    </div>
                  ) : !activeAccess ? (
                    props.accessLoading ? (
                      <p role="status">正在读取会议…</p>
                    ) : (
                      <button
                        type="button"
                        className="meeting-secondary"
                        onClick={() => void props.onSelectWorkspace(workspace.id)}
                      >
                        重新读取会议权限
                      </button>
                    )
                  ) : page === 'registration' ? (
                    <Registration client={client} workspace={workspace} access={activeAccess} />
                  ) : page === 'members' || page === 'invitations' ? (
                    <ConferenceManagement
                      key={page}
                      client={client}
                      workspace={workspace}
                      access={activeAccess}
                      currentUser={user}
                      activeTab={page}
                      onAccessChanged={props.onRefreshAccess}
                    />
                  ) : (
                    <ConferenceBusiness
                      client={client}
                      workspace={workspace}
                      role={role}
                      user={user}
                      page={page}
                      go={setSelected}
                      canReview={canReview}
                      canManageIntake={canManageIntake}
                      canPublish={canPublish}
                      canAdvance={canAdvance}
                      canManageTimeline={canManageTimeline}
                    />
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {dshEnabled && chatMounted && (
          <div className="munus-chat-pane" hidden={surface !== 'chat'}>
            <Suspense
              fallback={
                <div className="munus-boot" role="status">
                  <img src="/munus.svg" width={40} height={40} alt="" draggable={false} />
                  <span>正在打开 AI 对话…</span>
                </div>
              }
            >
              <DshWorkbenchHost />
            </Suspense>
          </div>
        )}

        {mountedPluginKeys.map(key => {
          const item = pluginNavItems.find(candidate => candidate.key === key)
          if (!item) return null
          return (
            <div
              key={item.key}
              className="munus-plugin-pane"
              hidden={surface !== 'plugin' || activePluginKey !== item.key}
            >
              <PluginFrame
                plugin={item.plugin}
                entry={item.entry}
                displayOrigin={desktopPlugins.displayOrigin}
                client={client}
                user={user}
                workspace={workspace}
                access={activeAccess}
              />
            </div>
          )
        })}
      </div>

      {user && activeModal === 'create' && (
        <CreateWorkspaceModal
          client={client}
          onClose={() => setModal(null)}
          onCreated={async w => {
            await props.onRefreshWorkspaces(w.id)
            setSelected('overview')
            props.onSelectSurface('conference')
          }}
        />
      )}
      {user && activeModal === 'join' && (
        <AcceptInvitationModal
          client={client}
          initialToken={props.pendingInviteToken}
          onClose={closeInvite}
          onAccepted={async w => {
            await props.onWorkspaceJoined(w)
            setSelected('overview')
            props.onSelectSurface('conference')
          }}
        />
      )}
    </main>
  )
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

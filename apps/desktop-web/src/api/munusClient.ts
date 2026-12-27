import type { RoundPlan, RoundStep, RoundState, RoundAction, RoundLoop } from './rounds.ts'
import type { ConferenceAttachment } from './conference.ts'
import type {
  AccountResponse,
  CreatedInvitationResponse,
  DelegateRow,
  GroupResponse,
  HealthResponse,
  InstalledPluginResponse,
  InvitationRegistrationResponse,
  InvitationResponse,
  JoinedWorkspaceResponse,
  PermissionCatalogResponse,
  ProblemDetails,
  SessionResponse,
  WorkspaceAccessResponse,
  WorkspaceMemberResponse,
  SeatDetails,
  WorkspaceResponse,
} from './types.ts'
import type { InstructionInput, TemplateSummary, PublishedTemplate, TemplateDefinition, MessageTag, MessageTemplate, MessageTemplateInput, MessageInput, AuditFilters, AuditRow, InstructionDetail, InstructionPage, MessageDetail, MessageRow, ConferenceUserOption, Round } from './conference.ts'
import type { AnchorPage, TimelineChange, TimelineState } from './timeline.ts'
import type { Application, Decision, RegistrationState } from './registration.ts'

export class MunusApiError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly fieldErrors: Readonly<Record<string, readonly string[]>> | undefined

  constructor(
    message: string,
    status: number,
    code?: string,
    fieldErrors?: Record<string, string[]>,
  ) {
    super(message)
    this.name = 'MunusApiError'
    this.status = status
    this.code = code
    this.fieldErrors = fieldErrors
  }
}

export function formatApiError(error: unknown, fallbackMessage: string): string {
  if (error instanceof MunusApiError) {
    if (error.fieldErrors) {
      const details = Object.values(error.fieldErrors).flat().filter(Boolean)
      if (details.length > 0) {
        return details.join('；')
      }
    }
    return error.message || fallbackMessage
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  return fallbackMessage
}

const windowStorageKey = 'munus.window-session.v1'
const desktopSessionEndpoint = '/_munus/session'
interface WindowBinding { key: string; workspaceId?: string }

// Only a window binding is saved locally. The bearer token stays in memory.

export class MunusClient {
  private accessToken: string | null = null
  private onUnauthorized: (() => void) | undefined

  private storage?: Storage
  private binding: WindowBinding | null = null
  private desktopSessionMode: 'disabled' | 'probe' | 'enabled' = 'disabled'
  private desktopBindingLoaded = false
  private desktopSync: Promise<void> = Promise.resolve()

  static forWindow(): MunusClient {
    const client = new MunusClient()
    if (typeof window !== 'undefined' && import.meta.env?.PROD === true) {
      client.desktopSessionMode = 'probe'
    }
    try {
      client.storage = window.localStorage
      const saved = JSON.parse(client.storage.getItem(windowStorageKey) ?? 'null')
      if (typeof saved?.key === 'string') {
        client.binding = { key: saved.key, workspaceId: saved.workspaceId }
      } else {
        const legacy = JSON.parse(window.sessionStorage.getItem(windowStorageKey) ?? 'null')
        if (typeof legacy?.key === 'string') {
          client.binding = { key: legacy.key, workspaceId: legacy.workspaceId }
          client.storage.setItem(windowStorageKey, JSON.stringify(client.binding))
          window.sessionStorage.removeItem(windowStorageKey)
        }
      }
    } catch { /* Windows with restricted storage can still sign in. */ }
    return client
  }

  get mayRestoreSession(): boolean {
    return this.binding !== null || this.desktopSessionMode !== 'disabled'
  }

  private saveBinding(binding: WindowBinding | null, syncDesktop = true) {
    this.binding = binding
    try {
      if (binding) this.storage?.setItem(windowStorageKey, JSON.stringify(binding))
      else this.storage?.removeItem(windowStorageKey)
    } catch { /* The current page remains usable if storage is unavailable. */ }
    if (syncDesktop && this.desktopSessionMode !== 'disabled') {
      this.enqueueDesktopSync(binding)
    }
  }

  private enqueueDesktopSync(binding: WindowBinding | null) {
    this.desktopSync = this.desktopSync.then(async () => {
      if (this.desktopSessionMode === 'disabled') return
      try {
        const response = binding
          ? await fetch(desktopSessionEndpoint, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ key: binding.key, workspaceId: binding.workspaceId ?? null }),
              cache: 'no-store',
            })
          : await fetch(desktopSessionEndpoint, { method: 'DELETE', cache: 'no-store' })
        if (response.status === 404 || response.status === 405) {
          this.desktopSessionMode = 'disabled'
        } else if (response.ok) {
          this.desktopSessionMode = 'enabled'
        }
      } catch {
        // Ignore transient local host sync errors.
      }
    })
  }

  private async loadDesktopBinding(signal: AbortSignal): Promise<void> {
    if (this.desktopSessionMode === 'disabled') return
    try {
      const response = await fetch(desktopSessionEndpoint, {
        method: 'GET',
        cache: 'no-store',
        signal,
      })
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
        if (response.status === 404 || response.status === 405 || response.ok) {
          this.desktopSessionMode = 'disabled'
        }
        return
      }
      this.desktopSessionMode = 'enabled'
      this.desktopBindingLoaded = true
      const saved = (await response.json()) as { key?: unknown; workspaceId?: unknown }
      if (signal.aborted || this.accessToken) return
      if (typeof saved.key === 'string' && saved.key) {
        this.saveBinding(
          {
            key: saved.key,
            workspaceId: typeof saved.workspaceId === 'string' && saved.workspaceId ? saved.workspaceId : undefined,
          },
          false,
        )
      } else {
        this.saveBinding(null, false)
      }
    } catch {
      // Fall back to browser storage when desktop session host is unavailable.
    }
  }

  get preferredWorkspaceId() { return this.binding?.workspaceId }

  rememberWorkspace(workspaceId: string | undefined) {
    if (this.binding && workspaceId !== this.binding.workspaceId) this.saveBinding({ ...this.binding, workspaceId })
  }

  async resumeSession(signal: AbortSignal): Promise<SessionResponse | null> {
    if (this.accessToken) return null
    if (!this.desktopBindingLoaded && this.desktopSessionMode !== 'disabled') {
      await this.loadDesktopBinding(signal)
      if (signal.aborted || this.accessToken) return null
    }
    const key = this.binding?.key
    if (!key) return null
    try {
      const session = await this.requestJson<SessionResponse>('/api/v1/auth/resume', {
        method: 'POST', authenticated: false, windowKey: key, signal,
      })
      return !signal.aborted && this.binding?.key === key && !this.accessToken ? session : null
    } catch (error) {
      if (signal.aborted || this.binding?.key !== key) return null
      if (!(error instanceof MunusApiError) || error.status !== 401) throw error
      this.saveBinding(null)
      return null
    }
  }

  private async startSession<T>(url: string, body: unknown): Promise<T> {
    const key = this.storage || this.desktopSessionMode !== 'disabled' ? crypto.randomUUID() : undefined
    const result = await this.requestJson<T>(url, { method: 'POST', authenticated: false, windowKey: key, body })
    if (key) this.saveBinding({ key })
    return result
  }

  setSession(token: string | null): void {
    this.accessToken = token
    if (!token) this.saveBinding(null)
  }

  setUnauthorizedHandler(handler: (() => void) | undefined): void {
    this.onUnauthorized = handler
  }

  hasSession(): boolean {
    return this.accessToken !== null
  }

  async checkHealth(signal?: AbortSignal): Promise<HealthResponse> {
    const response = await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal,
    })
    if (!response.ok) {
      throw new MunusApiError(`健康检查失败（HTTP ${response.status}）`, response.status)
    }
    return (await response.json()) as HealthResponse
  }

  async login(username: string, password: string, newPassword?: string): Promise<SessionResponse> {
    return this.startSession<SessionResponse>('/api/v1/auth/login', { username, password, newPassword })
  }

  async register(username: string, password: string): Promise<SessionResponse> {
    return this.startSession<SessionResponse>('/api/v1/auth/register', { username, password })
  }

  async registerWithInvitation(
    token: string,
    username: string,
    password: string,
  ): Promise<InvitationRegistrationResponse> {
    return this.startSession<InvitationRegistrationResponse>('/api/v1/invitations/register', { token, username, password })
  }

  async getMe(): Promise<AccountResponse> {
    return this.requestJson<AccountResponse>('/api/v1/auth/me', {
      method: 'GET',
      authenticated: true,
    })
  }

  async logout(): Promise<void> {
    const token = this.accessToken
    if (!token) return
    try {
      await this.requestEmpty('/api/v1/auth/logout', {
        method: 'POST',
        authenticated: true,
        suppressUnauthorizedCallback: true,
        windowKey: this.binding?.key,
      })
    } finally {
      if (this.accessToken === token) this.setSession(null)
    }
  }

  async acceptInvitation(token: string): Promise<JoinedWorkspaceResponse> {
    return this.requestJson<JoinedWorkspaceResponse>('/api/v1/invitations/accept', {
      method: 'POST',
      body: { token },
      authenticated: true,
    })
  }

  async listPlugins(signal?: AbortSignal): Promise<InstalledPluginResponse[]> {
    return this.requestJson<InstalledPluginResponse[]>('/api/v1/plugins', {
      method: 'GET',
      authenticated: true,
      signal,
    })
  }

  async listWorkspaces(): Promise<WorkspaceResponse[]> {
    return this.requestJson<WorkspaceResponse[]>('/api/v1/workspaces', {
      method: 'GET',
      authenticated: true,
    })
  }

  async createWorkspace(name: string): Promise<WorkspaceResponse> {
    return this.requestJson<WorkspaceResponse>('/api/v1/workspaces', {
      method: 'POST',
      body: { name },
      authenticated: true,
    })
  }

  async getWorkspace(workspaceId: string): Promise<WorkspaceResponse> {
    return this.requestJson<WorkspaceResponse>(`/api/v1/workspaces/${workspaceId}`, {
      method: 'GET',
      authenticated: true,
    })
  }

  async getWorkspaceAccess(workspaceId: string): Promise<WorkspaceAccessResponse> {
    return this.requestJson<WorkspaceAccessResponse>(`/api/v1/workspaces/${workspaceId}/access`, {
      method: 'GET',
      authenticated: true,
    })
  }

  registration(workspaceId: string) {
    const root = `/api/v1/workspaces/${workspaceId}/registration`
    const get = { authenticated: true, method: 'GET' }
    const post = { authenticated: true, method: 'POST' }
    return {
      state: (signal: AbortSignal) => this.requestJson<RegistrationState>(root, { ...get, signal }),
      enable: (enabled: boolean) => this.requestEmpty(root + '/enabled', { ...post, method: 'PUT', body: { enabled } }),
      save: (body: FormData) => this.requestEmpty(root + '/form', { ...post, method: 'PUT', body }),
      entries: (decision: string, page: number, receipt: string, signal: AbortSignal) =>
        this.requestJson<{ items: Application[]; total: number }>(root + '/entries?page=' + page +
          (decision ? '&decision=' + decision : '') + (receipt ? '&receipt=' + encodeURIComponent(receipt) : ''), { ...get, signal }),
      remove: (ids: string[]) => this.requestEmpty(root + '/remove', { ...post, body: { ids } }),
      review: (ids: string[], decision: Decision) => this.requestEmpty(root + '/review', { ...post, body: { ids, decision } }),
      exportRows: (ids: string[]) => this.requestJson<Pick<Application, 'id' | 'decision' | 'submittedAt' | 'answers'>[]>(
        root + '/export', { ...post, body: { ids } }),
      invite: (id: string) => this.requestJson<CreatedInvitationResponse>(root + '/entries/' + id + '/invitation', post),
      file: async (id: string) => (await this.send(root + '/files/' + id, { ...get, accept: '*/*' })).blob(),
    }
  }

  registerDelegates(workspaceId: string, rows: DelegateRow[], confirm: boolean, ids?: string[]) {
    const path = ids ? 'registration/admit' : 'members/register'
    return this.requestEmpty(`/api/v1/workspaces/${workspaceId}/${path}`, {
      method: 'POST', authenticated: true, body: { rows, confirm, ids },
    })
  }

  async listMembers(workspaceId: string): Promise<WorkspaceMemberResponse[]> {
    return this.requestJson<WorkspaceMemberResponse[]>(`/api/v1/workspaces/${workspaceId}/members`, {
      method: 'GET',
      authenticated: true,
    })
  }

  async updateSeat(workspaceId: string, userId: string, seat: SeatDetails) {
    await this.requestEmpty(`/api/v1/workspaces/${workspaceId}/members/${userId}/seat`, {
      method: 'PUT', authenticated: true, body: seat,
    })
  }

  async setPermissionAdministrator(
    workspaceId: string,
    userId: string,
    enabled: boolean,
  ): Promise<void> {
    await this.requestEmpty(
      `/api/v1/workspaces/${workspaceId}/permission-administrators/${userId}`,
      {
        method: 'PUT',
        body: { enabled },
        authenticated: true,
      },
    )
  }

  async getPermissionCatalog(workspaceId: string): Promise<PermissionCatalogResponse> {
    return this.requestJson<PermissionCatalogResponse>(
      `/api/v1/workspaces/${workspaceId}/permissions`,
      {
        method: 'GET',
        authenticated: true,
      },
    )
  }

  async listGroups(workspaceId: string): Promise<GroupResponse[]> {
    return this.requestJson<GroupResponse[]>(`/api/v1/workspaces/${workspaceId}/groups`, {
      method: 'GET',
      authenticated: true,
    })
  }

  async createGroup(
    workspaceId: string,
    name: string,
    permissionKeys: string[],
  ): Promise<GroupResponse> {
    return this.requestJson<GroupResponse>(`/api/v1/workspaces/${workspaceId}/groups`, {
      method: 'POST',
      body: { name, permissionKeys },
      authenticated: true,
    })
  }

  async updateGroup(
    workspaceId: string,
    groupId: string,
    name: string,
    permissionKeys: string[],
  ): Promise<GroupResponse> {
    return this.requestJson<GroupResponse>(`/api/v1/workspaces/${workspaceId}/groups/${groupId}`, {
      method: 'PUT',
      body: { name, permissionKeys },
      authenticated: true,
    })
  }

  async deleteGroup(workspaceId: string, groupId: string): Promise<void> {
    await this.requestEmpty(`/api/v1/workspaces/${workspaceId}/groups/${groupId}`, {
      method: 'DELETE',
      authenticated: true,
    })
  }

  async addGroupMember(workspaceId: string, groupId: string, userId: string): Promise<void> {
    await this.requestEmpty(
      `/api/v1/workspaces/${workspaceId}/groups/${groupId}/members/${userId}`,
      {
        method: 'PUT',
        authenticated: true,
      },
    )
  }

  async removeGroupMember(workspaceId: string, groupId: string, userId: string): Promise<void> {
    await this.requestEmpty(
      `/api/v1/workspaces/${workspaceId}/groups/${groupId}/members/${userId}`,
      {
        method: 'DELETE',
        authenticated: true,
      },
    )
  }

  async listInvitations(workspaceId: string): Promise<InvitationResponse[]> {
    return this.requestJson<InvitationResponse[]>(
      `/api/v1/workspaces/${workspaceId}/invitations`,
      {
        method: 'GET',
        authenticated: true,
      },
    )
  }

  async createInvitation(
    workspaceId: string,
    expiresInHours: number,
    groupIds: string[],
    maxUses = 1,
  ): Promise<CreatedInvitationResponse> {
    return this.requestJson<CreatedInvitationResponse>(
      `/api/v1/workspaces/${workspaceId}/invitations`,
      {
        method: 'POST',
        body: {
          expiresInHours,
          maxUses,
          ...(groupIds.length > 0 ? { groupIds } : {}),
        },
        authenticated: true,
      },
    )
  }

  async revokeInvitation(workspaceId: string, invitationId: string): Promise<void> {
    await this.requestEmpty(`/api/v1/workspaces/${workspaceId}/invitations/${invitationId}`, {
      method: 'DELETE',
      authenticated: true,
    })
  }

  async instructionContext(workspaceId: string, signal: AbortSignal) {
    return this.requestJson<SeatDetails & { userId: string; username: string;
      round: { id: string; name: string } | null; canReview: boolean; permissionKeys: string[] }>(
      `/api/v1/workspaces/${workspaceId}/instructions/context`, { method: 'GET', authenticated: true, signal })
  }

  conference(workspaceId: string) {
    const base = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}`
    const get = <T>(path: string, signal: AbortSignal) => this.requestJson<T>(base + path, { method: 'GET', authenticated: true, signal })
    const post = (path: string, body: unknown) => this.requestJson(base + path, { method: 'POST', authenticated: true, body })
    const submitWithFiles = (path: string, data: unknown, files?: File[]) => {
      if (!files?.length) return post(path, data)
      const form = new FormData()
      form.set('data', JSON.stringify(data))
      for (const file of files) form.append('files', file)
      return post('/attachments' + path, form)
    }
    const write = (path: string, method: string, body?: unknown) => this.requestJson(base + path, { method, authenticated: true, body })
    return {
      context: (signal: AbortSignal) => this.instructionContext(workspaceId, signal),
      events: (signal: AbortSignal) => this.send(base + '/events', { method: 'GET', authenticated: true, accept: 'text/event-stream', signal }),
      timeline: (signal: AbortSignal) => get<TimelineState>('/timeline', signal),
      timelineAnchors: (before: number | undefined, signal: AbortSignal) =>
        get<AnchorPage>('/timeline/anchors' + (before ? '?beforeVersion=' + before : ''), signal),
      changeTimeline: (change: TimelineChange) => post('/timeline/anchors', change),
      submissionSwitch: (signal: AbortSignal) => get<{ paused: boolean }>('/instructions/submission-switch', signal),
      setSubmissionPaused: (paused: boolean) => write('/instructions/submission-switch', 'PUT', { paused }),
      templates: (signal: AbortSignal) => get<TemplateSummary[]>('/instruction-templates', signal),
      template: (id: string, version: number | null, signal: AbortSignal) => get<PublishedTemplate>('/instruction-templates/' + id + (version ? '?version=' + version : ''), signal),
      saveTemplate: (definition: TemplateDefinition, prior?: {id: string; version: number}) => write('/instruction-templates' + (prior ? '/' + prior.id : ''), prior ? 'PUT' : 'POST', { definition, expectedVersion: prior?.version }),
      defaultTemplate: (id: string) => write('/instruction-templates/default', 'PUT', { id }),
      archiveTemplate: (id: string) => write('/instruction-templates/' + id, 'DELETE'),
      messageTemplates: (signal: AbortSignal) => get<MessageTemplate[]>('/message-templates', signal),
      saveMessageTemplate: (draft: MessageTemplateInput, prior?: MessageTemplate) =>
        write('/message-templates' + (prior ? '/' + prior.id : ''), prior ? 'PUT' : 'POST', { ...draft, expectedVersion: prior?.version }),
      archiveMessageTemplate: (id: string) => write('/message-templates/' + id, 'DELETE'),
      tags: (signal: AbortSignal, includeArchived = false) => get<MessageTag[]>('/message-tags?includeArchived=' + includeArchived, signal),
      saveTag: (name: string, id?: string) => write('/message-tags' + (id ? '/' + id : ''), id ? 'PATCH' : 'POST', { name }),
      archiveTag: (id: string) => write('/message-tags/' + id, 'DELETE'),
      rounds: (signal: AbortSignal) => get<Round[]>('/rounds', signal),
      roundState: (signal: AbortSignal) => get<RoundState>('/rounds/state', signal),
      roundPlan: (signal: AbortSignal) => get<RoundPlan>('/rounds/plan', signal),
      publishRoundPlan: (expectedVersion: number, steps: RoundStep[], loop: RoundLoop | null) => write('/rounds/plan', 'PUT', { expectedVersion, steps, loop }),
      controlRound: (expectedVersion: number, action: RoundAction, seconds?: number) => post('/rounds/control', { expectedVersion, action, seconds }),
      advance: (previousRoundId: string | null, name?: string) => post('/rounds', { previousRoundId, name }),
      instructions: (params: URLSearchParams, signal: AbortSignal) => get<InstructionPage>('/instructions/search?' + params, signal),
      instructionSubmitters: (signal: AbortSignal) => get<ConferenceUserOption[]>('/instructions/submitters', signal),
      detail: (id: string, signal: AbortSignal) => get<InstructionDetail>(`/instructions/${id}`, signal),
      submit: (body: InstructionInput & { roundId: string | null }, files?: File[]) => submitWithFiles('/instructions', body, files),
      revise: (id: string, body: InstructionInput & { expectedVersion: number }, files?: File[]) => submitWithFiles(`/instructions/${id}/revisions`, body, files),
      attachments: (kind: 'messages' | 'instructions', id: string, signal: AbortSignal) =>
        get<ConferenceAttachment[]>(`/attachments/${kind}/${id}`, signal),
      downloadAttachment: async (kind: 'messages' | 'instructions', id: string, fileId: string) =>
        (await this.send(`${base}/attachments/${kind}/${id}/${fileId}`, { method: 'GET', authenticated: true, accept: '*/*' })).blob(),
      review: (id: string, body: { expectedVersion: number; decision: string | null; feedback: string; internalNote: string }) => post(`/instructions/${id}/reviews`, body),
      messages: (signal: AbortSignal, filters?: URLSearchParams) => get<MessageRow[]>('/messages' + (filters?.size ? '?' + filters : ''), signal),
      messageSenders: (signal: AbortSignal) => get<ConferenceUserOption[]>('/messages/senders', signal),
      message: (id: string, signal: AbortSignal) => get<MessageDetail>(`/messages/${id}`, signal),
      markRead: (id: string) => this.requestEmpty(base + '/messages/' + id + '/read', { method: 'PUT', authenticated: true }),
      recipients: (signal: AbortSignal) => get<ConferenceUserOption[]>('/messages/recipients', signal),
      publish: (body: MessageInput, files?: File[]) => submitWithFiles('/messages', body, files),
      revoke: (id: string) => this.requestEmpty(base + '/messages/' + id, { method: 'DELETE', authenticated: true }),
      audit: (params: URLSearchParams, signal: AbortSignal) => get<AuditRow[]>('/audit?' + params, signal),
      auditFilters: (signal: AbortSignal) => get<AuditFilters>('/audit/filters', signal),
    }
  }

  async invokeInstructionTool(workspaceId: string, tool: string, args: Record<string, unknown>, signal: AbortSignal) {
    const base = `/api/v1/workspaces/${workspaceId}/instructions`
    const options = { authenticated: true, source: 'agent' as const, signal }
    if (tool === 'list_instruction') {
      const query = new URLSearchParams()
      for (const key of ['query', 'round', 'submitterId', 'from', 'to', 'mode', 'limit', 'cursor']) {
        if (args[key] != null) query.set(key, String(args[key]))
      }
      if (Array.isArray(args.statuses)) for (const status of args.statuses) query.append('statuses', String(status))
      return this.requestJson(base + '/search?' + query, { ...options, method: 'GET' })
    }
    const root = `/api/v1/workspaces/${workspaceId}`
    const uuid = (value: unknown) => {
      if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value))
        throw new Error('请选择有效的记录编号。')
      return value
    }
    const send = (path: string, method = 'GET', body?: unknown) => this.requestJson(root + path, { ...options, method, body })
    switch (tool) {
      case 'get_registration_form': return send('/registration')
      case 'save_registration_form': {
        const current = await this.requestJson<RegistrationState>(root + '/registration', { ...options, method: 'GET' })
        if (!current.enabled) throw new Error('本会尚未启用报名。')
        if (current.published && args.publish !== true) throw new Error('报名表已发布，请在对话中起草修改，确认后再发布。')
        const body = new FormData()
        body.set('data', JSON.stringify({ version: args.expectedVersion, definition: args.definition,
          publish: args.publish === true, closesAt: args.closesAt ?? current.closesAt, removeTemplate: false }))
        await this.requestEmpty(root + '/registration/form', { ...options, method: 'PUT', body })
        return send('/registration')
      }
      case 'analyze_registration': return send('/registration/analysis', 'POST', args)
      case 'get_round_state': return send('/rounds/state')
      case 'get_round_plan': return send('/rounds/plan')
      case 'publish_round_plan': return send('/rounds/plan', 'PUT', args)
      case 'control_round': return send('/rounds/control', 'POST', args)
      case 'get_timeline': return send('/timeline')
      case 'list_time_anchors': {
        const query = new URLSearchParams()
        for (const key of ['beforeVersion', 'limit']) if (args[key] != null) query.set(key, String(args[key]))
        return send('/timeline/anchors?' + query)
      }
      case 'update_timeline': return send('/timeline/anchors', 'POST', args)
      case 'get_instruction_intake': return send('/instructions/submission-switch')
      case 'set_instruction_intake': return send('/instructions/submission-switch', 'PUT', { paused: args.paused })
      case 'list_instruction_templates': return { items: await send('/instruction-templates') }
      case 'get_instruction_template': return send('/instruction-templates/' + uuid(args.id) + (args.version ? '?version=' + Number(args.version) : ''))
      case 'publish_instruction_template': return send('/instruction-templates' + (args.id ? '/' + uuid(args.id) : ''), args.id ? 'PUT' : 'POST',
        { definition: args.definition, expectedVersion: args.expectedVersion })
      case 'set_default_instruction_template': return send('/instruction-templates/default', 'PUT', { id: uuid(args.id) })
      case 'archive_instruction_template': return send('/instruction-templates/' + uuid(args.id), 'DELETE')
      case 'list_message_templates': return { items: await send('/message-templates') }
      case 'save_message_template': return send('/message-templates' + (args.id ? '/' + uuid(args.id) : ''), args.id ? 'PUT' : 'POST',
        { name: args.name, title: args.title, content: args.content, expectedVersion: args.expectedVersion })
      case 'archive_message_template': return send('/message-templates/' + uuid(args.id), 'DELETE')
      case 'list_message_tags': return { items: await send('/message-tags?includeArchived=' + (args.includeArchived === true)) }
      case 'manage_message_tag': {
        if (args.action === 'create') return send('/message-tags', 'POST', { name: args.name })
        const path = '/message-tags/' + uuid(args.id)
        if (args.action === 'rename') return send(path, 'PATCH', { name: args.name })
        if (args.action === 'archive') return send(path, 'DELETE')
        throw new Error('请选择有效的标签操作。')
      }
      case 'list_message_recipients': return { items: await send('/messages/recipients') }
      case 'list_messages': {
        const query = new URLSearchParams({ limit: String(args.limit ?? 20) })
        for (const key of ['query', 'senderId', 'tagId', 'roundId', 'audience', 'from', 'to', 'offset']) {
          if (args[key] != null) query.set(key, String(args[key]))
        }
        return { items: await send('/messages?' + query) }
      }
      case 'get_message': return send('/messages/' + uuid(args.id))
      case 'publish_message': return send('/messages', 'POST', args)
    }
    const { id, includeHistory, ...body } = args
    if (tool === 'submit_instruction') return this.requestJson(base, { ...options, method: 'POST', body })
    if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
      throw new Error('请选择有效的指令编号。')
    if (tool === 'get_instruction')
      return this.requestJson(`${base}/${id}?includeHistory=${includeHistory === true}`, { ...options, method: 'GET' })
    if (tool === 'resubmit_instruction' || tool === 'review_instruction') {
      const operation = tool === 'resubmit_instruction' ? 'revisions' : 'reviews'
      return this.requestJson(`${base}/${id}/${operation}`, { ...options, method: 'POST', body })
    }
    throw new Error('未知的会议工具。')
  }

  private async requestJson<T>(
    url: string,
    options: RequestOptions,
  ): Promise<T> {
    const response = await this.send(url, options)
    return (await response.json()) as T
  }

  private async requestEmpty(
    url: string,
    options: RequestOptions,
  ): Promise<void> {
    await this.send(url, options)
  }

  private async send(
    url: string,
    options: RequestOptions,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: options.accept ?? 'application/json, application/problem+json',
      'X-Munus-Client': options.source ?? 'ui',
    }
    if (options.windowKey) headers['X-Munus-Window'] = options.windowKey
    if (options.body !== undefined && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json'
    }
    const token = this.accessToken
    if (options.authenticated) {
      if (!this.accessToken) {
        this.onUnauthorized?.()
        throw new MunusApiError('登录会话无效或已过期，请重新登录。', 401, 'session_missing')
      }
      headers.Authorization = `Bearer ${this.accessToken}`
    }

    const response = await fetch(url, {
      method: options.method,
      headers,
      cache: 'no-store',
      signal: options.signal,
      ...(options.body !== undefined ? { body: options.body instanceof FormData ? options.body : JSON.stringify(options.body) } : {}),
    })

    if (!response.ok) {
      const problem = await tryParseProblem(response)
      if (response.status === 401 && options.authenticated && !options.suppressUnauthorizedCallback && this.accessToken === token) {
        this.setSession(null)
        this.onUnauthorized?.()
      }
      throw new MunusApiError(
        buildLocalizedErrorMessage(response.status, problem),
        response.status,
        problem?.code,
        problem?.errors,
      )
    }

    return response
  }
}

interface RequestOptions {
  accept?: string
  windowKey?: string
  method: string
  body?: unknown
  authenticated: boolean
  suppressUnauthorizedCallback?: boolean
  source?: 'agent'
  signal?: AbortSignal
}

async function tryParseProblem(response: Response): Promise<ProblemDetails | undefined> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('json')) {
    return undefined
  }
  try {
    const problem = await response.json()
    return typeof problem === 'string' ? { detail: problem } : problem
  } catch {
    return undefined
  }
}

function buildLocalizedErrorMessage(status: number, problem?: ProblemDetails): string {
  const code = problem?.code
  if (status === 401) {
    return code === 'invalid_credentials'
      ? '用户名或密码错误。'
      : '会话已过期或被撤销，请重新登录。'
  }
  if (status === 403) {
    return '当前账号或工作区角色权限不足，无法执行此操作。'
  }
  if (status === 409) {
    if (code === 'username_taken') return '该用户名已被占用，请更换其他用户名。'
    if (code === 'already_a_member') return '当前账号已是该工作区成员。'
    if (code === 'group_name_taken') return '该工作区中已存在同名用户组。'
    return problem?.detail ?? problem?.title ?? '操作与现有状态冲突。'
  }
  if (status === 410) {
    return '邀请无效、已过期、已撤销或使用次数已用完。'
  }
  if (status === 429) {
    return '请求过于频繁，请稍后再试。'
  }
  if (problem?.errors) {
    const messages = Object.values(problem.errors).flat().filter(Boolean)
    if (messages.length > 0) {
      return messages.join('；')
    }
  }
  return problem?.detail ?? problem?.title ?? `请求失败（HTTP ${status}）`
}

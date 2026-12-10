import type {
  AccountResponse,
  AdminDirectory,
  CreatedInvitationResponse,
  GroupResponse,
  HealthResponse,
  InvitationRegistrationResponse,
  InvitationResponse,
  JoinedWorkspaceResponse,
  PermissionCatalogResponse,
  ProblemDetails,
  SessionResponse,
  WorkspaceAccessResponse,
  WorkspaceMemberResponse,
  WorkspaceResponse,
} from './types.ts'
import type { AuditFilters, AuditRow, InstructionDetail, InstructionPage, MessageDetail, MessageRow, MessageUser, Round } from './conference.ts'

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

/**
 * In-memory Munus API client.
 * Keeps the bearer token strictly inside a private field—never in web storage,
 * cookies, console output, or DSH globals.
 */
export class MunusClient {
  private accessToken: string | null = null
  private onUnauthorized: (() => void) | undefined

  setSession(token: string | null): void {
    this.accessToken = token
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

  async login(username: string, password: string): Promise<SessionResponse> {
    return this.requestJson<SessionResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: { username, password },
      authenticated: false,
    })
  }

  async register(username: string, password: string): Promise<SessionResponse> {
    return this.requestJson<SessionResponse>('/api/v1/auth/register', {
      method: 'POST',
      body: { username, password },
      authenticated: false,
    })
  }

  async registerWithInvitation(
    token: string,
    username: string,
    password: string,
  ): Promise<InvitationRegistrationResponse> {
    return this.requestJson<InvitationRegistrationResponse>('/api/v1/invitations/register', {
      method: 'POST',
      body: { token, username, password },
      authenticated: false,
    })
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
      })
    } finally {
      if (this.accessToken === token) this.accessToken = null
    }
  }

  async acceptInvitation(token: string): Promise<JoinedWorkspaceResponse> {
    return this.requestJson<JoinedWorkspaceResponse>('/api/v1/invitations/accept', {
      method: 'POST',
      body: { token },
      authenticated: true,
    })
  }

  async listWorkspaces(): Promise<WorkspaceResponse[]> {
    return this.requestJson<WorkspaceResponse[]>('/api/v1/workspaces', {
      method: 'GET',
      authenticated: true,
    })
  }

  getAdminDirectory(signal?: AbortSignal) {
    return this.requestJson<AdminDirectory>('/api/v1/admin/directory', { method: 'GET', authenticated: true, signal })
  }

  createAccount(username: string, password: string) {
    return this.requestJson<AccountResponse>('/api/v1/admin/users', {
      method: 'POST', authenticated: true, body: { username, password },
    })
  }

  createConferenceFor(name: string, ownerId: string) {
    return this.requestJson<WorkspaceResponse>('/api/v1/admin/workspaces', {
      method: 'POST', authenticated: true, body: { name, ownerId },
    })
  }

  placeUser(userId: string, fromWorkspaceId: string | null, toWorkspaceId: string, successorId: string | null) {
    return this.requestEmpty(`/api/v1/admin/users/${userId}/placement`, {
      method: 'POST', authenticated: true, body: { fromWorkspaceId, toWorkspaceId, successorId },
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

  async listMembers(workspaceId: string): Promise<WorkspaceMemberResponse[]> {
    return this.requestJson<WorkspaceMemberResponse[]>(`/api/v1/workspaces/${workspaceId}/members`, {
      method: 'GET',
      authenticated: true,
    })
  }

  async updateSeat(workspaceId: string, userId: string, representation: string, roleName: string) {
    await this.requestEmpty(`/api/v1/workspaces/${workspaceId}/members/${userId}/seat`, {
      method: 'PUT', authenticated: true, body: { representation, roleName },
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
    return this.requestJson<{ userId: string; representation: string | null; roleName: string | null;
      round: { id: string; name: string } | null; canReview: boolean }>(
      `/api/v1/workspaces/${workspaceId}/instructions/context`, { method: 'GET', authenticated: true, signal })
  }

  conference(workspaceId: string) {
    const base = `/api/v1/workspaces/${encodeURIComponent(workspaceId)}`
    const get = <T>(path: string, signal: AbortSignal) => this.requestJson<T>(base + path, { method: 'GET', authenticated: true, signal })
    const post = (path: string, body: unknown) => this.requestJson(base + path, { method: 'POST', authenticated: true, body })
    return {
      rounds: (signal: AbortSignal) => get<Round[]>('/rounds', signal),
      advance: (previousRoundId: string | null, name?: string) => post('/rounds', { previousRoundId, name }),
      instructions: (params: URLSearchParams, signal: AbortSignal) => get<InstructionPage>('/instructions/search?' + params, signal),
      detail: (id: string, signal: AbortSignal) => get<InstructionDetail>(`/instructions/${id}`, signal),
      submit: (body: { title: string; content: string; roundId: string | null }) => post('/instructions', body),
      revise: (id: string, body: { expectedVersion: number; title: string; content: string; type: string | null }) => post(`/instructions/${id}/revisions`, body),
      review: (id: string, body: { expectedVersion: number; decision: string | null; feedback: string; internalNote: string }) => post(`/instructions/${id}/reviews`, body),
      messages: (signal: AbortSignal, filters?: URLSearchParams) => get<MessageRow[]>('/messages' + (filters?.size ? '?' + filters : ''), signal),
      messageSenders: (signal: AbortSignal) => get<MessageUser[]>('/messages/senders', signal),
      message: (id: string, signal: AbortSignal) => get<MessageDetail>(`/messages/${id}`, signal),
      recipients: (signal: AbortSignal) => get<MessageUser[]>('/messages/recipients', signal),
      publish: (body: { title: string; content: string; roundId: string | null; audience: string; recipients: { userId: string }[] }) => post('/messages', body),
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
      for (const key of ['query', 'round', 'submitterId', 'mode', 'limit', 'cursor']) {
        if (args[key] != null) query.set(key, String(args[key]))
      }
      if (Array.isArray(args.statuses)) for (const status of args.statuses) query.append('statuses', String(status))
      return this.requestJson(base + '/search?' + query, { ...options, method: 'GET' })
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
    options: {
      method: string
      body?: unknown
      authenticated: boolean
      suppressUnauthorizedCallback?: boolean
    },
  ): Promise<void> {
    await this.send(url, options)
  }

  private async send(
    url: string,
    options: RequestOptions,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/json, application/problem+json',
      'X-Munus-Client': options.source ?? 'ui',
    }
    if (options.body !== undefined) {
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
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    })

    if (!response.ok) {
      const problem = await tryParseProblem(response)
      if (response.status === 401 && options.authenticated && !options.suppressUnauthorizedCallback && this.accessToken === token) {
        this.accessToken = null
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

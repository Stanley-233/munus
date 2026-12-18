export interface AccountResponse {
  id: string
  username: string
  isInstanceAdministrator: boolean
}

export interface SessionResponse {
  accessToken: string
  expiresAt: string
  user: AccountResponse
}

export interface InstalledPluginResponse {
  id: string
  name: string
  description: string
  version: string | null
  external: boolean
  enabled: boolean
}

export interface WorkspaceResponse {
  id: string
  name: string
  ownerId: string
  isOwner: boolean
  isPermissionAdministrator: boolean
}

export interface WorkspaceAccessResponse {
  enabledPlugins?: string[]
  isOwner: boolean
  isPermissionAdministrator: boolean
  permissionKeys: string[]
}

export interface SeatDetails {
  representation: string | null
  seatShortName: string | null
  roleName: string | null
}

export interface WorkspaceMemberResponse extends SeatDetails {
  userId: string
  username: string
  isOwner: boolean
  isPermissionAdministrator: boolean
}

export interface DelegateRow extends SeatDetails {
  username: string
  password: string
  groupId: string | null
}

export interface PermissionDefinition {
  key: string
  name: string
  description: string
}

export interface PermissionBundle {
  key: string
  name: string
  description: string
  recommendedFor: string | null
  permissionKeys: string[]
}

export interface PermissionCatalogResponse {
  permissions: PermissionDefinition[]
  bundles: PermissionBundle[]
}

export interface GroupResponse {
  id: string
  name: string
  permissionKeys: string[]
  userIds: string[]
}

export type InvitationStatus = 'pending' | 'redeemed' | 'revoked' | 'expired'

export interface InvitationResponse {
  id: string
  maxUses: number
  useCount: number
  createdBy: string
  expiresAt: string
  groupIds: string[]
  status: InvitationStatus
  redeemedBy: string | null
}

export interface CreatedInvitationResponse {
  token: string
  invitation: InvitationResponse
}

export interface JoinedWorkspaceResponse {
  id: string
  name: string
}

export interface InvitationRegistrationResponse {
  session: SessionResponse
  workspace: JoinedWorkspaceResponse
}

export interface HealthResponse {
  status: string
}

export interface ProblemDetails {
  title?: string
  detail?: string
  status?: number
  code?: string
  errors?: Record<string, string[]>
}

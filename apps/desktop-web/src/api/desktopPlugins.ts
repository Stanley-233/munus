export type MunusDataScope =
  | 'conference.read'
  | 'timeline.read'
  | 'rounds.read'
  | 'messages.read'
  | 'messages.publish'

export interface DesktopWorkbenchEntry {
  id: string
  label: string
  entry: string
  icon?: string | null
}

export interface DesktopPluginMetadata {
  id: string
  name: string
  version: string
  minDesktopVersion: string
  description: string
  workbench: DesktopWorkbenchEntry[]
  munusDataScopes: MunusDataScope[]
}

export interface DesktopPluginSourceRecord {
  pluginId: string
  sourceKind: 'github' | 'zip' | string
  repository?: string | null
  releaseTag?: string | null
  releaseUrl?: string | null
  version: string
  installedAtMs: number
}

export interface PendingInstallDetail {
  id: string
  name: string
  version: string
  action: 'installed' | 'upgraded' | 'reinstalled' | 'downgraded' | string
  repository?: string | null
  releaseTag?: string | null
}

export interface DesktopPluginsResponse {
  plugins: DesktopPluginMetadata[]
  userPluginsDirectory: string
  displayOrigin: string
  sources?: Record<string, DesktopPluginSourceRecord>
  pendingInstalls?: string[]
  pendingRemovals?: string[]
  pendingInstallDetails?: Record<string, PendingInstallDetail>
  bundledPluginIds?: string[]
  canRestart?: boolean
}

export interface InstallPluginResult {
  metadata: DesktopPluginMetadata
  pendingRestart: boolean
  action: 'installed' | 'upgraded' | 'reinstalled' | 'downgraded'
  repository?: string | null
  releaseTag?: string | null
}

export interface UpdateCheckResult {
  pluginId: string
  currentVersion: string
  latestTag?: string | null
  latestVersion?: string | null
  releaseUrl?: string | null
  hasUpdate: boolean
  hasZipAsset: boolean
  pendingVersion?: string | null
}

export class PluginVersionConflictError extends Error {
  readonly code: 'same_version' | 'downgrade_blocked'
  readonly pluginName: string
  readonly currentVersion: string
  readonly targetVersion: string

  constructor(
    code: 'same_version' | 'downgrade_blocked',
    pluginName: string,
    currentVersion: string,
    targetVersion: string,
    message: string,
  ) {
    super(message)
    this.name = 'PluginVersionConflictError'
    this.code = code
    this.pluginName = pluginName
    this.currentVersion = currentVersion
    this.targetVersion = targetVersion
  }
}

export interface DesktopPluginNavItem {
  key: string
  plugin: DesktopPluginMetadata
  entry: DesktopWorkbenchEntry
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data = (await response.json()) as { title?: string; detail?: string }
    if (data.title) return data.title
    if (data.detail) return data.detail
  } catch { /* ignore */ }
  return `${fallback}（HTTP ${response.status}）`
}

async function readInstallError(response: Response, fallback: string): Promise<Error> {
  try {
    const data = (await response.json()) as {
      code?: string
      title?: string
      detail?: string
      pluginName?: string
      currentVersion?: string
      targetVersion?: string
    }
    if (
      response.status === 409 &&
      (data.code === 'same_version' || data.code === 'downgrade_blocked')
    ) {
      return new PluginVersionConflictError(
        data.code,
        data.pluginName ?? '',
        data.currentVersion ?? '',
        data.targetVersion ?? '',
        data.title ?? fallback,
      )
    }
    if (data.title) return new Error(data.title)
    if (data.detail) return new Error(data.detail)
  } catch { /* ignore */ }
  return new Error(`${fallback}（HTTP ${response.status}）`)
}

export async function fetchDesktopPlugins(signal?: AbortSignal): Promise<DesktopPluginsResponse> {
  try {
    const response = await fetch('/_munus/desktop-plugins', {
      cache: 'no-store',
      signal,
    })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
      return { plugins: [], userPluginsDirectory: '', displayOrigin: '' }
    }
    return (await response.json()) as DesktopPluginsResponse
  } catch {
    return { plugins: [], userPluginsDirectory: '', displayOrigin: '' }
  }
}

export async function installDesktopPluginFromGitHub(
  repository: string,
  force = false,
): Promise<InstallPluginResult> {
  const response = await fetch('/_munus/desktop-plugins/install-github', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repository, force }),
  })
  if (!response.ok) throw await readInstallError(response, '从 GitHub 安装插件失败')
  return (await response.json()) as InstallPluginResult
}

export async function installDesktopPluginFromZip(
  file: File,
  force = false,
): Promise<InstallPluginResult> {
  const form = new FormData()
  form.append('file', file)
  const url = force ? '/_munus/desktop-plugins/install-zip?force=true' : '/_munus/desktop-plugins/install-zip'
  const response = await fetch(url, {
    method: 'POST',
    body: form,
  })
  if (!response.ok) throw await readInstallError(response, '从本地压缩包安装插件失败')
  return (await response.json()) as InstallPluginResult
}

export async function checkDesktopPluginUpdate(pluginId: string): Promise<UpdateCheckResult> {
  const response = await fetch(`/_munus/desktop-plugins/${encodeURIComponent(pluginId)}/check-update`, {
    method: 'POST',
  })
  if (!response.ok) throw new Error(await readErrorMessage(response, '检查更新失败'))
  return (await response.json()) as UpdateCheckResult
}

export async function uninstallDesktopPlugin(pluginId: string): Promise<{ id: string; pendingRestart: boolean }> {
  const response = await fetch(`/_munus/desktop-plugins/${encodeURIComponent(pluginId)}`, {
    method: 'DELETE',
  })
  if (!response.ok) throw new Error(await readErrorMessage(response, '卸载插件失败'))
  return (await response.json()) as { id: string; pendingRestart: boolean }
}

export async function openDesktopPluginsFolder(): Promise<void> {
  const response = await fetch('/_munus/desktop-plugins/open-folder', { method: 'POST' })
  if (!response.ok) throw new Error(await readErrorMessage(response, '无法打开插件目录'))
}

export async function restartDesktopForPlugins(): Promise<void> {
  const response = await fetch('/_munus/desktop-plugins/restart', { method: 'POST' })
  if (!response.ok) throw new Error(await readErrorMessage(response, '自动重启失败'))
}

export async function openDesktopDisplay(
  pluginId: string,
  path: string,
  title?: string,
): Promise<{ url: string }> {
  const response = await fetch('/_munus/display/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pluginId, path, title }),
  })
  if (!response.ok) throw new Error(await readErrorMessage(response, '打开投屏窗口失败'))
  return (await response.json()) as { url: string }
}

export function buildDisplayUrl(displayOrigin: string, pluginId: string, relativePath = ''): string {
  if (!displayOrigin) return ''
  const raw = relativePath.trim()
  const splitIndex = raw.search(/[?#]/)
  const pathPart = splitIndex >= 0 ? raw.slice(0, splitIndex) : raw
  const suffix = splitIndex >= 0 ? raw.slice(splitIndex) : ''
  if (pathPart.startsWith('/') || pathPart.includes('\\') || pathPart.includes(':')) {
    throw new Error('无效的投屏路径。')
  }
  if (pathPart && pathPart.split('/').some(seg => seg === '.' || seg === '..')) {
    throw new Error('无效的投屏路径。')
  }
  const cleanPath = pathPart ? `/${pathPart}` : '/'
  return `${displayOrigin}/_munus/plugins/${pluginId}/display${cleanPath}${suffix}`
}

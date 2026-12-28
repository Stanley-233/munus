import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, FolderOpen, RefreshCw, RotateCw, Trash2, Upload } from 'lucide-react'
import {
  PluginVersionConflictError,
  checkDesktopPluginUpdate,
  fetchDesktopPlugins,
  installDesktopPluginFromGitHub,
  installDesktopPluginFromZip,
  openDesktopPluginsFolder,
  restartDesktopForPlugins,
  uninstallDesktopPlugin,
  type DesktopPluginsResponse,
  type InstallPluginResult,
  type PendingInstallDetail,
  type UpdateCheckResult,
} from '../api/desktopPlugins.ts'

interface DesktopPluginsModalProps {
  onClose: () => void
}

function formatInstallVerb(action: InstallPluginResult['action']): string {
  switch (action) {
    case 'upgraded':
      return '已准备升级'
    case 'reinstalled':
      return '已准备重新安装'
    case 'downgraded':
      return '已准备降级'
    default:
      return '已准备安装'
  }
}

function formatPendingBadge(detail: PendingInstallDetail): string {
  const ver = detail.version ? ` v${detail.version}` : ''
  switch (detail.action) {
    case 'downgraded':
      return `待重启降级至${ver}`
    case 'reinstalled':
      return `待重启重装${ver}`
    case 'installed':
      return `待重启加载${ver}`
    default:
      return `待重启升级至${ver}`
  }
}

function confirmVersionConflict(err: PluginVersionConflictError): boolean {
  if (err.code === 'downgrade_blocked') {
    return window.confirm(
      `安装包版本（v${err.targetVersion}）低于当前版本（v${err.currentVersion}），降级可能导致「${err.pluginName}」本地数据不兼容。\n\n确认继续降级吗？`,
    )
  }
  return window.confirm(
    `插件「${err.pluginName}」当前已是 v${err.currentVersion}，是否仍要重新覆盖安装？`,
  )
}

export default function DesktopPluginsModal({ onClose }: DesktopPluginsModalProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [catalog, setCatalog] = useState<DesktopPluginsResponse | null>(null)
  const [repoInput, setRepoInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const [needsRestart, setNeedsRestart] = useState(false)
  const [updates, setUpdates] = useState<Record<string, UpdateCheckResult>>({})

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const data = await fetchDesktopPlugins(signal)
    if (!signal?.aborted) {
      setCatalog(data)
      const hasPending = (data.pendingInstalls?.length ?? 0) > 0 || (data.pendingRemovals?.length ?? 0) > 0
      setNeedsRestart(hasPending)
    }
  }, [])

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    const controller = new AbortController()
    void fetchDesktopPlugins(controller.signal).then(data => {
      if (controller.signal.aborted) return
      setCatalog(data)
      if ((data.pendingInstalls?.length ?? 0) > 0 || (data.pendingRemovals?.length ?? 0) > 0) {
        setNeedsRestart(true)
      }
    })
    return () => {
      controller.abort()
      element?.close()
    }
  }, [])

  const runAction = async (work: () => Promise<void>) => {
    setBusy(true)
    setNotice(null)
    try {
      await work()
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : '操作失败。' })
    } finally {
      setBusy(false)
    }
  }

  const clearUpdateCache = (pluginId: string) => {
    setUpdates(prev => {
      if (!(pluginId in prev)) return prev
      const next = { ...prev }
      delete next[pluginId]
      return next
    })
  }

  const handleGitHubInstall = (targetRepo?: string) => {
    const value = (targetRepo ?? repoInput).trim()
    if (!value) return
    void runAction(async () => {
      setNotice({ kind: 'info', text: `正在从 GitHub 下载并校验 ${value} 最新 Release 插件包…` })
      let result: InstallPluginResult
      try {
        result = await installDesktopPluginFromGitHub(value, false)
      } catch (err) {
        if (err instanceof PluginVersionConflictError) {
          if (!confirmVersionConflict(err)) {
            setNotice({ kind: 'info', text: err.message })
            return
          }
          result = await installDesktopPluginFromGitHub(value, true)
        } else {
          throw err
        }
      }
      clearUpdateCache(result.metadata.id)
      setNeedsRestart(true)
      if (!targetRepo) setRepoInput('')
      await refresh()
      const verb = formatInstallVerb(result.action)
      setNotice({
        kind: 'info',
        text: `${verb}「${result.metadata.name}」v${result.metadata.version}${result.releaseTag ? `（${result.releaseTag}）` : ''}，重启 Munus 后生效。`,
      })
    })
  }

  const handleZipInstall = (file: File) => {
    void runAction(async () => {
      setNotice({ kind: 'info', text: `正在校验并解压 ${file.name}…` })
      let result: InstallPluginResult
      try {
        result = await installDesktopPluginFromZip(file, false)
      } catch (err) {
        if (err instanceof PluginVersionConflictError) {
          if (!confirmVersionConflict(err)) {
            setNotice({ kind: 'info', text: err.message })
            return
          }
          result = await installDesktopPluginFromZip(file, true)
        } else {
          throw err
        }
      }
      clearUpdateCache(result.metadata.id)
      setNeedsRestart(true)
      await refresh()
      const verb = formatInstallVerb(result.action)
      setNotice({
        kind: 'info',
        text: `${verb}「${result.metadata.name}」v${result.metadata.version}，重启 Munus 后生效。`,
      })
    })
  }

  const handleCheckUpdate = (pluginId: string) => {
    void runAction(async () => {
      const check = await checkDesktopPluginUpdate(pluginId)
      setUpdates(prev => ({ ...prev, [pluginId]: check }))
      if (check.hasUpdate) {
        setNotice({
          kind: 'info',
          text: check.hasZipAsset
            ? `发现新版本 ${check.latestTag ?? check.latestVersion ?? ''}，可点击「升级至 ${check.latestTag}」。`
            : `发现新版本 ${check.latestTag ?? check.latestVersion ?? ''}，但该 Release 未包含适用于当前平台的 .zip 插件包。`,
        })
      } else if (check.pendingVersion) {
        setNotice({
          kind: 'info',
          text: `最新版本 v${check.pendingVersion} 已下载暂存，重启 Munus 后即可生效。`,
        })
      } else {
        setNotice({
          kind: 'info',
          text: `当前版本 v${check.currentVersion} 已是最新 Release。`,
        })
      }
    })
  }

  const handleUninstall = (pluginId: string, name: string, isPendingNewInstall = false) => {
    const promptText = isPendingNewInstall
      ? `确认取消安装尚未生效的桌面插件「${name}」？`
      : `确认卸载桌面插件「${name}」？（该插件保存在本地的数据库文件不会被删除）`
    if (!window.confirm(promptText)) return
    void runAction(async () => {
      const res = await uninstallDesktopPlugin(pluginId)
      clearUpdateCache(pluginId)
      await refresh()
      setNotice({
        kind: 'info',
        text: isPendingNewInstall
          ? `已取消安装「${name}」。`
          : res.pendingRestart
            ? `已标记卸载「${name}」，重启 Munus 后完成清理。`
            : `已卸载「${name}」。`,
      })
    })
  }

  const handleRestart = () => {
    void runAction(async () => {
      setNotice({ kind: 'info', text: '正在重启 Munus…' })
      await restartDesktopForPlugins()
    })
  }

  const sources = catalog?.sources ?? {}
  const pendingInstalls = catalog?.pendingInstalls ?? []
  const pendingRemovals = catalog?.pendingRemovals ?? []
  const pendingInstallDetails = catalog?.pendingInstallDetails ?? {}
  const bundledPluginIds = catalog?.bundledPluginIds ?? []
  const loadedPluginIds = new Set((catalog?.plugins ?? []).map(p => p.id))
  const pendingFreshInstalls = pendingInstalls
    .filter(id => !loadedPluginIds.has(id))
    .map(id => pendingInstallDetails[id] ?? { id, name: id, version: '', action: 'installed' })
  const hasDesktopHost = Boolean(catalog?.userPluginsDirectory)

  return (
    <dialog
      ref={dialog}
      className="munus-account-dialog"
      style={{ maxWidth: 620, width: 'calc(100vw - 32px)' }}
      aria-labelledby="desktop-plugins-title"
      onCancel={onClose}
    >
      <section className="munus-auth-panel" style={{ gap: 14 }}>
        <header className="munus-auth-header">
          <h2 id="desktop-plugins-title" className="munus-auth-title">桌面插件管理</h2>
          <button type="button" className="munus-icon-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        {!hasDesktopHost ? (
          <div className="munus-banner munus-banner-info">
            未连接到 Munus Desktop 本地插件宿主。请在 Munus 桌面端中打开此窗口。
          </div>
        ) : (
          <>
            {/* GitHub Install Form */}
            <form
              style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              onSubmit={e => {
                e.preventDefault()
                handleGitHubInstall()
              }}
            >
              <label className="munus-field">
                <span className="munus-field-label">从 GitHub 仓库安装（拉取最新 Release 的 .zip 插件包）</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="munus-input"
                    style={{ flex: 1 }}
                    type="text"
                    spellCheck={false}
                    disabled={busy}
                    value={repoInput}
                    placeholder="https://github.com/owner/munus-tang-court 或 owner/repo"
                    onChange={e => setRepoInput(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="munus-btn munus-btn-primary"
                    disabled={busy || !repoInput.trim()}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
                  >
                    <Download size={14} />安装
                  </button>
                </div>
              </label>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="munus-field-label" style={{ fontSize: 12 }}>
                  仅安装你信任的插件仓库；插件将在本机进程内运行。
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="munus-btn munus-btn-secondary"
                    disabled={busy}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, padding: '5px 10px' }}
                    onClick={() => fileInput.current?.click()}
                  >
                    <Upload size={13} />导入本地 .zip
                  </button>
                  <button
                    type="button"
                    className="munus-btn munus-btn-secondary"
                    disabled={busy}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, padding: '5px 10px' }}
                    onClick={() => void runAction(openDesktopPluginsFolder)}
                  >
                    <FolderOpen size={13} />打开插件目录
                  </button>
                </div>
              </div>
              <input
                ref={fileInput}
                type="file"
                accept=".zip,application/zip"
                style={{ display: 'none' }}
                onChange={e => {
                  const file = e.target.files?.[0]
                  if (file) handleZipInstall(file)
                  e.target.value = ''
                }}
              />
            </form>

            {needsRestart && (
              <div
                role="status"
                className="munus-banner munus-banner-info"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}
              >
                <span>
                  插件变更已就绪
                  {pendingInstalls.length > 0 ? `（待加载：${pendingInstalls.join('、')}）` : ''}
                  {pendingRemovals.length > 0 ? `（待卸载：${pendingRemovals.join('、')}）` : ''}
                  ，重启 Munus 后生效。
                </span>
                {catalog?.canRestart && (
                  <button
                    type="button"
                    className="munus-btn munus-btn-primary"
                    disabled={busy}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, padding: '5px 10px' }}
                    onClick={handleRestart}
                  >
                    <RotateCw size={13} />立即重启 Munus
                  </button>
                )}
              </div>
            )}

            {notice && (
              <div
                role={notice.kind === 'error' ? 'alert' : 'status'}
                className={`munus-banner ${notice.kind === 'error' ? 'munus-banner-error' : 'munus-banner-info'}`}
              >
                {notice.text}
              </div>
            )}

            {/* Installed & Pending Plugins List */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="munus-field-label" style={{ fontWeight: 600 }}>
                  已加载的桌面插件（{catalog?.plugins.length ?? 0}）
                </span>
                <span className="munus-field-label" style={{ fontSize: 11.5, overflowWrap: 'anywhere' }}>
                  {catalog?.userPluginsDirectory}
                </span>
              </div>

              {catalog && catalog.plugins.length === 0 && pendingFreshInstalls.length === 0 ? (
                <div className="munus-muted-text" style={{ fontSize: 13, padding: '12px 0' }}>
                  尚未安装桌面插件。可在上方输入 GitHub 仓库地址或导入 .zip 压缩包安装。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
                  {pendingFreshInstalls.map(item => (
                    <div
                      key={`pending-${item.id}`}
                      className="munus-bundle-card"
                      style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <strong>{item.name}</strong>
                            <span className="munus-code-chip" style={{ fontSize: 11.5, padding: '1px 6px' }}>
                              {item.id}{item.version ? ` · v${item.version}` : ''}
                            </span>
                            <span style={{ fontSize: 11.5, color: 'var(--munus-accent)' }}>
                              待重启加载
                            </span>
                          </div>
                          {item.repository && (
                            <div className="munus-muted-text" style={{ fontSize: 11.5, marginTop: 3 }}>
                              来源：GitHub · {item.repository}
                              {item.releaseTag ? `（${item.releaseTag}）` : ''}
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="munus-btn munus-btn-secondary"
                            disabled={busy}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '4px 9px', color: 'var(--munus-danger)' }}
                            onClick={() => handleUninstall(item.id, item.name, true)}
                          >
                            <Trash2 size={12} />取消安装
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}

                  {catalog?.plugins.map(plugin => {
                    const source = sources[plugin.id]
                    const check = updates[plugin.id]
                    const removing = pendingRemovals.includes(plugin.id)
                    const pendingDetail = pendingInstalls.includes(plugin.id)
                      ? pendingInstallDetails[plugin.id] ?? { id: plugin.id, name: plugin.name, version: '', action: 'upgraded' }
                      : null
                    const isBundledOnly = bundledPluginIds.includes(plugin.id)
                    return (
                      <div
                        key={plugin.id}
                        className="munus-bundle-card"
                        style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <strong>{plugin.name}</strong>
                              <span className="munus-code-chip" style={{ fontSize: 11.5, padding: '1px 6px' }}>
                                {plugin.id} · v{plugin.version}
                              </span>
                              {isBundledOnly && (
                                <span className="munus-muted-text" style={{ fontSize: 11.5 }}>程序目录</span>
                              )}
                              {pendingDetail && (
                                <span style={{ fontSize: 11.5, color: 'var(--munus-accent)' }}>
                                  {formatPendingBadge(pendingDetail)}
                                </span>
                              )}
                              {removing && (
                                <span style={{ fontSize: 11.5, color: 'var(--munus-danger)' }}>待重启卸载</span>
                              )}
                            </div>
                            {plugin.description && (
                              <div className="munus-muted-text" style={{ fontSize: 12.5, marginTop: 3 }}>
                                {plugin.description}
                              </div>
                            )}
                            {source?.repository && (
                              <div className="munus-muted-text" style={{ fontSize: 11.5, marginTop: 3 }}>
                                来源：GitHub · {source.repository}
                                {source.releaseTag ? `（${source.releaseTag}）` : ''}
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            {source?.sourceKind === 'github' && source.repository && !pendingDetail && !removing && (
                              check?.hasUpdate && check.hasZipAsset ? (
                                <button
                                  type="button"
                                  className="munus-btn munus-btn-primary"
                                  disabled={busy}
                                  style={{ fontSize: 12, padding: '4px 9px' }}
                                  onClick={() => handleGitHubInstall(source.repository!)}
                                >
                                  升级至 {check.latestTag}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="munus-btn munus-btn-secondary"
                                  disabled={busy}
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '4px 9px' }}
                                  onClick={() => handleCheckUpdate(plugin.id)}
                                >
                                  <RefreshCw size={12} />检查更新
                                </button>
                              )
                            )}
                            {(!isBundledOnly || pendingDetail) && (
                              <button
                                type="button"
                                className="munus-btn munus-btn-secondary"
                                disabled={busy || removing}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '4px 9px', color: 'var(--munus-danger)' }}
                                onClick={() => handleUninstall(plugin.id, plugin.name, isBundledOnly && Boolean(pendingDetail))}
                              >
                                <Trash2 size={12} />{isBundledOnly && pendingDetail ? '取消升级' : '卸载'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </dialog>
  )
}

import { useEffect, useRef, useState } from 'react'
import { Blocks, ChevronsUpDown, Download, Globe2, LogOut, MoreHorizontal, User } from 'lucide-react'
import type { AccountResponse } from '../api/types.ts'

interface UpdateState {
  phase: 'idle' | 'unpackaged' | 'current' | 'checking' | 'available' | 'downloading' | 'merging' | 'verifying' | 'ready' | 'restarting'
  current?: string | null
  version?: string | null
  percent?: number
  error?: 'check' | 'download' | 'restart' | null
  startedAt?: string | null
}

interface ShellFooterProps {
  user: AccountResponse | null
  collapsed: boolean
  onOpenAuth: () => void
  onLogout: () => void
  onOpenServerSettings?: () => void
  onOpenDesktopPlugins?: () => void
}

function useDesktopUpdate() {
  const [state, setState] = useState<UpdateState | null>(null)
  const [checked, setChecked] = useState(false)
  const [requestFailed, setRequestFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const pending = useRef(false)

  useEffect(() => {
    if (!import.meta.env.PROD) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function refresh() {
      try {
        const response = await fetch('/_munus/updates', { signal: controller.signal, cache: 'no-store' })
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
          if (response.status === 404 || response.status === 405 || response.ok) return
          throw new Error()
        }
        const snapshot = (await response.json()) as UpdateState
        if (snapshot.phase === 'unpackaged' || !snapshot.current) return
        if (!controller.signal.aborted) {
          setState(snapshot)
          setNow(Date.now())
        }
      } catch {
        // The local host may be restarting.
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 1000)
    }
    void refresh()
    return () => {
      controller.abort()
      if (timer) clearTimeout(timer)
    }
  }, [])

  const trigger = async () => {
    if (!state || pending.current) return
    const action = state.phase === 'available' ? 'download' : state.phase === 'ready' ? 'restart' : 'check'
    pending.current = true
    setRequestFailed(false)
    try {
      const response = await fetch('/_munus/updates/' + action, { method: 'POST' })
      if (!response.ok) throw new Error()
      if (action === 'check') setChecked(true)
      setState((await response.json()) as UpdateState)
      setNow(Date.now())
    } catch {
      setRequestFailed(true)
    } finally {
      pending.current = false
    }
  }

  if (!state) return null

  const { phase, version, current, percent = 0, error, startedAt } = state
  const elapsed = startedAt ? Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000)) : 0
  const duration = elapsed ? ` · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}` : ''
  const labels: Record<UpdateState['phase'], string> = {
    idle: '检查更新',
    unpackaged: '检查更新',
    current: checked ? `已是最新版本 · ${current}` : `检查更新 · ${current}`,
    checking: '正在检查更新…',
    available: `下载更新 · ${version}`,
    downloading: `正在下载 · ${percent}%`,
    merging: `正在合并更新包${duration}`,
    verifying: `正在校验更新包${duration}`,
    ready: `重启并更新到 ${version}`,
    restarting: '正在重启…',
  }
  const retry: Record<string, string> = {
    check: '检查失败，重新检查',
    download: '下载失败，重新下载',
    restart: '重启失败，再试一次',
  }
  const disabled = ['checking', 'downloading', 'merging', 'verifying', 'restarting'].includes(phase)
  const label = requestFailed ? '连接失败，重新尝试' : (error && retry[error]) || labels[phase]
  const hasNotice = phase === 'available' || phase === 'ready'

  return { label, disabled, hasNotice, trigger }
}

export function ShellFooter({ user, collapsed, onOpenAuth, onLogout, onOpenServerSettings, onOpenDesktopPlugins }: ShellFooterProps) {
  const [openMenu, setOpenMenu] = useState<'account' | 'more' | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const update = useDesktopUpdate()

  useEffect(() => {
    if (!openMenu) return
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpenMenu(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenu(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenu])

  const showMore = Boolean(onOpenDesktopPlugins || onOpenServerSettings || update)

  return (
    <div ref={containerRef} className="munus-sidebar-footer">
      <div className="munus-popover-anchor">
        {user ? (
          <>
            <button
              type="button"
              className="munus-account-action"
              data-collapsed={collapsed}
              title={`账号 · ${user.username}`}
              aria-label={`账号 · ${user.username}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'account'}
              onClick={() => setOpenMenu(prev => (prev === 'account' ? null : 'account'))}
            >
              <User size={16} />
              {!collapsed && <span>{user.username}</span>}
              {!collapsed && <ChevronsUpDown size={13} className="munus-account-chevron" />}
            </button>
            {openMenu === 'account' && (
              <div className="munus-popover-menu" role="menu" aria-label="账号操作">
                <button
                  type="button"
                  role="menuitem"
                  className="munus-popover-item"
                  onClick={() => {
                    setOpenMenu(null)
                    onLogout()
                  }}
                >
                  <LogOut size={15} />
                  <span>退出登录</span>
                </button>
              </div>
            )}
          </>
        ) : (
          <button
            type="button"
            className="munus-account-action"
            data-collapsed={collapsed}
            title="登录 Munus"
            aria-label="登录 Munus"
            onClick={() => {
              setOpenMenu(null)
              onOpenAuth()
            }}
          >
            <User size={16} />
            {!collapsed && <span>登录</span>}
          </button>
        )}
      </div>

      {showMore && (
        <div className="munus-popover-anchor">
          <button
            type="button"
            className="munus-account-action"
            data-collapsed={collapsed}
            title={update?.hasNotice ? `更多 · ${update.label}` : '更多'}
            aria-label="更多"
            aria-haspopup="menu"
            aria-expanded={openMenu === 'more'}
            onClick={() => setOpenMenu(prev => (prev === 'more' ? null : 'more'))}
          >
            <span className="munus-icon-badge-wrap">
              <MoreHorizontal size={16} />
              {update?.hasNotice && <span className="munus-update-dot" aria-hidden="true" />}
            </span>
            {!collapsed && <span>更多</span>}
          </button>
          {openMenu === 'more' && (
            <div className="munus-popover-menu" role="menu" aria-label="应用设置与更新">
              {onOpenDesktopPlugins && (
                <button
                  type="button"
                  role="menuitem"
                  className="munus-popover-item"
                  onClick={() => {
                    setOpenMenu(null)
                    onOpenDesktopPlugins()
                  }}
                >
                  <Blocks size={15} />
                  <span>桌面插件管理</span>
                </button>
              )}
              {onOpenServerSettings && (
                <button
                  type="button"
                  role="menuitem"
                  className="munus-popover-item"
                  onClick={() => {
                    setOpenMenu(null)
                    onOpenServerSettings()
                  }}
                >
                  <Globe2 size={15} />
                  <span>会议服务器设置</span>
                </button>
              )}
              {(onOpenDesktopPlugins || onOpenServerSettings) && update && <div className="munus-popover-separator" role="separator" />}
              {update && (
                <button
                  type="button"
                  role="menuitem"
                  className="munus-popover-item"
                  disabled={update.disabled}
                  onClick={() => void update.trigger()}
                >
                  <Download size={15} />
                  <span>{update.label}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

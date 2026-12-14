import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { formatApiError, MunusApiError, type MunusClient } from '../api/munusClient.ts'
import type { SessionResponse } from '../api/types.ts'

export type AuthHealthStatus = 'checking' | 'connected' | 'disconnected'
type AuthMode = 'login' | 'register'

const healthLabel: Record<AuthHealthStatus, string> = {
  checking: '正在检查服务连接',
  connected: '服务已连接',
  disconnected: '无法连接服务',
}

interface AuthScreenProps {
  onClose: () => void
  client: MunusClient
  sessionNotice: string | null
  pendingInviteToken: string
  onDismissPendingInvite: () => void
  onAuthenticated: (session: SessionResponse, source: 'login' | 'register') => Promise<void>
}

export function AuthScreen({
  onClose,
  client,
  sessionNotice,
  pendingInviteToken,
  onDismissPendingInvite,
  onAuthenticated,
}: AuthScreenProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const [mode, setMode] = useState<AuthMode>('login')
  const [health, setHealth] = useState<AuthHealthStatus>('checking')

  const [loginUsername, setLoginUsername] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [changing, setChanging] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [repeatPassword, setRepeatPassword] = useState('')

  const [registerUsername, setRegisterUsername] = useState('')
  const [registerPassword, setRegisterPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const checkServiceHealth = useCallback(async () => {
    setHealth('checking')
    try {
      const result = await client.checkHealth()
      setHealth(result.status === 'ok' ? 'connected' : 'disconnected')
    } catch {
      setHealth('disconnected')
    }
  }, [client])

  useEffect(() => {
    const controller = new AbortController()

    async function probe() {
      try {
        const result = await client.checkHealth(controller.signal)
        if (!controller.signal.aborted) {
          setHealth(result.status === 'ok' ? 'connected' : 'disconnected')
        }
      } catch {
        if (!controller.signal.aborted) {
          setHealth('disconnected')
        }
      }
    }

    void probe()
    return () => controller.abort()
  }, [client])

  const switchMode = (nextMode: AuthMode) => {
    setChanging(false)
    setNewPassword('')
    setRepeatPassword('')
    setMode(nextMode)
    setError(null)
  }

  const handleLoginSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const username = loginUsername.trim()
    if (!username || !loginPassword) {
      setError('请输入用户名和密码。')
      return
    }
    if (changing && (!newPassword.trim() || newPassword === loginPassword || newPassword !== repeatPassword)) {
      setError(newPassword !== repeatPassword ? '两次输入的新密码不一致。' : '请设置与初始密码不同的新密码。')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const session = await client.login(username, loginPassword, changing ? newPassword : undefined)
      await onAuthenticated(session, 'login')
    } catch (err) {
      if (err instanceof MunusApiError && err.code === 'password_change_required') {
        setChanging(true)
        return
      }
      setError(formatApiError(err, '登录失败，请检查账号凭证。'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleRegisterSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const username = registerUsername.trim()
    if (!username) {
      setError('请输入用户名。')
      return
    }
    if (!registerPassword) {
      setError('请输入密码。')
      return
    }
    if (registerPassword !== confirmPassword) {
      setError('两次输入的密码不一致。')
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      const session = await client.register(username, registerPassword)
      await onAuthenticated(session, 'register')
    } catch (err) {
      setError(formatApiError(err, '注册失败，请检查用户名和密码要求。'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <dialog ref={dialog} className="munus-account-dialog" aria-labelledby="munus-account-title"
      onCancel={onClose} data-testid="munus-auth-screen">
      <section className="munus-auth-panel">
        <header className="munus-auth-header">
          <h2 id="munus-account-title" className="munus-auth-title"><span className="munus-brand-wordmark">Munus</span> 账号</h2>
          <button type="button" className="munus-icon-btn" aria-label="关闭账号窗口" onClick={onClose}>×</button>
        </header>

        <div className={`munus-health-pill munus-health-${health}`} role="status">
          <span className="munus-health-dot" aria-hidden="true" />
          <span>{healthLabel[health]}</span>
          {health === 'disconnected' ? (
            <button
              type="button"
              className="munus-link-inline"
              onClick={() => void checkServiceHealth()}
            >
              重试
            </button>
          ) : null}
        </div>

        {sessionNotice ? (
          <div className="munus-banner munus-banner-warn" role="status">
            {sessionNotice}
          </div>
        ) : null}

        {pendingInviteToken ? (
          <div className="munus-banner munus-banner-info" role="status" data-testid="pending-invite-banner">
            <span>已检测到工作区邀请链接，完成账号登录或注册后可直接接受该邀请加入工作区。 </span>
            <button
              type="button"
              className="munus-link-inline"
              onClick={onDismissPendingInvite}
              data-testid="dismiss-auth-invite-btn"
            >
              忽略
            </button>
          </div>
        ) : null}

        <div className="munus-segmented" role="tablist" aria-label="身份入口">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            disabled={submitting}
            className={`munus-segmented-btn${mode === 'login' ? ' is-active' : ''}`}
            onClick={() => switchMode('login')}
            data-testid="auth-tab-login"
          >
            账号登录
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            disabled={submitting}
            className={`munus-segmented-btn${mode === 'register' ? ' is-active' : ''}`}
            onClick={() => switchMode('register')}
            data-testid="auth-tab-register"
          >
            注册账号
          </button>
        </div>

        {error ? (
          <div className="munus-banner munus-banner-error" role="alert" data-testid="auth-error">
            {error}
          </div>
        ) : null}

        {mode === 'login' ? (
          <form className="munus-form" onSubmit={(e) => void handleLoginSubmit(e)} noValidate>
            <label className="munus-field">
              <span className="munus-field-label">用户名</span>
              <input
                type="text"
                name="username"
                autoComplete="username"
                className="munus-input"
                placeholder="输入 Munus 用户名"
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                disabled={submitting || changing}
                autoFocus
                data-testid="login-username"
              />
            </label>

            {changing ? <>
              <div className="munus-banner munus-banner-info">首次登录，请更换学团分发的初始密码。</div>
              <label className="munus-field"><span className="munus-field-label">新密码</span>
                <input className="munus-input" type="password" autoComplete="new-password" maxLength={256}
                  autoFocus disabled={submitting} value={newPassword} onChange={e => setNewPassword(e.target.value)} /></label>
              <label className="munus-field"><span className="munus-field-label">确认新密码</span>
                <input className="munus-input" type="password" autoComplete="new-password" maxLength={256}
                  disabled={submitting} value={repeatPassword} onChange={e => setRepeatPassword(e.target.value)} /></label>
              <button type="button" className="munus-link-inline" disabled={submitting}
                onClick={() => { switchMode('login'); setLoginPassword('') }}>返回登录</button>
            </> : <label className="munus-field">
              <span className="munus-field-label">密码</span>
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                className="munus-input"
                placeholder="输入账号密码"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                disabled={submitting}
                data-testid="login-password"
              />
            </label>}

            <button
              type="submit"
              className="munus-btn munus-btn-primary munus-btn-block"
              disabled={submitting}
              data-testid="login-submit"
            >
              {submitting ? '正在登录…' : changing ? '更换密码并登录' : '登录'}
            </button>
          </form>
        ) : (
          <form className="munus-form" onSubmit={(e) => void handleRegisterSubmit(e)} noValidate>
            <label className="munus-field">
              <span className="munus-field-label">用户名</span>
              <input
                type="text"
                name="newUsername"
                autoComplete="username"
                className="munus-input"
                placeholder="1–64 个字符"
                value={registerUsername}
                onChange={(e) => setRegisterUsername(e.target.value)}
                disabled={submitting}
                autoFocus
                data-testid="register-username"
              />
            </label>

            <label className="munus-field">
              <span className="munus-field-label">设置密码</span>
              <input
                type="password"
                name="newPassword"
                autoComplete="new-password"
                className="munus-input"
                placeholder="1–256 个字符"
                value={registerPassword}
                onChange={(e) => setRegisterPassword(e.target.value)}
                disabled={submitting}
                data-testid="register-password"
              />
            </label>

            <label className="munus-field">
              <span className="munus-field-label">确认密码</span>
              <input
                type="password"
                name="confirmPassword"
                autoComplete="new-password"
                className="munus-input"
                placeholder="再次输入密码"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={submitting}
                data-testid="register-confirm-password"
              />
            </label>

            <button
              type="submit"
              className="munus-btn munus-btn-primary munus-btn-block"
              disabled={submitting}
              data-testid="register-submit"
            >
              {submitting ? '正在注册…' : '注册账号'}
            </button>
          </form>
        )}
      </section>
    </dialog>
  )
}

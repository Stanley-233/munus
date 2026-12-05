import { useEffect, useState, type FormEvent } from 'react'
import { formatApiError, type MunusClient } from '../api/munusClient.ts'
import type { JoinedWorkspaceResponse, WorkspaceResponse } from '../api/types.ts'

interface CreateWorkspaceModalProps {
  client: MunusClient
  onClose: () => void
  onCreated: (workspace: WorkspaceResponse) => Promise<void>
}

export function CreateWorkspaceModal({ client, onClose, onCreated }: CreateWorkspaceModalProps) {
  const [name, setName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (trimmed.length < 1 || trimmed.length > 100) {
      setError('工作区名称需为 1–100 个字符。')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const workspace = await client.createWorkspace(trimmed)
      await onCreated(workspace)
      onClose()
    } catch (err) {
      setError(formatApiError(err, '创建工作区失败。'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="munus-modal-backdrop" role="presentation" onClick={onClose}>
      <section
        className="munus-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="munus-create-ws-title"
        onClick={(e) => e.stopPropagation()}
        data-testid="create-workspace-modal"
      >
        <header className="munus-modal-header">
          <h2 id="munus-create-ws-title" className="munus-card-title">
            创建工作区
          </h2>
          <button type="button" className="munus-icon-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>

        <form className="munus-form" onSubmit={(e) => void handleSubmit(e)}>
          {error ? (
            <div className="munus-banner munus-banner-error" role="alert">
              {error}
            </div>
          ) : null}

          <label className="munus-field">
            <span className="munus-field-label">工作区名称</span>
            <input
              type="text"
              className="munus-input"
              placeholder="例如：2026 安理会主席团"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
              autoFocus
              data-testid="create-workspace-name"
            />
          </label>

          <div className="munus-row-end">
            <button type="button" className="munus-btn munus-btn-ghost" onClick={onClose} disabled={submitting}>
              取消
            </button>
            <button
              type="submit"
              className="munus-btn munus-btn-primary"
              disabled={submitting}
              data-testid="create-workspace-submit"
            >
              {submitting ? '创建中...' : '创建'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

interface AcceptInvitationModalProps {
  client: MunusClient
  initialToken?: string
  onClose: () => void
  onAccepted: (workspace: JoinedWorkspaceResponse) => Promise<void>
}

export function AcceptInvitationModal({
  client,
  initialToken = '',
  onClose,
  onAccepted,
}: AcceptInvitationModalProps) {
  const [token, setToken] = useState(initialToken)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = token.trim()
    if (!trimmed) {
      setError('请输入工作区邀请令牌。')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const joined = await client.acceptInvitation(trimmed)
      await onAccepted(joined)
      onClose()
    } catch (err) {
      setError(formatApiError(err, '接受邀请失败。'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="munus-modal-backdrop" role="presentation" onClick={onClose}>
      <section
        className="munus-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="munus-accept-invite-title"
        onClick={(e) => e.stopPropagation()}
        data-testid="accept-invitation-modal"
      >
        <header className="munus-modal-header">
          <h2 id="munus-accept-invite-title" className="munus-card-title">
            接受工作区邀请
          </h2>
          <button type="button" className="munus-icon-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>

        <form className="munus-form" onSubmit={(e) => void handleSubmit(e)}>
          {error ? (
            <div className="munus-banner munus-banner-error" role="alert" data-testid="accept-invite-error">
              {error}
            </div>
          ) : null}

          <label className="munus-field">
            <span className="munus-field-label">邀请令牌</span>
            <input
              type="text"
              className="munus-input munus-input-mono"
              placeholder="粘贴来自工作区管理员的邀请令牌"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              disabled={submitting}
              autoFocus
              data-testid="accept-invite-token"
            />
          </label>

          <div className="munus-row-end">
            <button type="button" className="munus-btn munus-btn-ghost" onClick={onClose} disabled={submitting}>
              取消
            </button>
            <button
              type="submit"
              className="munus-btn munus-btn-primary"
              disabled={submitting}
              data-testid="accept-invite-submit"
            >
              {submitting ? '加入中...' : '加入工作区'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

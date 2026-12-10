import { useState, type FormEvent } from 'react'
import { formatApiError, type MunusClient } from '../api/munusClient.ts'
import { MeetingDialog } from './conference/MeetingDialog.tsx'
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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (trimmed.length < 1 || trimmed.length > 100) {
      setError('会议名称需为 1–100 个字符。')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const workspace = await client.createWorkspace(trimmed)
      await onCreated(workspace)
      onClose()
    } catch (err) {
      setError(formatApiError(err, '创建会议失败。'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <MeetingDialog title="创建会议" busy={submitting} onClose={onClose} testId="create-workspace-modal">

        <form className="munus-form" onSubmit={(e) => void handleSubmit(e)}>
          {error ? (
            <div className="munus-banner munus-banner-error" role="alert">
              {error}
            </div>
          ) : null}

          <label className="munus-field">
            <span className="munus-field-label">会议名称</span>
            <input
              type="text"
              className="munus-input"
              placeholder="例如：冬季模拟联合国大会"
              maxLength={100}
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
    </MeetingDialog>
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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = token.trim()
    if (!trimmed) {
      setError('请输入会议邀请令牌。')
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
    <MeetingDialog title="通过邀请加入会议" busy={submitting} onClose={onClose} testId="accept-invitation-modal">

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
              placeholder="粘贴会议管理员提供的邀请令牌"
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
              {submitting ? '加入中...' : '加入会议'}
            </button>
          </div>
        </form>
    </MeetingDialog>
  )
}

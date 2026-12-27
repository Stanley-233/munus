import { useEffect, useRef, useState } from 'react'

interface Settings {
  active: string
  saved: string
  defaultUrl: string
  managed: boolean
}

interface ServerSettingsProps {
  onClose: () => void
}

const endpoint = '/_munus/server'

export default function ServerSettings({ onClose }: ServerSettingsProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [settings, setSettings] = useState<Settings>()
  const [url, setUrl] = useState('')
  const [message, setMessage] = useState('正在读取设置…')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const element = dialog.current
    element?.showModal()

    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch(endpoint, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error()
        const current: Settings = await response.json()
        if (controller.signal.aborted) return
        setSettings(current)
        setUrl(current.saved)
        setMessage('')
      } catch {
        if (!controller.signal.aborted) setMessage('无法读取服务器设置，请重新打开窗口。')
      }
    })()

    return () => {
      controller.abort()
      element?.close()
    }
  }, [])

  function edit(value: string) {
    setUrl(value)
    setMessage('')
  }

  async function submit(test: boolean) {
    setBusy(true)
    setMessage(test ? '正在测试连接…' : '正在保存…')
    try {
      const response = await fetch(endpoint + (test ? '/test' : ''), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
      })
      if (response.status === 400) {
        setMessage('请输入 HTTPS 地址，无需路径或参数。本机可使用 HTTP。')
        return
      }
      if (!response.ok) throw new Error()
      if (test) setMessage('连接成功，会议服务正常。')
      else {
        const next: Settings = await response.json()
        setSettings(next)
        setUrl(next.saved)
        setMessage(next.active === next.saved ? '已保存。' : '已保存。请退出并重新打开 Munus 以切换服务器。')
      }
    } catch {
      setMessage(test ? '连接失败，请检查地址、网络和服务状态。' : '保存失败，请检查本机目录写入权限。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="munus-account-dialog" aria-labelledby="server-title" onCancel={onClose}>
      <section className="munus-auth-panel">
        <header className="munus-auth-header">
          <h2 id="server-title" className="munus-auth-title">会议服务器设置</h2>
          <button type="button" className="munus-icon-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        {settings && <>
          <label className="munus-field">
            <span className="munus-field-label">服务器地址</span>
            <input className="munus-input" type="url" value={url} placeholder={settings.defaultUrl}
              spellCheck={false} readOnly={settings.managed} disabled={busy} onChange={e => edit(e.target.value)} />
          </label>
          <div className="munus-field-label" style={{ overflowWrap: 'anywhere' }}>
            当前使用 {settings.active}<br />
            {settings.managed ? '地址由环境变量指定。移除该变量并重启后可编辑。' :
              '仅连接你信任的服务器。修改后需重启并重新登录，本地助手不受影响。'}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {!settings.managed && <button type="button" className="munus-link-inline" disabled={busy}
              onClick={() => edit(settings.defaultUrl)}>恢复默认</button>}
            <button type="button" className="munus-btn munus-btn-secondary" style={{ marginLeft: 'auto' }}
              disabled={busy || !url.trim()} onClick={() => void submit(true)}>测试连接</button>
            {!settings.managed && <button type="button" className="munus-btn munus-btn-primary"
              disabled={busy || !url.trim() || url === settings.saved} onClick={() => void submit(false)}>保存</button>}
          </div>
        </>}
        {message && <div role="status" className="munus-banner munus-banner-info">{message}</div>}
      </section>
    </dialog>
  )
}

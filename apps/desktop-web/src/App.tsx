import { useEffect, useState } from 'react'

const statusText = {
  checking: '正在检查服务连接',
  connected: '服务已连接',
  disconnected: '无法连接服务',
}

function App() {
  const [status, setStatus] = useState<keyof typeof statusText>('checking')

  useEffect(() => {
    const request = new AbortController()

    async function checkHealth() {
      try {
        const response = await fetch('/api/health', { signal: request.signal })
        const health = response.ok ? await response.json() : null

        if (!request.signal.aborted) {
          setStatus(health?.status === 'ok' ? 'connected' : 'disconnected')
        }
      } catch {
        if (!request.signal.aborted) {
          setStatus('disconnected')
        }
      }
    }

    void checkHealth()
    return () => request.abort()
  }, [])

  return (
    <main>
      <h1>Munus</h1>
      <p role="status">{statusText[status]}</p>
    </main>
  )
}

export default App

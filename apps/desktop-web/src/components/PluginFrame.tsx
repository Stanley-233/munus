import { useCallback, useEffect, useRef } from 'react'
import {
  buildDisplayUrl,
  openDesktopDisplay,
  type DesktopPluginMetadata,
  type DesktopWorkbenchEntry,
  type MunusDataScope,
} from '../api/desktopPlugins.ts'
import type { MessageInput } from '../api/conference.ts'
import { formatApiError, type MunusClient } from '../api/munusClient.ts'
import type { AccountResponse, WorkspaceAccessResponse, WorkspaceResponse } from '../api/types.ts'

const PROTOCOL = 'munus-desktop-plugin-v1'

interface PluginFrameProps {
  plugin: DesktopPluginMetadata
  entry: DesktopWorkbenchEntry
  displayOrigin: string
  client: MunusClient
  user: AccountResponse | null
  workspace: WorkspaceResponse | undefined
  access: WorkspaceAccessResponse | null
}

interface RpcRequest {
  protocol: string
  type: 'rpc'
  id: string
  method: string
  params?: Record<string, unknown>
}

function readThemeSnapshot() {
  const style = getComputedStyle(document.body)
  const keys = [
    '--munus-bg-base',
    '--munus-bg-sidebar',
    '--munus-bg-layer',
    '--munus-bg-subtle',
    '--munus-bg-hover',
    '--munus-border',
    '--munus-border-strong',
    '--munus-text-primary',
    '--munus-text-secondary',
    '--munus-text-tertiary',
    '--munus-primary-fill',
    '--munus-accent',
    '--munus-accent-soft',
    '--munus-danger',
    '--munus-success',
    '--munus-warn',
    '--munus-font',
  ]
  const tokens: Record<string, string> = {}
  for (const key of keys) {
    const value = style.getPropertyValue(key).trim()
    if (value) tokens[key] = value
  }
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  return { colorScheme: dark ? 'dark' : 'light', tokens }
}

function sanitizeRelativeApiPath(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('API 路径无效。')
  const trimmed = raw.trim().replace(/^\/+/, '')
  const splitIndex = trimmed.search(/[?#]/)
  const pathPart = splitIndex >= 0 ? trimmed.slice(0, splitIndex) : trimmed
  if (pathPart.includes('\\') || pathPart.includes(':')) throw new Error('API 路径包含非法字符。')
  if (pathPart && pathPart.split('/').some(seg => seg === '.' || seg === '..')) {
    throw new Error('API 路径不允许上级目录引用。')
  }
  return trimmed
}

export function PluginFrame({
  plugin,
  entry,
  displayOrigin,
  client,
  user,
  workspace,
  access,
}: PluginFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const readyRef = useRef(false)
  const sseControllers = useRef<Map<string, AbortController>>(new Map())

  const hasScope = useCallback(
    (scope: MunusDataScope) => plugin.munusDataScopes.includes(scope),
    [plugin.munusDataScopes],
  )

  const buildMunusContext = useCallback(() => {
    if (!hasScope('conference.read')) {
      return { connected: false, scopes: plugin.munusDataScopes }
    }
    return {
      connected: Boolean(user && workspace && access),
      scopes: plugin.munusDataScopes,
      user: user ? { id: user.id, username: user.username } : null,
      workspace: workspace ? { id: workspace.id, name: workspace.name } : null,
      access: access
        ? {
            isOwner: access.isOwner,
            isPermissionAdministrator: access.isPermissionAdministrator,
            permissionKeys: access.permissionKeys,
          }
        : null,
    }
  }, [access, hasScope, plugin.munusDataScopes, user, workspace])

  const contextRef = useRef(buildMunusContext)
  const depsRef = useRef({ client, workspace, access, user, displayOrigin, plugin })
  useEffect(() => {
    contextRef.current = buildMunusContext
    depsRef.current = { client, workspace, access, user, displayOrigin, plugin }
  }, [access, buildMunusContext, client, displayOrigin, plugin, user, workspace])

  const postToPlugin = useCallback((message: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage({ protocol: PROTOCOL, ...message }, '*')
  }, [])

  // Push context updates whenever Munus workspace/session/access changes.
  useEffect(() => {
    if (!readyRef.current) return
    postToPlugin({
      type: 'context',
      payload: {
        theme: readThemeSnapshot(),
        munus: buildMunusContext(),
        displayOrigin,
      },
    })
  }, [buildMunusContext, displayOrigin, postToPlugin])

  // Watch system color scheme changes.
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!media) return
    const onChange = () => {
      if (!readyRef.current) return
      postToPlugin({
        type: 'context',
        payload: {
          theme: readThemeSnapshot(),
          munus: contextRef.current(),
          displayOrigin: depsRef.current.displayOrigin,
        },
      })
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [postToPlugin])

  useEffect(() => {
    const streams = sseControllers.current

    const closeStream = (streamId: string) => {
      const existing = streams.get(streamId)
      if (existing) {
        existing.abort()
        streams.delete(streamId)
      }
    }

    const openSseStream = async (streamId: string, rawPath: unknown) => {
      closeStream(streamId)
      const path = sanitizeRelativeApiPath(rawPath)
      const controller = new AbortController()
      streams.set(streamId, controller)
      const url = `/_munus/plugins/${depsRef.current.plugin.id}/api/${path}`
      try {
        const response = await fetch(url, {
          headers: { Accept: 'text/event-stream' },
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!response.ok || !response.body) {
          postToPlugin({ type: 'sse-error', streamId, status: response.status })
          streams.delete(streamId)
          return
        }
        postToPlugin({ type: 'sse-open', streamId })
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let eventName = 'message'
        let dataLines: string[] = []
        while (!controller.signal.aborted) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split(/\r?\n/)
          buffer = lines.pop() ?? ''
          for (const line of lines) {
            if (line === '') {
              if (dataLines.length > 0) {
                postToPlugin({
                  type: 'sse-event',
                  streamId,
                  event: eventName,
                  data: dataLines.join('\n'),
                })
                eventName = 'message'
                dataLines = []
              }
            } else if (line.startsWith('event:')) {
              eventName = line.slice(6).trim() || 'message'
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart())
            }
          }
        }
        if (!controller.signal.aborted) {
          postToPlugin({ type: 'sse-close', streamId })
        }
      } catch {
        if (!controller.signal.aborted) {
          postToPlugin({ type: 'sse-error', streamId, status: 0 })
        }
      } finally {
        if (streams.get(streamId) === controller) streams.delete(streamId)
      }
    }

    const handleRpc = async (req: RpcRequest) => {
      const { client: munusClient, workspace: activeWorkspace, access: activeAccess, displayOrigin: origin, plugin: meta } = depsRef.current
      const params = req.params ?? {}

      const requireWorkspace = (scope: MunusDataScope) => {
        if (!meta.munusDataScopes.includes(scope)) {
          throw new Error(`插件未声明权限范围：${scope}`)
        }
        if (!activeWorkspace || !activeAccess) {
          throw new Error('当前未连接 Munus 会议。')
        }
        return { workspaceId: activeWorkspace.id, access: activeAccess }
      }

      switch (req.method) {
        case 'plugin.fetch': {
          const path = sanitizeRelativeApiPath(params.path)
          const method = typeof params.method === 'string' ? params.method.toUpperCase() : 'GET'
          const headers: Record<string, string> = {}
          if (params.headers && typeof params.headers === 'object') {
            for (const [k, v] of Object.entries(params.headers as Record<string, unknown>)) {
              if (typeof v === 'string') headers[k] = v
            }
          }
          let body: string | undefined
          if (params.body !== undefined && params.body !== null) {
            if (typeof params.body === 'string') {
              body = params.body
            } else {
              body = JSON.stringify(params.body)
              if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) {
                headers['Content-Type'] = 'application/json'
              }
            }
          }
          const response = await fetch(`/_munus/plugins/${meta.id}/api/${path}`, {
            method,
            headers,
            body,
            cache: 'no-store',
          })
          const contentType = response.headers.get('content-type') ?? ''
          const text = await response.text()
          let parsed: unknown = text
          if (contentType.includes('application/json') && text) {
            try { parsed = JSON.parse(text) } catch { /* return raw text */ }
          }
          return { ok: response.ok, status: response.status, contentType, body: parsed }
        }

        case 'plugin.sse.open': {
          const streamId = typeof params.streamId === 'string' && params.streamId ? params.streamId : crypto.randomUUID()
          void openSseStream(streamId, params.path)
          return { streamId }
        }

        case 'plugin.sse.close': {
          if (typeof params.streamId === 'string') closeStream(params.streamId)
          return { closed: true }
        }

        case 'display.getUrl': {
          const path = typeof params.path === 'string' ? params.path : ''
          return { url: buildDisplayUrl(origin, meta.id, path) }
        }

        case 'display.open': {
          const path = typeof params.path === 'string' ? params.path : ''
          const title = typeof params.title === 'string' ? params.title : undefined
          return await openDesktopDisplay(meta.id, path, title)
        }

        case 'clipboard.copy': {
          if (typeof params.text !== 'string') throw new Error('缺少要复制的文本。')
          await navigator.clipboard.writeText(params.text)
          return { copied: true }
        }

        case 'munus.getContext': {
          return contextRef.current()
        }

        case 'munus.getTimeline': {
          const { workspaceId } = requireWorkspace('timeline.read')
          return await munusClient.conference(workspaceId).timeline(AbortSignal.timeout(15_000))
        }

        case 'munus.getRounds': {
          const { workspaceId } = requireWorkspace('rounds.read')
          const api = munusClient.conference(workspaceId)
          const signal = AbortSignal.timeout(15_000)
          const [rounds, state] = await Promise.all([api.rounds(signal), api.roundState(signal)])
          return { rounds, state }
        }

        case 'munus.listMessages': {
          const { workspaceId } = requireWorkspace('messages.read')
          const query = new URLSearchParams()
          if (typeof params.audience === 'string' && params.audience) query.set('audience', params.audience)
          if (typeof params.query === 'string' && params.query) query.set('query', params.query)
          if (typeof params.limit === 'number' && params.limit > 0) query.set('limit', String(Math.min(100, Math.floor(params.limit))))
          return await munusClient.conference(workspaceId).messages(AbortSignal.timeout(15_000), query)
        }

        case 'munus.publishMessage': {
          const { workspaceId, access: currentAccess } = requireWorkspace('messages.publish')
          if (!currentAccess.permissionKeys.includes('conference.messages.publish')) {
            throw new Error('当前账号没有发布会议消息权限。')
          }
          const input = params.input as MessageInput | undefined
          if (!input || typeof input !== 'object') throw new Error('缺少消息内容。')
          return await munusClient.conference(workspaceId).publish(input)
        }

        default:
          throw new Error(`未知宿主方法：${req.method}`)
      }
    }

    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return
      const data = event.data as Record<string, unknown> | null
      if (!data || data.protocol !== PROTOCOL) return

      if (data.type === 'ready') {
        readyRef.current = true
        postToPlugin({
          type: 'init',
          payload: {
            pluginId: depsRef.current.plugin.id,
            entryId: entry.id,
            displayOrigin: depsRef.current.displayOrigin,
            theme: readThemeSnapshot(),
            munus: contextRef.current(),
          },
        })
        return
      }

      if (data.type === 'rpc' && typeof data.id === 'string' && typeof data.method === 'string') {
        void handleRpc(data as unknown as RpcRequest)
          .then(result => postToPlugin({ type: 'rpc-result', id: data.id, ok: true, result }))
          .catch(err => postToPlugin({
            type: 'rpc-result',
            id: data.id,
            ok: false,
            error: formatApiError(err, '宿主调用失败。'),
          }))
      }
    }

    window.addEventListener('message', onMessage)
    return () => {
      readyRef.current = false
      window.removeEventListener('message', onMessage)
      for (const controller of streams.values()) controller.abort()
      streams.clear()
    }
  }, [entry.id, plugin.id, postToPlugin])

  const src = `/_munus/plugins/${plugin.id}/ui/${entry.entry}`

  return (
    <iframe
      ref={iframeRef}
      className="munus-plugin-frame"
      title={`${plugin.name} · ${entry.label}`}
      src={src}
      sandbox="allow-scripts allow-forms allow-downloads"
    />
  )
}

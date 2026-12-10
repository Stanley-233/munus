import { MunusApiError, type MunusClient } from '../api/munusClient.ts'

interface ConferenceBinding {
  client: MunusClient
  workspaceId: string
  name: string
  username: string
  generation: string
  signal: AbortSignal
}

let current: ConferenceBinding | undefined

export function bindInstructionTools(client: MunusClient, workspaceId: string, name: string, username: string) {
  const controller = new AbortController()
  const binding = { client, workspaceId, name, username, generation: crypto.randomUUID(), signal: controller.signal }
  current = binding
  return () => {
    if (current === binding) current = undefined
    controller.abort(new Error('会议已切换或退出。'))
  }
}

async function openPrompt(binding: ConferenceBinding, sessionId: string, requestId: string, preparing: AbortSignal) {
  const info = await binding.client.instructionContext(binding.workspaceId, preparing)
  preparing.throwIfAborted()
  const url = new URL('/api/munus-conference', location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const ws = new WebSocket(url)
  const calls = new Map<string, AbortController>()
  const close = () => {
    for (const call of calls.values()) call.abort()
    ws.close()
  }
  binding.signal.addEventListener('abort', close, { once: true })
  preparing.addEventListener('abort', close, { once: true })
  ws.onclose = () => {
    binding.signal.removeEventListener('abort', close)
    for (const call of calls.values()) call.abort()
  }
  ws.onopen = () => {
    const label = JSON.stringify({ conference: binding.name, user: binding.username, userId: info.userId,
      seat: info.representation, seatShortName: info.seatShortName, role: info.roleName, round: info.round })
    ws.send(JSON.stringify({ kind: 'bind', sessionId, requestId, generation: binding.generation, label, canReview: info.canReview, permissionKeys: info.permissionKeys }))
  }
  ws.onmessage = async event => {
    const msg = JSON.parse(event.data)
    if (msg.kind === 'cancel') { calls.get(msg.id)?.abort(); return }
    if (msg.kind !== 'call' || binding.signal.aborted || ws.readyState !== WebSocket.OPEN) return
    const controller = new AbortController()
    calls.set(msg.id, controller)
    const respond = (payload: object) => {
      if (!binding.signal.aborted && ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ kind: 'result', id: msg.id, ...payload }))
    }
    try {
      const value = await binding.client.invokeInstructionTool(binding.workspaceId, msg.tool, msg.args, controller.signal)
      respond({ value })
    } catch (error) {
      const message = error instanceof Error ? error.message : '会议操作失败。'
      respond({ error: error instanceof MunusApiError ? `HTTP ${error.status} · ${message}` : message })
    } finally {
      calls.delete(msg.id)
    }
  }
  try {
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('message', event => {
        if (JSON.parse(event.data).kind === 'ready') resolve()
        else reject(new Error('未知的会议插件响应。'))
      }, { once: true })
      ws.addEventListener('error', () => reject(new Error('无法连接 DSH 会议插件。')), { once: true })
      ws.addEventListener('close', () => reject(new Error('会议工具连接已关闭。')), { once: true })
    })
    preparing.throwIfAborted()
    return close
  } catch (error) {
    close()
    throw error
  } finally {
    preparing.removeEventListener('abort', close)
  }
}

// DSH sends a typed unary RPC before accepting a composer submission. Bind that
// request ID before forwarding it, even if the prompt will sit in its inbox.
export async function conferenceRpcFetch(input: string | URL, init: RequestInit): Promise<Response> {
  const binding = current
  if (!binding || new URL(input, document.baseURI).pathname !== '/api/session/prompt' || typeof init.body !== 'string')
    return fetch(input, init)
  const { sessionId, requestId } = JSON.parse(init.body).payload.args.request
  const signals = [binding.signal, AbortSignal.timeout(8000)]
  if (init.signal) signals.push(init.signal)
  let close: (() => void) | undefined
  try {
    close = await openPrompt(binding, sessionId, requestId, AbortSignal.any(signals))
  } catch (error) {
    // An unavailable meeting service still allows an ordinary local DSH turn.
    binding.signal.throwIfAborted()
    init.signal?.throwIfAborted()
    console.warn('Munus 会议工具暂时不可用。', error instanceof Error ? error.message : '')
  }
  try {
    binding.signal.throwIfAborted()
    const response = await fetch(input, init)
    if (close && (!response.ok || !(await response.clone().json()).result?.ok)) close()
    return response
  } catch (error) {
    close?.()
    throw error
  }
}

import { randomUUID } from 'node:crypto'
import { WebSocket, WebSocketServer } from 'ws'
import { conferenceTools } from './tools.mjs'

export const inject = ['tools', 'webServer']
export const name = 'munus-conference'
const path = '/api/munus-conference'

// Each socket belongs to a single browser prompt. Queued prompts retain their
// original browser context and disappear when that window leaves the conference.
export function apply(ctx) {
  const waiting = new Map()
  const active = new WeakMap()
  const server = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 })
  ctx.webServer.registerUpgrade({ path, auth: 'required', handler(req, socket, head) {
    server.handleUpgrade(req, socket, head, ws => server.emit('connection', ws))
  } })
  server.on('connection', ws => {
    const calls = new Map()
    const binding = { ws, calls }
    const registrationTimeout = setTimeout(() => ws.close(1008), 10_000)
    ws.on('error', () => ws.terminate())
    ws.on('close', () => {
      clearTimeout(registrationTimeout)
      if (waiting.get(binding.key) === binding) waiting.delete(binding.key)
      for (const call of calls.values()) call.reject(new Error('会议连接已结束，请在当前会议重新发出请求。'))
      calls.clear()
    })
    ws.on('message', bytes => {
      try {
        const msg = JSON.parse(bytes.toString())
        if (!binding.key) {
          if (msg.kind !== 'bind' || ![msg.sessionId, msg.requestId, msg.generation].every(s =>
            typeof s === 'string' && s.length > 0 && s.length <= 128) ||
            typeof msg.label !== 'string' || msg.label.length > 8192 || typeof msg.canReview !== 'boolean')
            throw new Error('Invalid prompt binding')
          const key = JSON.stringify([msg.sessionId, msg.requestId])
          if (waiting.has(key)) throw new Error('Duplicate prompt binding')
          Object.assign(binding, { key, generation: msg.generation })
          binding.tools = conferenceTools(msg, async (tool, args, exec) => {
            if (active.get(exec.agent?.session)?.binding !== binding || ws.readyState !== WebSocket.OPEN)
              throw new Error('发起此操作的会议已切换或退出。')
            exec.signal.throwIfAborted()
            const id = randomUUID()
            const deferred = Promise.withResolvers()
            calls.set(id, deferred)
            const cancel = () => {
              if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ kind: 'cancel', id }))
              deferred.reject(exec.signal.reason)
            }
            exec.signal.addEventListener('abort', cancel, { once: true })
            try {
              ws.send(JSON.stringify({ kind: 'call', id, tool, args }))
              return await deferred.promise
            } finally {
              exec.signal.removeEventListener('abort', cancel)
              calls.delete(id)
            }
          })
          waiting.set(key, binding)
          clearTimeout(registrationTimeout)
          ws.send(JSON.stringify({ kind: 'ready' }))
        } else if (msg.kind === 'result') {
          const call = calls.get(msg.id)
          if (msg.error) call?.reject(new Error(String(msg.error)))
          else call?.resolve(msg.value)
        } else throw new Error('Unexpected frame')
      } catch {
        ws.close(1008, 'Invalid conference frame')
      }
    })
  })
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    const source = message.source
    if (source.kind !== 'user' && source.kind !== 'retry') return
    const key = JSON.stringify([agent.id, source.rpcId])
    const binding = waiting.get(key)
    waiting.delete(key)
    const prior = active.get(agent.session)
    if (prior?.turn === turn) {
      // A steer from a different meeting cannot redirect an already running turn.
      if (prior.binding?.generation !== binding?.generation) {
        prior.binding?.ws.close()
        prior.binding = undefined
      }
      binding?.ws.close()
    } else {
      prior?.binding?.ws.close()
      active.set(agent.session, { turn, binding })
    }
  })
  ctx.on('agent/inbox/discarded', ({ agent, message }) => {
    const key = JSON.stringify([agent.id, message.source.rpcId])
    waiting.get(key)?.ws.close()
    waiting.delete(key)
  })
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/end') return
    const current = active.get(session)
    if (current?.turn === event.data.turn) {
      current.binding?.ws.close()
      active.delete(session)
    }
  })
  const toolsFor = scope => {
    const binding = active.get(scope?.session)?.binding
    return binding?.ws.readyState === WebSocket.OPEN ? binding.tools : undefined
  }
  ctx.tools.include({
    get: (name, scope) => toolsFor(scope)?.get(name),
    getAll: scope => Array.from(toolsFor(scope)?.values() ?? []),
  })
  ctx.effect(() => () => {
    for (const ws of server.clients) ws.terminate()
    server.close()
  })
}

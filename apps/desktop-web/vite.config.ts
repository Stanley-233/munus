import { spawn, type ChildProcess } from 'node:child_process'
import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

interface DshHostEndpoint {
  readonly origin: URL
  readonly secret: string
}

const DSH_SECRET_HEADER = 'x-munus-dsh-secret'
const READY_PREFIX = 'MUNUS_DSH_HOST_READY:'
const STRIPPED_REQUEST_HEADERS = new Set([
  'host',
  'origin',
  'cookie',
  'sec-fetch-site',
  'authorization',
  'connection',
])
const STRIPPED_RESPONSE_HEADERS = new Set(['set-cookie', 'transfer-encoding', 'connection', 'keep-alive'])

const resolveFromConfig = (relativePath: string): string =>
  fileURLToPath(new URL(relativePath, import.meta.url))

function parseMunusServerUrl(): string {
  const raw = (process.env.MUNUS_SERVER_URL ?? 'http://127.0.0.1:5073').trim()
  const parsed = new URL(raw)
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    throw new Error(`Invalid MUNUS_SERVER_URL: ${raw}`)
  }
  return parsed.origin
}

function isMunusApiPath(pathname: string): boolean {
  return (
    pathname === '/api/health' ||
    pathname === '/api/v1' ||
    pathname.startsWith('/api/v1/')
  )
}

function isDshHttpPath(pathname: string): boolean {
  if (pathname === '/plugins' || pathname.startsWith('/plugins/')) {
    return true
  }
  if ((pathname === '/api' || pathname.startsWith('/api/')) && !isMunusApiPath(pathname) && pathname !== '/api/remote.mux') {
    return true
  }
  return false
}

function buildDshForwardHeaders(
  incoming: IncomingHttpHeaders,
  dshHost: DshHostEndpoint,
  preserveUpgrade: boolean,
): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {}
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined) continue
    const lower = key.toLowerCase()
    if (STRIPPED_REQUEST_HEADERS.has(lower)) {
      if (preserveUpgrade && lower === 'connection') {
        headers[lower] = value
      }
      continue
    }
    headers[lower] = value
  }
  headers['host'] = dshHost.origin.host
  headers[DSH_SECRET_HEADER] = dshHost.secret
  return headers
}

function forwardHttpToDsh(
  req: IncomingMessage,
  res: ServerResponse,
  dshHost: DshHostEndpoint,
  pathname: string,
): void {
  const targetUrl = new URL(req.url ?? pathname, dshHost.origin)
  const upstream = http.request(
    {
      protocol: dshHost.origin.protocol,
      hostname: dshHost.origin.hostname,
      port: dshHost.origin.port,
      method: req.method ?? 'GET',
      path: `${targetUrl.pathname}${targetUrl.search}`,
      headers: buildDshForwardHeaders(req.headers, dshHost, false),
    },
    (upstreamRes) => {
      const responseHeaders: Record<string, string | string[]> = {}
      for (const [key, value] of Object.entries(upstreamRes.headers)) {
        if (value === undefined) continue
        if (STRIPPED_RESPONSE_HEADERS.has(key.toLowerCase())) continue
        responseHeaders[key] = value
      }
      if (pathname === '/plugins' || pathname.startsWith('/plugins/')) {
        responseHeaders['cache-control'] = 'no-store'
      }
      res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders)
      upstreamRes.pipe(res)
    },
  )

  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'DSH host proxy error' }))
    } else {
      res.destroy()
    }
  })

  res.on('close', () => {
    if (!res.writableEnded) upstream.destroy()
  })
  req.pipe(upstream)
}

function forwardUpgradeToDsh(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  dshHost: DshHostEndpoint,
): void {
  const targetUrl = new URL(req.url ?? '/api/remote.mux', dshHost.origin)
  const upstream = http.request({
    protocol: dshHost.origin.protocol,
    hostname: dshHost.origin.hostname,
    port: dshHost.origin.port,
    method: 'GET',
    path: `${targetUrl.pathname}${targetUrl.search}`,
    headers: buildDshForwardHeaders(req.headers, dshHost, true),
  })

  upstream.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
    const statusCode = upstreamRes.statusCode ?? 101
    const statusMessage = upstreamRes.statusMessage ?? 'Switching Protocols'
    const lines = [`HTTP/1.1 ${statusCode} ${statusMessage}`]
    for (let i = 0; i < upstreamRes.rawHeaders.length; i += 2) {
      const name = upstreamRes.rawHeaders[i]
      const value = upstreamRes.rawHeaders[i + 1]
      if (!name || value === undefined) continue
      if (name.toLowerCase() === 'set-cookie') continue
      lines.push(`${name}: ${value}`)
    }
    lines.push('', '')
    socket.write(lines.join('\r\n'))
    if (upstreamHead.length > 0) {
      socket.write(upstreamHead)
    }
    if (head.length > 0) {
      upstreamSocket.write(head)
    }
    upstreamSocket.pipe(socket)
    socket.pipe(upstreamSocket)

    const closeBoth = () => {
      socket.destroy()
      upstreamSocket.destroy()
    }
    socket.on('error', closeBoth)
    upstreamSocket.on('error', closeBoth)
  })

  upstream.on('response', (upstreamRes) => {
    const lines = [`HTTP/1.1 ${upstreamRes.statusCode ?? 502} ${upstreamRes.statusMessage ?? 'Bad Gateway'}`]
    for (let i = 0; i < upstreamRes.rawHeaders.length; i += 2) {
      const name = upstreamRes.rawHeaders[i]
      const value = upstreamRes.rawHeaders[i + 1]
      if (!name || value === undefined) continue
      if (name.toLowerCase() === 'set-cookie') continue
      lines.push(`${name}: ${value}`)
    }
    lines.push('', '')
    socket.write(lines.join('\r\n'))
    upstreamRes.pipe(socket)
  })

  upstream.on('error', () => {
    socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n')
    socket.destroy()
  })

  upstream.end()
}

function createDshBridgeController() {
  let child: ChildProcess | undefined
  let readyPromise: Promise<DshHostEndpoint> | undefined
  let stderrTail = ''
  let disposed = false

  const start = (): Promise<DshHostEndpoint> => {
    if (readyPromise) return readyPromise

    const externalUrl = process.env.MUNUS_DSH_HOST_URL?.trim()
    if (externalUrl) {
      readyPromise = Promise.resolve({
        origin: new URL(externalUrl),
        secret: process.env.MUNUS_DSH_HOST_SECRET ?? '',
      })
      return readyPromise
    }

    readyPromise = new Promise<DshHostEndpoint>((resolve, reject) => {
      const bridgeScript = resolveFromConfig('./scripts/dsh-host-bridge.mjs')
      const proc = spawn(process.execPath, [bridgeScript], {
        env: {
          ...process.env,
          MUNUS_EXIT_ON_STDIN_CLOSE: '1',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      child = proc

      let settled = false
      let stdoutBuffer = ''
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        readyPromise = undefined
        reject(new Error(`Timed out starting DSH host.${stderrTail ? ` Details: ${stderrTail}` : ''}`))
      }, 45_000)

      proc.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuffer += chunk.toString('utf8')
        const lines = stdoutBuffer.split(/\r?\n/)
        stdoutBuffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith(READY_PREFIX)) continue
          try {
            const parsed = JSON.parse(line.slice(READY_PREFIX.length)) as { origin: string; secret: string }
            if (!settled) {
              settled = true
              clearTimeout(timer)
              resolve({ origin: new URL(parsed.origin), secret: parsed.secret })
            }
          } catch (error) {
            if (!settled) {
              settled = true
              clearTimeout(timer)
              readyPromise = undefined
              reject(error)
            }
          }
        }
      })

      proc.stderr?.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000)
      })

      proc.on('error', (error) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          readyPromise = undefined
          reject(error)
        }
      })

      proc.on('exit', (code) => {
        child = undefined
        if (!settled) {
          settled = true
          clearTimeout(timer)
          readyPromise = undefined
          reject(new Error(`DSH host exited (${code ?? 'null'}).${stderrTail ? ` ${stderrTail}` : ''}`))
        } else if (!disposed) {
          readyPromise = undefined
        }
      })
    })

    return readyPromise
  }

  const stop = () => {
    disposed = true
    const active = child
    child = undefined
    if (!active) return
    try {
      active.stdin?.end()
    } catch {
      // Ignore closed pipe during shutdown.
    }
    setTimeout(() => {
      if (!active.killed) {
        active.kill()
      }
    }, 1500).unref()
  }

  return { start, stop }
}

function munusDshBridgePlugin(): Plugin {
  return {
    name: 'munus-dsh-dev-bridge',
    configureServer(server) {
      const bridge = createDshBridgeController()
      void bridge.start().catch((error: unknown) => {
        console.error('[munus-vite] DSH host bridge failed:', error)
      })

      server.httpServer?.once('close', bridge.stop)
      process.once('exit', bridge.stop)

      server.middlewares.use(async (req, res, next) => {
        const requestUrl = req.url ?? '/'
        const pathname = new URL(requestUrl, 'http://127.0.0.1').pathname

        if (pathname === '/_dsh/boot') {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405)
            res.end()
            return
          }
          try {
            const dshHost = await bridge.start()
            const upstream = await fetch(new URL('/_munus/boot-injections', dshHost.origin), {
              headers: { [DSH_SECRET_HEADER]: dshHost.secret },
            })
            const body = await upstream.text()
            res.writeHead(upstream.status, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            })
            res.end(req.method === 'HEAD' ? undefined : body)
          } catch (error) {
            res.writeHead(503, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            })
            res.end(
              JSON.stringify({
                error: error instanceof Error ? error.message : 'DSH host is unavailable',
              }),
            )
          }
          return
        }

        if (isDshHttpPath(pathname)) {
          try {
            const dshHost = await bridge.start()
            forwardHttpToDsh(req, res, dshHost, pathname)
          } catch (error) {
            res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' })
            res.end(
              JSON.stringify({
                error: error instanceof Error ? error.message : 'DSH host is unavailable',
              }),
            )
          }
          return
        }

        next()
      })

      server.httpServer?.on('upgrade', (req, socket, head) => {
        const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
        if (pathname !== '/api/remote.mux' && pathname !== '/api/munus-conference') {
          return
        }
        if (pathname === '/api/munus-conference' && req.headers.origin !== `http://${req.headers.host}` &&
            req.headers.origin !== `https://${req.headers.host}`) {
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
          return
        }
        void bridge
          .start()
          .then((dshHost) => {
            forwardUpgradeToDsh(req, socket, head, dshHost)
          })
          .catch(() => {
            socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
            socket.destroy()
          })
      })
    },
  }
}

function parseDesktopHostUrl(): string {
  const raw = (process.env.MUNUS_DESKTOP_HOST_URL ?? 'http://127.0.0.1:5174').trim()
  const parsed = new URL(raw)
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    throw new Error(`Invalid MUNUS_DESKTOP_HOST_URL: ${raw}`)
  }
  return parsed.origin
}

const munusServerUrl = parseMunusServerUrl()
const desktopHostUrl = parseDesktopHostUrl()

export default defineConfig({
  plugins: [react(), munusDshBridgePlugin()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      { find: /^node:module$/, replacement: resolveFromConfig('./src/dsh/node-module-stub.ts') },
    ],
  },
  define: {
    'import.meta.env.VITE_MUNUS_DEV_ORIGIN': JSON.stringify(munusServerUrl),
    'process.versions.node': '"0.0.0"',
    'process.execArgv': '[]',
    'process.platform': '"browser"',
    'process.env.CORDIS_SHARED': 'undefined',
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api/health': munusServerUrl,
      '/api/v1': munusServerUrl,
      '/_munus/desktop-plugins': { target: desktopHostUrl, changeOrigin: true },
      '/_munus/plugins': { target: desktopHostUrl, changeOrigin: true },
      '/_munus/display': { target: desktopHostUrl, changeOrigin: true },
    },
  },
})

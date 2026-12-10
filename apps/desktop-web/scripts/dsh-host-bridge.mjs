import { timingSafeEqual, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadLayeredEnv } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from '@deepseek-ai/dsh/profile-boot'

const SECRET_HEADER = 'x-munus-dsh-secret'

function resolveHomeDirectory() {
  const configured = process.env.MUNUS_DSH_HOME?.trim() || process.env.DSH_HOME?.trim()
  if (configured) {
    return path.resolve(configured)
  }
  const base = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), '.local', 'share')
  return path.join(base, 'Munus', 'Dsh')
}

function readHeader(headers, name) {
  if (!headers) return undefined
  if (typeof headers.get === 'function') {
    return headers.get(name) ?? undefined
  }
  const raw = headers[name] ?? headers[name.toLowerCase()]
  if (Array.isArray(raw)) {
    return raw[0]
  }
  return typeof raw === 'string' ? raw : undefined
}

function constantTimeMatch(expectedBuffer, candidate) {
  if (typeof candidate !== 'string' || candidate.length === 0) {
    return false
  }
  const candidateBuffer = Buffer.from(candidate, 'utf8')
  if (candidateBuffer.length !== expectedBuffer.length) {
    return false
  }
  return timingSafeEqual(expectedBuffer, candidateBuffer)
}

async function main() {
  const dshHome = resolveHomeDirectory()
  mkdirSync(dshHome, { recursive: true })
  process.env.DSH_HOME = dshHome
  process.env.MUNUS_SKILLS_DIR = fileURLToPath(new URL('./skills/', import.meta.url))

  const environment = loadLayeredEnv('dsh')
  const { ctx, shutdown } = await runProfile({
    environment,
    profile: 'web',
    patchFiles: [fileURLToPath(new URL('./munus.patch.yml', import.meta.url))],
    args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
  })

  let shuttingDown = false
  const stopHost = () => {
    if (shuttingDown) return
    shuttingDown = true
    void shutdown.shutdown(0)
  }

  process.on('SIGINT', stopHost)
  process.on('SIGTERM', stopHost)
  if (process.env.MUNUS_EXIT_ON_STDIN_CLOSE === '1') {
    process.stdin.resume()
    process.stdin.on('end', stopHost)
    process.stdin.on('close', stopHost)
  }

  const secret = randomBytes(32).toString('base64url')
  const secretBuffer = Buffer.from(secret, 'utf8')

  await new Promise((resolveReady, rejectReady) => {
    let settled = false
    ctx.inject(['webServer', 'connection', 'connection.authentication', 'clientModules'], async (hostCtx) => {
      try {
        const peer = hostCtx.connection.createPeer({ principal: { kind: 'owner' } })

        hostCtx.connection.authentication.register({
          authenticate(request) {
            const candidate = readHeader(request.headers, SECRET_HEADER)
            return constantTimeMatch(secretBuffer, candidate) ? peer : undefined
          },
        })

        hostCtx.webServer.register({
          kind: 'exact',
          path: '/_munus/boot-injections',
          auth: 'required',
          async resource(_request, admittedPeer) {
            const activePeer = admittedPeer ?? peer
            const injections = hostCtx.webServer.collectIndexInjections(activePeer)
            return new Response(JSON.stringify({ injections }), {
              status: 200,
              headers: {
                'content-type': 'application/json; charset=utf-8',
                'cache-control': 'no-store',
              },
            })
          },
        })

        const loader = hostCtx.get('loader')
        if (loader && typeof loader.await === 'function') {
          await loader.await()
        }

        if (!settled) {
          settled = true
          const payload = JSON.stringify({
            origin: hostCtx.webServer.getOrigin(),
            secret,
          })
          process.stdout.write(`MUNUS_DSH_HOST_READY:${payload}\n`)
          resolveReady()
        }
      } catch (error) {
        if (!settled) {
          settled = true
          rejectReady(error)
        }
      }
    })
  })
}

main().catch((error) => {
  console.error('[munus-dsh-bridge] startup failed:', error)
  process.exit(1)
})

import { useEffect, useState } from 'react'
import { AppWebEntry, applyIndexInjections } from '@deepseek-ai/dsh-client-web'
import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import { conferenceRpcFetch } from './instructionTools.ts'

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T | PromiseLike<T>): void
  reject(reason?: unknown): void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface DshWindowGlobals {
  __DSH_TRANSPORT__?: {
    ownsHost?: boolean
    fetch?: typeof conferenceRpcFetch
  }
  __DSH_BOOT_READY__?: Deferred<void>
  __DSH_BOOT__?: unknown
  __DSH_CONTACT_CONFIG__?: unknown
  __DSH_REMOTE_ACCESS__?: unknown
  __ModuleLoader__?: unknown
}

let bootLifecycleQueue: Promise<void> = Promise.resolve()

function loadInjectedScript(rawSrc: string): Promise<void> {
  const src = rawSrc.startsWith('/') || /^https?:\/\//i.test(rawSrc) ? rawSrc : `/${rawSrc}`
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.async = false
    script.dataset.munusDshBoot = 'true'
    script.onload = () => {
      resolve()
    }
    script.onerror = () => {
      reject(new Error(`加载 DSH 客户端模块失败：${src}`))
    }
    document.head.append(script)
  })
}

async function applyTaggedInjections(injections: readonly IndexInjection[]): Promise<void> {
  const existingHead = new Set(Array.from(document.head.children))
  const existingBody = new Set(Array.from(document.body.children))

  await applyIndexInjections(injections, loadInjectedScript)

  for (const el of Array.from(document.head.children)) {
    if (!existingHead.has(el) && (el.tagName === 'SCRIPT' || el.tagName === 'STYLE')) {
      ;(el as HTMLElement).dataset.munusDshBoot = 'true'
    }
  }
  for (const el of Array.from(document.body.children)) {
    if (!existingBody.has(el) && (el.tagName === 'SCRIPT' || el.tagName === 'STYLE')) {
      ;(el as HTMLElement).dataset.munusDshBoot = 'true'
    }
  }
}

function cleanupDshGlobalsAndTags(container: HTMLElement | null): void {
  const tagged = document.querySelectorAll('[data-munus-dsh-boot="true"]')
  for (const node of Array.from(tagged)) {
    node.remove()
  }

  const globals = globalThis as DshWindowGlobals
  delete globals.__DSH_BOOT__
  delete globals.__DSH_BOOT_READY__
  delete globals.__DSH_CONTACT_CONFIG__
  delete globals.__DSH_REMOTE_ACCESS__
  delete globals.__ModuleLoader__
  delete globals.__DSH_TRANSPORT__

  if (container) {
    container.replaceChildren()
  }
  delete document.body.dataset.munusDshMounted
}

export function DshWorkbenchHost({ hidden }: { hidden: boolean }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!container) return
    let cancelled = false
    let activeEntry: AppWebEntry | undefined
    let activeRunPromise: Promise<void> | undefined
    const fetchController = new AbortController()

    const startTask = async (): Promise<void> => {
      if (cancelled) return
      setBootError(null)
      setReady(false)
      cleanupDshGlobalsAndTags(container)

      const globals = globalThis as DshWindowGlobals
      const gate = createDeferred<void>()
      globals.__DSH_TRANSPORT__ = { ownsHost: true, fetch: conferenceRpcFetch }
      globals.__DSH_BOOT_READY__ = gate

      const entry = new AppWebEntry(container)
      activeEntry = entry

      const runPromise = entry.run((reason) => {
        if (cancelled) return
        setBootError(reason instanceof Error ? reason.message : String(reason))
      })
      activeRunPromise = runPromise

      try {
        const response = await fetch('/_dsh/boot', {
          method: 'GET',
          cache: 'no-store',
          signal: fetchController.signal,
        })
        if (!response.ok) {
          let detail = `DSH Host 未就绪（HTTP ${response.status}）`
          try {
            const payload = (await response.json()) as { error?: string }
            if (payload.error) detail = payload.error
          } catch {
            // Keep HTTP status fallback.
          }
          throw new Error(detail)
        }

        const payload = (await response.json()) as { injections?: IndexInjection[] }
        if (!Array.isArray(payload.injections)) {
          throw new Error('DSH boot payload 缺少 injections 数组。')
        }

        if (cancelled) {
          gate.reject(new Error('DSH boot cancelled'))
          await runPromise.catch(() => {})
          return
        }

        document.body.dataset.munusDshMounted = 'true'
        await applyTaggedInjections(payload.injections)
        if (cancelled) {
          gate.reject(new Error('DSH boot cancelled'))
          await runPromise.catch(() => {})
          return
        }

        gate.resolve()
        await runPromise
        if (!cancelled) setReady(true)
      } catch (error) {
        gate.reject(error)
        await runPromise.catch(() => {})
        if (!cancelled) {
          setBootError(error instanceof Error ? error.message : String(error))
        }
      }
    }

    const queuedStart = bootLifecycleQueue.then(startTask, startTask)
    bootLifecycleQueue = queuedStart.catch(() => {})

    return () => {
      cancelled = true
      fetchController.abort()
      const disposeTask = async (): Promise<void> => {
        await queuedStart.catch(() => {})
        if (activeRunPromise) {
          await activeRunPromise.catch(() => {})
        }
        if (activeEntry) {
          await activeEntry.dispose().catch(() => {})
        }
        cleanupDshGlobalsAndTags(container)
      }
      bootLifecycleQueue = bootLifecycleQueue.then(disposeTask, disposeTask)
    }
  }, [container, attempt])

  return (
    <div className="munus-dsh-stage" hidden={hidden} inert={hidden} data-testid="dsh-workbench-stage">
      <div ref={setContainer} className="munus-dsh-mount" data-testid="dsh-mount-root" />
      {!ready && !bootError && (
        <div className="munus-boot" role="status">
          <img src="/munus.svg" width="40" height="40" alt="" draggable={false} />
          <span>正在打开 Munus 工作台…</span>
        </div>
      )}
      {bootError ? (
        <div className="munus-dsh-error-overlay" role="alert">
          <div className="munus-card munus-dsh-error-card">
            <h2 className="munus-card-title">Munus 本地工作台启动失败</h2>
            <p className="munus-muted-text">{bootError}</p>
            <div className="munus-row-end">
              <button
                type="button"
                className="munus-btn munus-btn-primary"
                onClick={() => setAttempt((prev) => prev + 1)}
              >
                重试
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

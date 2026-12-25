/** Typed calls to a Web Worker, with progress reports and cancellation. */

export interface CallContext {
  progress: (share: number, label?: string) => void
  /** Throws when the caller has cancelled. Call it between long steps. */
  check: () => void
}

// Method signatures vary, so the constraint has to accept any argument list.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Handlers = Record<string, (input: any, context: CallContext) => unknown>

type Request = { id: number; method: string; input: unknown } | { id: number; cancel: true }
type Reply = { id: number; progress: number; label?: string } | { id: number; result: unknown } | { id: number; error: string; cancelled?: boolean }

interface Port {
  postMessage(message: unknown, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}

const moved = new WeakMap<object, Transferable[]>()

/** Marks buffers inside a result (or an input) to be moved instead of copied. */
export function transfer<T extends object>(value: T, buffers: Transferable[]): T {
  moved.set(value, buffers)
  return value
}

const transferList = (value: unknown) => (typeof value === 'object' && value !== null ? (moved.get(value) ?? []) : [])

export function serve(handlers: Handlers, port: Port = self as unknown as Port): void {
  const cancelled = new Set<number>()
  port.addEventListener('message', async (event: MessageEvent<Request>) => {
    const request = event.data
    if ('cancel' in request) {
      cancelled.add(request.id)
      return
    }
    const { id, method, input } = request
    const reply = (message: Reply, buffers: Transferable[] = []) => port.postMessage(message, buffers)
    try {
      const result = await handlers[method](input, {
        progress: (progress, label) => reply({ id, progress, label }),
        check: () => {
          if (cancelled.has(id)) throw new DOMException('Cancelled', 'AbortError')
        },
      })
      reply({ id, result }, transferList(result))
    } catch (error) {
      reply({ id, error: error instanceof Error ? error.message : String(error), cancelled: cancelled.has(id) })
    } finally {
      cancelled.delete(id)
    }
  })
}

export interface CallOptions {
  onProgress?: (share: number, label?: string) => void
  signal?: AbortSignal
}

export type Client<T extends Handlers> = <K extends keyof T & string>(method: K, input: Parameters<T[K]>[0], options?: CallOptions) => Promise<Awaited<ReturnType<T[K]>>>

export function connect<T extends Handlers>(port: Port): Client<T> {
  let next = 1
  const open = new Map<number, { resolve: (value: never) => void; reject: (reason: unknown) => void; onProgress?: CallOptions['onProgress'] }>()
  let alive = false
  let dead: Error | null = null
  // a worker that cannot start, or breaks outside of a call, never answers: nobody should wait for it
  const broken = () => {
    const reason = new Error('A background task stopped unexpectedly. Reload the page to try again.')
    if (!alive) dead = reason
    for (const { reject } of open.values()) reject(reason)
    open.clear()
  }
  const source = port as unknown as EventTarget
  source.addEventListener('error', broken)
  source.addEventListener('messageerror', broken)
  port.addEventListener('message', (event: MessageEvent<Reply>) => {
    alive = true
    const reply = event.data
    const call = open.get(reply.id)
    if (!call) return
    if ('progress' in reply) {
      call.onProgress?.(reply.progress, reply.label)
      return
    }
    open.delete(reply.id)
    if ('error' in reply) call.reject(reply.cancelled ? new DOMException('Cancelled', 'AbortError') : new Error(reply.error))
    else call.resolve(reply.result as never)
  })
  return (method, input, { onProgress, signal } = {}) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Cancelled', 'AbortError'))
      if (dead) return reject(dead)
      const id = next++
      open.set(id, { resolve, reject, onProgress })
      signal?.addEventListener('abort', () => port.postMessage({ id, cancel: true }), { once: true })
      port.postMessage({ id, method, input }, transferList(input))
    })
}

import { describe, expect, it } from 'vitest'
import { connect } from '@/core/rpc'

type Handlers = { work: () => string }

/** A worker that only does what the test tells it to. */
function pretend() {
  const listeners: Record<string, ((event: MessageEvent) => void)[]> = {}
  const sent: { id: number }[] = []
  return {
    sent,
    port: {
      postMessage: (message: unknown) => void sent.push(message as { id: number }),
      addEventListener: (type: string, listener: (event: MessageEvent) => void) => void (listeners[type] ??= []).push(listener),
    },
    tell: (type: string, data?: unknown) => listeners[type]?.forEach((listener) => listener({ data } as MessageEvent)),
  }
}

describe('a worker that breaks', () => {
  it('lets nobody wait when it cannot start', async () => {
    const { port, sent, tell } = pretend()
    const call = connect<Handlers>(port)
    const waiting = call('work', undefined)
    tell('error')
    await expect(waiting).rejects.toThrow('stopped unexpectedly')
    await expect(call('work', undefined)).rejects.toThrow('stopped unexpectedly')
    expect(sent).toHaveLength(1)
  })
  it('gets another chance when it has worked before', async () => {
    const { port, sent, tell } = pretend()
    const call = connect<Handlers>(port)
    const first = call('work', undefined)
    tell('message', { id: sent[0].id, result: 'one' })
    expect(await first).toBe('one')
    const second = call('work', undefined)
    tell('error')
    await expect(second).rejects.toThrow('stopped unexpectedly')
    const third = call('work', undefined)
    tell('message', { id: sent[2].id, result: 'three' })
    expect(await third).toBe('three')
  })
})

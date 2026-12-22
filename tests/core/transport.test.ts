import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { parsePack, readPack, writePack } from '@/core/pack'
import { connect, serve, transfer } from '@/core/rpc'

describe('pack', () => {
  const arrays = { a: Float32Array.of(1.5, -2), b: Uint16Array.of(7, 8, 9), c: Int8Array.of(-1), empty: new Uint32Array(0) }
  const bytes = writePack({ hello: 'wörld' }, arrays)
  it('round-trips plain, gzipped and unaligned input', async () => {
    const shifted = new Uint8Array(bytes.length + 3)
    shifted.set(bytes, 3)
    for (const input of [bytes, new Uint8Array(gzipSync(bytes)), shifted.subarray(3)]) {
      const pack = await readPack<{ hello: string }>(input)
      expect(pack.data.hello).toBe('wörld')
      for (const [name, array] of Object.entries(arrays)) expect(Array.from(pack.arrays[name])).toEqual(Array.from(array))
      expect(pack.arrays.b).toBeInstanceOf(Uint16Array)
    }
  })
  it('refuses foreign and truncated files', () => {
    expect(() => parsePack(new ArrayBuffer(16))).toThrow('Not a 3DYou asset file')
    expect(() => parsePack(bytes.slice(0, -8).buffer)).toThrow('damaged')
  })
})

describe('rpc', () => {
  const handlers = {
    double: ({ n }: { n: number }) => n * 2,
    slow: async (_: null, { progress, check }: { progress: (s: number, l?: string) => void; check: () => void }) => {
      for (let i = 1; i <= 50; i++) {
        progress(i / 50, `step ${i}`)
        await new Promise((r) => setTimeout(r, 2))
        check()
      }
      return 'done'
    },
    fail: () => {
      throw new Error('No person found')
    },
    bytes: (size: number) => {
      const data = new Uint8Array(size)
      return transfer({ data }, [data.buffer])
    },
  }
  const { port1, port2 } = new MessageChannel()
  serve(handlers, port1 as never)
  const call = connect<typeof handlers>(port2 as never)
  port1.start()
  port2.start()

  it('returns results, progress and errors', async () => {
    const seen: string[] = []
    const slow = call('slow', null, { onProgress: (_, label) => seen.push(label ?? '') })
    expect(await call('double', { n: 21 })).toBe(42)
    expect(await slow).toBe('done')
    expect(seen.at(-1)).toBe('step 50')
    await expect(call('fail', undefined as never)).rejects.toThrow('No person found')
    expect((await call('bytes', 8)).data.length).toBe(8)
  })
  it('stops when cancelled', async () => {
    const abort = new AbortController()
    const slow = call('slow', null, { signal: abort.signal })
    setTimeout(() => abort.abort(), 10)
    await expect(slow).rejects.toMatchObject({ name: 'AbortError' })
    port1.close()
    port2.close()
  })
})

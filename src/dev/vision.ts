/** Developer page: reads one photo and returns the reading as a pack, for tests that run in Node. */
import { writePack } from '@/core/pack'
import { connect } from '@/core/rpc'
import type { View } from '@/photo/types'
import type { VisionHandlers } from '@/photo/vision.worker'

const bytes = (data: Float32Array, scale: number, shift = 0) => Uint8Array.from(data, (x) => Math.min(255, Math.max(0, Math.round(x * scale + shift))))
const store = (name: string, v: View) => ({
  [`${name}.image`]: Uint8Array.from(v.image.data),
  [`${name}.matte`]: bytes(v.matte.data, 255),
  [`${name}.normals`]: Int16Array.from(v.normals.data, (x) => Math.round(x * 32767)),
  ...Object.fromEntries(Object.entries(v.classes).map(([k, p]) => [`${name}.${k}`, bytes(p.data, 255)])),
})

const call = connect<VisionHandlers>(new Worker(new URL('../photo/vision.worker.ts', import.meta.url), { type: 'module' }))

const read = async (url: string) => {
  const started = performance.now()
  const times: Record<string, number> = {}
  const photo = await createImageBitmap(await (await fetch(url)).blob())
  const r = await call('read', { photo }, { onProgress: (share, step) => {
      times[step!] ??= Math.round(performance.now() - started)
      console.log(`${Math.round(performance.now() - started)} ms: ${step} ${share}`)
    },
  })
  const { body, head, hands, face, ...rest } = r
  const data = { ...rest, body: { crop: body.crop, size: body.size }, head: { crop: head.crop, size: head.size }, expression: face?.expression ?? null, times, total: Math.round(performance.now() - started) }
  const pack = writePack(data, {
    ...store('body', body),
    ...store('head', head),
    ...(face ? { face: Float32Array.from(face.points) } : {}),
    ...(hands.l ? { handL: Float32Array.from(hands.l) } : {}),
    ...(hands.r ? { handR: Float32Array.from(hands.r) } : {}),
  })
  return { data, pack }
}

Object.assign(window, {
  read: async (url: string, post: string) => {
    try {
      const { data, pack } = await read(url)
      await fetch(post, { method: 'POST', body: pack })
      return data
    } catch (error) {
      return { error: String(error), stack: (error as Error).stack }
    }
  },
})

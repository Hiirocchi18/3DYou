import { serve, transfer, type CallContext } from '@/core/rpc'
import { loadModel, MODELS, type ModelName } from './models'
import type { PersonBox, View } from './types'
import { listPeople, PhotoError, readPhoto, readPortrait, type VisionStep } from './vision'

const buffers = (v: View) => [v.image.data.buffer, v.matte.data.buffer, v.normals.data.buffer, ...Object.values(v.classes).map((p) => p.data.buffer)]

/** Share of the whole reading that has passed when a step begins. */
const BEGINS: Record<VisionStep, number> = { person: 0, outline: 0.05, face: 0.17, hands: 0.21, classes: 0.28, surface: 0.42 }
const ENDS: Record<VisionStep, number> = { person: 0.05, outline: 0.17, face: 0.21, hands: 0.28, classes: 0.42, surface: 1 }
const stepped = (progress: CallContext['progress']) => (step: VisionStep, share: number) => progress(BEGINS[step] + (ENDS[step] - BEGINS[step]) * share, step)

/** Errors lose their class on the way out of a worker. */
const named = (error: unknown) => (error instanceof PhotoError ? new Error(`${error.reason}: ${error.message}`, { cause: error }) : error)

const handlers = {
  /** Fetches every network, or takes it from this device. Reports the share of all bytes. */
  load: async (_: null, { progress }: CallContext) => {
    const names = Object.keys(MODELS) as ModelName[]
    const total = names.reduce((sum, name) => sum + MODELS[name].bytes, 0)
    const loaded = names.map(() => 0)
    await Promise.all(
      names.map((name, i) =>
        loadModel(name, (bytes) => {
          loaded[i] = bytes
          progress(Math.min(1, loaded.reduce((a, b) => a + b) / total))
        }),
      ),
    )
  },
  /** People in the photo, largest first. */
  people: ({ photo }: { photo: ImageBitmap }) => listPeople(photo),
  read: async ({ photo, person, focal }: { photo: ImageBitmap; person?: PersonBox; focal?: number | null }, { progress, check }: CallContext) => {
    try {
      const reading = await readPhoto(photo, { person, focal, check, onStep: stepped(progress) })
      return transfer(reading, [reading.detail.image.data.buffer, ...buffers(reading.body), ...buffers(reading.head)] as ArrayBuffer[])
    } catch (error) {
      throw named(error)
    }
  },
  /** A closer photo of the face alone. */
  portrait: async ({ photo, focal }: { photo: ImageBitmap; focal?: number | null }, { progress, check }: CallContext) => {
    try {
      const portrait = await readPortrait(photo, { focal, check, onStep: stepped(progress) })
      return transfer(portrait, [portrait.detail.image.data.buffer, ...buffers(portrait.head)] as ArrayBuffer[])
    } catch (error) {
      throw named(error)
    }
  },
}
export type VisionHandlers = typeof handlers

serve(handlers)

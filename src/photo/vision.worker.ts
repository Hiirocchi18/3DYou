import { serve, transfer } from '@/core/rpc'
import type { PersonBox, View } from './types'
import { listPeople, PhotoError, readPhoto } from './vision'

const buffers = (v: View) => [v.image.data.buffer, v.matte.data.buffer, v.normals.data.buffer, ...Object.values(v.classes).map((p) => p.data.buffer)]

const handlers = {
  /** People in the photo, largest first. */
  people: ({ photo }: { photo: ImageBitmap }) => listPeople(photo),
  read: async ({ photo, person, focal }: { photo: ImageBitmap; person?: PersonBox; focal?: number | null }, { progress, check }: { progress: (share: number, label?: string) => void; check: () => void }) => {
    try {
      const reading = await readPhoto(photo, { person, focal, check, onStep: (step, share) => progress(share, step) })
      return transfer(reading, [...buffers(reading.body), ...buffers(reading.head)] as ArrayBuffer[])
    } catch (error) {
      // errors lose their class on the way out of a worker
      if (error instanceof PhotoError) throw new Error(`${error.reason}: ${error.message}`, { cause: error })
      throw error
    }
  },
}
export type VisionHandlers = typeof handlers

serve(handlers)

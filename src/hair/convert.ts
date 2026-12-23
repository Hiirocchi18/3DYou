/** Turns a person's own hair model into strands, in a worker of its own that ends with the job. */
import type { Strands } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { connect, type CallOptions } from '@/core/rpc'
import type { HairPiece } from './fromMesh'
import type { HairHandlers } from './handlers'

/** The body the hair is made for: base vertices at rest, in metres. */
export interface HairBody {
  model: BodyModel
  positions: Float32Array
}

/** Hair meshes that already sit on the body, as strands with their roots in the scalp. */
export async function strandsFromMesh(pieces: HairPiece[], body: HairBody, { onProgress, signal }: CallOptions = {}): Promise<Strands> {
  signal?.throwIfAborted()
  const worker = new Worker(new URL('./hair.worker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise<Strands>((resolve, reject) => {
      // the work is one long calculation: stopping it means ending the worker
      signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true })
      worker.addEventListener('error', () => reject(new Error('The conversion stopped unexpectedly. Try a lighter model.')), { once: true })
      connect<HairHandlers>(worker)('convert', { pieces, body: body.positions }, { onProgress }).then(resolve, reject)
    })
  } finally {
    worker.terminate()
  }
}

/** A GLB or OBJ file with hair. A model from elsewhere is scaled and moved onto the head. */
export async function strandsFromMeshFile(file: Blob, name: string, body: HairBody, { onProgress, signal }: CallOptions = {}): Promise<Strands> {
  onProgress?.(0)
  const { readHairModel } = await import('./meshFile')
  const pieces = await readHairModel(file, name, body.positions)
  signal?.throwIfAborted()
  return strandsFromMesh(pieces, body, { signal, onProgress: (share, label) => onProgress?.(0.05 + share * 0.95, label) })
}

/** Hands a person's own hair mesh to Mesh2Hair and returns strands on the body the project started with. */
import { useAvatar } from '@/avatar/store'
import type { Strands } from '@/avatar/types'
import { averageShape, type BodyModel } from '@/body/BodyModel'

export interface ConvertOptions {
  onProgress: (share: number) => void
  signal: AbortSignal
}

/** What src/hair offers for this. It arrives with the converter, so its absence is an answer, not a crash. */
type Convert = (file: Blob, name: string, body: { model: BodyModel; positions: Float32Array }, options: ConvertOptions) => Promise<Strands>

export async function convertHairMesh(file: File, model: BodyModel, options: ConvertOptions): Promise<Strands> {
  if (!/\.(glb|obj)$/i.test(file.name)) throw new Error('Choose a GLB or OBJ file.')
  if (file.size > 200e6) throw new Error('This file is larger than 200 MB. Export a lighter mesh and try again.')
  const { strandsFromMeshFile } = (await import('@/hair')) as { strandsFromMeshFile?: Convert }
  if (!strandsFromMeshFile) throw new Error('Turning meshes into strands is not available in this version.')
  // the same body every time, so that a saved project puts the strands back where they were
  const { scan } = useAvatar.getState()
  const positions = model.shape(scan?.shape ?? averageShape(), scan?.residual.length ? scan.residual : null)
  const strands = await strandsFromMeshFile(file, file.name, { model, positions }, options)
  options.signal.throwIfAborted()
  return strands
}

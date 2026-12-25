/** Hands a person's own hair mesh to Mesh2Hair and returns strands on the body the project started with. */
import { create } from 'zustand'
import { useAvatar } from '@/avatar/store'
import type { Strands } from '@/avatar/types'
import { averageShape, type BodyModel } from '@/body/BodyModel'

export interface ConvertOptions {
  onProgress: (share: number) => void
  signal: AbortSignal
}

export async function convertHairMesh(file: File, model: BodyModel, options: ConvertOptions): Promise<Strands> {
  if (!/\.(glb|obj)$/i.test(file.name)) throw new Error('Choose a GLB or OBJ file.')
  if (file.size > 200e6) throw new Error('This file is larger than 200 MB. Export a lighter mesh and try again.')
  const { strandsFromMeshFile } = await import('@/hair')
  // the same body every time, so that a saved project puts the strands back where they were
  const { scan } = useAvatar.getState()
  const positions = model.shape(scan?.shape ?? averageShape(), scan?.residual.length ? scan.residual : null)
  const strands = await strandsFromMeshFile(file, file.name, { model, positions }, options)
  options.signal.throwIfAborted()
  return strands
}

/** Hair from meshes that somebody removed. The strands stay in memory, so that undo can bring them back. */
export const useRemovedHair = create<{ ids: ReadonlySet<string> }>()(() => ({ ids: new Set() }))

/** The hair from meshes that still counts: what was not removed, and what undo put back on the head. */
export const hairToKeep = (hair: Readonly<Record<string, Strands>>, style: string, removed = useRemovedHair.getState().ids): Record<string, Strands> =>
  Object.fromEntries(Object.entries(hair).filter(([id]) => !removed.has(id) || id === style))

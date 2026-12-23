/** The part of an export that needs no graphics card: hair ribbons, pictures and the file itself. */
import type { CallContext, Handlers } from '@/core/rpc'
import type { Draft } from './collect'
import { writeGlb } from './glb'
import { hairCards, hairPicture } from './hairCards'
import { plainMaterial, type Model } from './model'
import { writeObj } from './obj'
import { encodePicture, type PictureJob } from './pictures'
import { posed } from './posed'
import { solid, writeStl, type Surface } from './solid'
import { writeUsdz } from './usdz'

export type FileKind = 'glb' | 'obj' | 'usdz'

/** Encodes the pictures and turns strands into ribbons. */
async function finish({ pictures, hair, ...draft }: Draft, { check, progress }: CallContext): Promise<Model> {
  const model: Model = { ...draft, images: [] }
  for (const [i, job] of pictures.entries()) {
    check()
    model.images.push(await encodePicture(job))
    // the pixels are large and no longer needed
    pictures[i] = { ...job, data: new Uint8Array(0), covered: null }
    progress((0.6 * (i + 1)) / pictures.length)
  }
  let map: number | null = null
  for (const [i, job] of hair.entries()) {
    const cards = hairCards(job, check)
    if (!cards) continue
    map ??= model.images.push(await encodePicture({ name: 'Hair colour', ...hairPicture(), covered: null, alpha: true })) - 1
    const material = model.materials.push(plainMaterial(cards.mesh.name, { color: [...cards.tone, 1], roughness: 0.42, shine: 0.45, colorMap: map, alpha: 'mask' })) - 1
    model.meshes.push({ ...cards.mesh, material })
    progress(0.6 + (0.25 * (i + 1)) / hair.length)
  }
  return model
}

export const handlers = {
  file: async ({ kind, draft }: { kind: FileKind; draft: Draft }, context: CallContext): Promise<Blob> => {
    const model = await finish(draft, context)
    context.check()
    const blob = kind === 'glb' ? writeGlb(model, context.check) : await (kind === 'obj' ? writeObj : writeUsdz)(model, context.check)
    context.progress(1)
    return blob
  },
  /** One closed body; hair becomes a cap of its ribbons. */
  print: ({ draft, height }: { draft: Draft; height: number }, { check, progress }: CallContext): Blob => {
    const parts: Surface[] = draft.meshes.map((mesh) => ({ positions: posed(draft, mesh).positions, indices: mesh.indices }))
    for (const job of draft.hair) {
      const cards = hairCards(job, check)
      if (cards) parts.push({ positions: posed(draft, { ...cards.mesh, material: 0 }).positions, indices: cards.mesh.indices })
    }
    const out = writeStl(solid(parts, { check, onProgress: progress }), height)
    progress(1)
    return out
  },
  pictures: async ({ jobs }: { jobs: PictureJob[] }): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer>; mime: string }[]> => {
    const out = []
    for (const job of jobs) out.push(await encodePicture(job))
    return out
  },
} satisfies Handlers

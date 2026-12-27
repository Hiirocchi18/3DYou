/**
 * Skin below a sleeve gets no light. When the sleeve comes off, the worker that knows how much light gets where needs a
 * moment for its answer, and until then the bare arm would be black. So it starts with nearly all of the light.
 */
import type { BufferAttribute, Object3D } from 'three/webgpu'

/** Share of the light that skin gets at least until the answer is there. Folds that stay dark are only a little darker than this. */
const MEANWHILE = 0.72

type Piece = { id: string }

export function uncover(avatar: Object3D, before: readonly Piece[], after: readonly Piece[]): boolean {
  if (before.every(({ id }) => after.some((g) => g.id === id))) return false
  const skin = avatar.getObjectByName('Skin') as (Object3D & { geometry?: { attributes: Record<string, BufferAttribute | undefined> } }) | undefined
  const reach = skin?.geometry?.attributes.reach
  if (!reach) return false
  const { array } = reach
  for (let i = 0; i < array.length; i++) if (array[i] < MEANWHILE) array[i] = MEANWHILE
  reach.needsUpdate = true
  return true
}

/** The person's own glasses, traced from the photo, on any face. */
import type { FittedGarment, ScanGarment } from '@/avatar/types'
import type { OutfitItem } from '@/avatar/spec'
import { SKIN_VERTS } from '@/body/BodyModel'
import type { ClothMesh } from './cloth-mesh'
import type { Form } from './form'
import { clothOf } from './prints'
import { buildScan, type ScanShape } from './scan'

/** Glasses keep their shape on every face. They are only worn a little larger or smaller. */
function buildEyewear(source: ScanShape, form: Form, ease: number): FittedGarment {
  const { bindIds, bindWeights, offsets, indices, uvs, bones, weights } = source
  const { from, normals, opacity, metal } = source.glass!
  const size = 1 + 0.08 * Math.max(-1, Math.min(1, ease))
  const part = (list: Uint32Array): ClothMesh => {
    const map = new Map<number, number>()
    const own = list.map((v) => {
      let i = map.get(v)
      if (i === undefined) map.set(v, (i = map.size))
      return i
    })
    const n = map.size
    const mesh: ClothMesh = {
      positions: new Float32Array(n * 3), normals: new Float32Array(n * 3), uvs: new Float32Array(n * 2), indices: own, bones: new Uint16Array(n * 4), weights: new Float32Array(n * 4),
      shade: new Float32Array(n), bindIds: new Uint16Array(n * 3), bindWeights: new Float32Array(n * 3),
    }
    for (const [v, i] of map) {
      for (let c = 0; c < 3; c++) {
        let x = offsets[v * 3 + c] * size
        for (let k = 0; k < 3; k++) x += bindWeights[v * 3 + k] * form.base[bindIds[v * 3 + k] * 3 + c]
        mesh.positions[i * 3 + c] = x
        mesh.normals[i * 3 + c] = normals[v * 3 + c]
        mesh.bindIds[i * 3 + c] = bindIds[v * 3 + c]
        mesh.bindWeights[i * 3 + c] = bindWeights[v * 3 + c]
      }
      mesh.uvs.set(uvs.subarray(v * 2, v * 2 + 2), i * 2)
      mesh.bones.set(bones.subarray(v * 4, v * 4 + 4), i * 4)
      mesh.weights.set(weights.subarray(v * 4, v * 4 + 4), i * 4)
    }
    return mesh
  }
  return {
    id: source.id, slot: source.slot, layer: source.layer,
    parts: [
      { id: 'main', label: source.label, mesh: part(indices.slice(0, from)), fabric: { ...clothOf(metal ? 'metal' : 'acetate'), roughness: source.roughness }, color: '#ffffff', twoSided: false },
      { id: 'lens', label: 'Lenses', mesh: part(indices.slice(from)), fabric: { ...clothOf(opacity > 0.5 ? 'tinted' : 'glass'), opacity }, color: '#ffffff', twoSided: true },
    ],
    // the face stays visible behind glasses
    hides: new Uint8Array(SKIN_VERTS),
    covers: { top: false, bottom: false },
  }
}

/** Puts anything that was measured in the photo on a body. */
export const fitScan = (source: ScanShape, form: Form, ease = 0): FittedGarment => (source.glass ? buildEyewear(source, form, ease) : buildScan(source, form, ease))

export const styleEyewear = (garment: FittedGarment, item: OutfitItem, maps: ScanGarment['maps']): FittedGarment => ({
  ...garment,
  parts: garment.parts.map((part) => ({ ...part, maps, color: item.colors[part.id] ?? '#ffffff' })),
})

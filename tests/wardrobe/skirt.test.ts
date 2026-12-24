import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { triangulate } from '@/core/mesh'
import { betweenLegs } from '@/wardrobe/scan'
import { BODIES, loadBody } from './setup'

let model: BodyModel
beforeAll(async () => {
  model = await loadBody()
})

/** A tube around hips and thighs, `ease` metres away from them, from the waist down to `hem`. */
function skirt(rest: Float32Array, hem: number, ease: number) {
  const [columns, rows] = [48, 16]
  const joints = model.joints(rest)
  const [x0, z0] = [0, joints.pelvis[2]]
  let [wide, deep] = [0, 0]
  for (let v = 0; v < SKIN_VERTS; v++)
    if (rest[v * 3 + 1] > hem && rest[v * 3 + 1] < joints.pelvis[1] && Math.abs(rest[v * 3]) < 0.3) [wide, deep] = [Math.max(wide, Math.abs(rest[v * 3] - x0)), Math.max(deep, Math.abs(rest[v * 3 + 2] - z0))]
  const positions = new Float32Array(columns * rows * 3)
  const indices: number[] = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const a = (c / columns) * 2 * Math.PI
      positions.set([x0 + (wide + ease) * Math.cos(a), hem + ((joints.pelvis[1] + 0.1 - hem) * r) / (rows - 1), z0 + (deep + ease) * Math.sin(a)], (r * columns + c) * 3)
      const [p, q] = [r * columns + c, r * columns + ((c + 1) % columns)]
      if (r + 1 < rows) indices.push(p, q, p + columns, q, q + columns, p + columns)
    }
  return { positions, indices: Uint32Array.from(indices) }
}

describe('what a garment from a photo covers', () => {
  it('knows trousers from skirts on very different bodies', () => {
    for (const shape of [averageShape(), ...Object.values(BODIES)]) {
      const rest = model.shape(shape).slice()
      // the plain shell of the body reaches between the legs like trousers do
      expect(betweenLegs({ positions: rest, indices: triangulate(model.tights) }, rest)).toBe(true)
      const fork = model.joints(rest).pelvis[1]
      expect(betweenLegs(skirt(rest, fork - 0.35, 0.01), rest)).toBe(false)
      expect(betweenLegs(skirt(rest, fork - 0.6, 0.05), rest)).toBe(false)
    }
  })
})

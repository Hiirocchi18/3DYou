import { beforeAll, describe, expect, it } from 'vitest'
import { wear } from '@/avatar/spec'
import { averageShape, type BodyModel } from '@/body/BodyModel'
import { makeRig, skinMatrices } from '@/body/skeleton'
import { ClothSim, fitGarment } from '@/wardrobe'
import { posture } from '@/wardrobe/postures'
import { packsFromDisk } from './packs'
import { loadBody } from './setup'

let model: BodyModel
let positions: Float32Array
beforeAll(async () => {
  packsFromDisk()
  model = await loadBody()
  positions = model.shape(averageShape())
})
const matricesOf = (pose: string) => {
  const rig = makeRig(model.joints(positions))
  return skinMatrices(rig, posture(pose, rig))
}
const furthest = (sim: ClothSim) => {
  let worst = 0
  for (const { part, positions: p } of sim.parts) for (let i = 0; i < p.length; i++) worst = Math.max(worst, Number.isFinite(p[i]) ? Math.abs(p[i] - part.mesh.positions[i]) : Infinity)
  return worst
}

describe('ClothSim', () => {
  it('leaves tight clothes alone', async () => {
    expect(new ClothSim(await fitGarment(wear('slim-jeans'), { model, positions }), { model, positions }).active).toBe(false)
  })

  for (const id of ['flared-skirt', 'pleated-skirt', 'sundress', 'moto-jacket', 'pencil-skirt'])
    it(`keeps the fitted shape of ${id} at rest and stays calm in motion`, async () => {
      const sim = new ClothSim(await fitGarment(wear(id), { model, positions }), { model, positions })
      expect(sim.active).toBe(true)
      const rest = matricesOf('rest')
      for (let i = 0; i < 60; i++) sim.step(1 / 60, rest)
      expect(furthest(sim)).toBeLessThan(0.001)
      // violent changes, uneven frames
      const poses = ['walk', 'sit', 'raise', 'walk', 'stand'].map(matricesOf)
      for (let i = 0; i < 300; i++) sim.step([1 / 144, 1 / 60, 1 / 24, 0.1][i % 4], poses[Math.floor(i / 7) % poses.length])
      expect(furthest(sim)).toBeLessThan(1.2)
      // and back to rest
      for (let i = 0; i < 600; i++) sim.step(1 / 60, rest)
      expect(furthest(sim)).toBeLessThan(0.004)
    }, 90000)
})

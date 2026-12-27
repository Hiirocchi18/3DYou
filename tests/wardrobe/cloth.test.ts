import { beforeAll, describe, expect, it } from 'vitest'
import { wear } from '@/avatar/spec'
import { averageShape, SKIN_VERTS, SKIRT_VERTS, type BodyModel } from '@/body/BodyModel'
import { BONES, makeRig, skinMatrices } from '@/body/skeleton'
import { skinPositions } from '@/core/mesh'
import { ClothSim, fitGarment } from '@/wardrobe'
import type { ClothMesh } from '@/wardrobe/cloth-mesh'
import { press, trimCovered } from '@/wardrobe/layers'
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

describe('clothes of a photo that hang across both legs', () => {
  /** A skirt of the wardrobe as if a photo had shown it: below the hips it is bound to the surface that spans the legs. */
  const asScan = async (id: string) => {
    const fitted = await fitGarment(wear(id), { model, positions })
    const hip = makeRig(model.joints(positions)).joints.thigh_l[1] - 0.05
    const parts = fitted.parts.map((part) => ({ ...part, mesh: { ...part.mesh, bindIds: (part.mesh as ClothMesh).bindIds.map((id, i) => (part.mesh.positions[Math.floor(i / 3) * 3 + 1] < hip ? SKIRT_VERTS[0] : id)) } }))
    return { ...fitted, parts, id: 'photo:bottom', slot: 'bottom' as const }
  }

  it('move, lie on raised thighs and find back', async () => {
    const skirt = await asScan('pencil-skirt')
    const sim = new ClothSim(skirt, { model, positions })
    expect(sim.active).toBe(true)
    const rest = matricesOf('rest')
    for (let i = 0; i < 60; i++) sim.step(1 / 60, rest)
    expect(furthest(sim)).toBeLessThan(0.001)

    const sit = matricesOf('sit')
    sim.settle(sit)
    const { part, positions: moved } = sim.parts[0]
    const skin = skinPositions(positions, model.skinBones, model.skinWeights, sit)
    const inside = (points: ArrayLike<number>) => {
      const cloth = skinPositions(Float32Array.from(points), part.mesh.bones, part.mesh.weights, sit)
      const thighs: number[] = []
      for (let v = 0; v < SKIN_VERTS; v++) if (model.skinWeights[v * 4] > 0.95 && /^thigh/.test(BONES[model.skinBones[v * 4]])) thighs.push(v * 3)
      // the highest skin right around a corner of the cloth tells whether it lies on the thigh or in it
      let count = 0
      for (let i = 0; i < cloth.length; i += 3) {
        if (part.mesh.positions[i + 2] < 0.06) continue
        let top = -Infinity
        for (const v of thighs) if (Math.hypot(skin[v] - cloth[i], skin[v + 2] - cloth[i + 2]) < 0.012) top = Math.max(top, skin[v + 1])
        if (top > cloth[i + 1] + 0.004) count++
      }
      return count / (cloth.length / 3)
    }
    expect(inside(moved)).toBeLessThan(0.6 * inside(part.mesh.positions))
    for (let i = 0; i < 600; i++) sim.step(1 / 60, rest)
    expect(furthest(sim)).toBeLessThan(0.004)
  }, 60000)

  it('leave the trousers below them whole', async () => {
    const [skirt, jeans] = [await asScan('pencil-skirt'), await fitGarment(wear('slim-jeans'), { model, positions })]
    const low = makeRig(model.joints(positions)).joints.thigh_l[1] - 0.12
    const count = (g: typeof jeans) => g.parts.reduce((n, { mesh }) => n + mesh.indices.filter((v, i) => i % 3 === 0 && mesh.positions[v * 3 + 1] < low).length, 0)
    expect(count(trimCovered(press(jeans, [skirt], positions), [skirt]))).toBe(count(jeans))
  }, 60000)
})

import { describe, expect, it } from 'vitest'
import { BONE, makeRig, restPose, skinMatrices, solvePose } from '@/body/skeleton'
import { qAxis } from '@/core/vec'
import { HairSim } from '@/hair/sim'
import { hairLevels } from '@/hair/skin'
import { POINTS } from '@/hair/strands'
import { bed, model, scalp, styleStrands } from './setup'

const rig = makeRig(model.joints(scalp.average))
const skinAt = (degrees: number): Float32Array => {
  const pose = restPose(rig)
  pose.q[BONE.head] = qAxis([0, 1, 0], (degrees * Math.PI) / 180)
  return skinMatrices(rig, solvePose(rig, pose))
}

async function sim(id: string): Promise<HairSim> {
  const strands = await styleStrands(id)
  const row = POINTS * 3
  const step = Math.floor(strands.count / 60)
  const guides = new Float32Array(60 * row)
  for (let g = 0; g < 60; g++) guides.set(strands.positions.subarray(g * step * row, (g * step + 1) * row), g * row)
  return new HairSim(guides, hairLevels(model, scalp.average), bed.field)
}

describe('hair in motion', () => {
  it('rests in its groomed shape and then stops working', async () => {
    const hair = await sim('french-bob')
    const skin = skinAt(0)
    for (let i = 0; i < 300; i++) hair.update(1 / 60, skin)
    expect(hair.update(1 / 60, skin)).toBe(false)
    expect(Math.max(...hair.offsets.map(Math.abs))).toBeLessThan(0.02)
  })

  it('swings with the head, settles again and stays finite', async () => {
    const hair = await sim('sleek-long')
    hair.update(1 / 60, skinAt(0))
    let far = 0
    for (let i = 0; i < 60; i++) {
      hair.update(1 / 60, skinAt(35 * Math.sin(i / 6)))
      for (const v of hair.offsets) far = Math.max(far, Math.abs(v))
    }
    expect(far).toBeGreaterThan(0.004)
    expect(far).toBeLessThan(0.5)
    const still = skinAt(20)
    let calls = 0
    while (hair.update(1 / 60, still) && calls < 900) calls++
    expect(calls).toBeLessThan(900)
  })

  it('does not whip when the pose jumps or a frame takes long', async () => {
    const hair = await sim('sleek-long')
    hair.update(1 / 60, skinAt(-60))
    hair.update(1 / 60, skinAt(60))
    hair.update(3, skinAt(55))
    expect(hair.offsets.every(Number.isFinite)).toBe(true)
    expect(Math.max(...hair.offsets.map(Math.abs))).toBeLessThan(0.3)
  })
})

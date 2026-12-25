import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BONE, makeRig, restPose, skinMatrices, solvePose } from '@/body/skeleton'
import { readPack } from '@/core/pack'
import { qAxis } from '@/core/vec'
import { HairSim } from '@/hair/sim'
import { HAIR_BONES, hairLevels, hairWeights, poseStrands } from '@/hair/skin'
import { POINTS } from '@/hair/strands'
import { decodeClip, sampleClip, type ClipData } from '@/motion/clip'
import { bed, model, scalp, styleStrands } from './setup'

const rig = makeRig(model.joints(scalp.average))
const skinAt = (degrees: number): Float32Array => {
  const pose = restPose(rig)
  pose.q[BONE.head] = qAxis([0, 1, 0], (degrees * Math.PI) / 180)
  return skinMatrices(rig, solvePose(rig, pose))
}

async function guidesOf(id: string): Promise<Float32Array> {
  const strands = await styleStrands(id)
  const row = POINTS * 3
  const step = Math.floor(strands.count / 60)
  const guides = new Float32Array(60 * row)
  for (let g = 0; g < 60; g++) guides.set(strands.positions.subarray(g * step * row, (g * step + 1) * row), g * row)
  return guides
}
const levels = hairLevels(model, scalp.average)
const sim = async (id: string): Promise<HairSim> => new HairSim(await guidesOf(id), levels, bed.field)

/** Share of the points of the hair in the body, where the upper back has carried it. */
function inside(guides: Float32Array, offsets: Float32Array, skin: Float32Array): number {
  const w = [1, 0, 0]
  const m = BONE.spine_03 * 16
  let along = 0
  let deep = 0
  let all = 0
  for (let i = 0; i < guides.length / 3; i++) {
    const p = [0, 1, 2].map((c) => guides[i * 3 + c])
    along = i % POINTS ? along + Math.hypot(...p.map((v, c) => v - guides[i * 3 - 3 + c])) : 0
    hairWeights(levels, p[1], along, w)
    if (w[2] < 0.9) continue
    const world = [0, 1, 2].map((r) => offsets[i * 4 + r] + HAIR_BONES.reduce((sum, bone, b) => sum + w[b] * (skin[bone * 16 + r] * p[0] + skin[bone * 16 + 4 + r] * p[1] + skin[bone * 16 + 8 + r] * p[2] + skin[bone * 16 + 12 + r]), 0) - skin[m + 12 + r])
    const [x, y, z] = [0, 4, 8].map((c) => skin[m + c] * world[0] + skin[m + c + 1] * world[1] + skin[m + c + 2] * world[2])
    all++
    if (bed.field.at(x, y, z) < -0.004) deep++
  }
  return deep / all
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

  it('is still when the pose jumps to one with the head in another place', async () => {
    const hair = await sim('french-bob')
    const leaning = (degrees: number) => {
      const pose = restPose(rig)
      pose.q[BONE.pelvis] = qAxis([0, 0, 1], (degrees * Math.PI) / 180)
      return skinMatrices(rig, solvePose(rig, pose))
    }
    const goal = await sim('french-bob')
    goal.update(1 / 30, leaning(18))
    hair.update(1 / 30, leaning(0))
    hair.update(1 / 30, leaning(18))
    expect(Math.max(...hair.offsets.map((v, i) => Math.abs(v - goal.offsets[i])))).toBeLessThan(1e-4)
  })

  it('swings softly in a walk, without a jump from frame to frame', async () => {
    const hair = await sim('sleek-long')
    const clip = decodeClip(await readPack<ClipData>(new Uint8Array(readFileSync('public/assets/motion/clip-walk.pack'))))
    const pose = restPose(rig)
    const before = new Float32Array(hair.offsets.length)
    const speed = new Float32Array(hair.offsets.length)
    let jump = 0
    let far = 0
    for (let f = 0; f < 200; f++) {
      const skin = skinMatrices(rig, solvePose(rig, sampleClip(clip, (f / 60) % clip.duration, pose)))
      hair.update(1 / 60, skin)
      hair.offsets.forEach((v, i) => {
        // the first frames start from rest
        if (f > 5) jump = Math.max(jump, Math.abs(v - before[i] - speed[i]))
        speed[i] = v - before[i]
        before[i] = v
        far = Math.max(far, Math.abs(v))
      })
    }
    // tips may flick, whole strands may not
    expect(jump).toBeLessThan(0.05)
    expect(far).toBeLessThan(0.25)
  })

  it('lies on a back that leans forward', async () => {
    const guides = await guidesOf('sleek-long')
    const hair = new HairSim(guides, levels, bed.field)
    const pose = restPose(rig)
    pose.q[BONE.pelvis] = qAxis([1, 0, 0], 0.7)
    const skin = skinMatrices(rig, solvePose(rig, pose))
    for (let f = 0; f < 120; f++) hair.update(1 / 60, skin)
    expect(inside(guides, hair.offsets, skin)).toBeLessThan(0.02)
  })

  it('lies in the pose of the photo where the photo showed it', async () => {
    const guides = await guidesOf('sleek-long')
    const hair = new HairSim(guides, levels, bed.field)
    const pose = restPose(rig)
    pose.q[BONE.head] = qAxis([0, 0, 1], 0.35)
    pose.q[BONE.spine_03] = qAxis([1, 0, 0], 0.2)
    const skin = skinMatrices(rig, solvePose(rig, pose))
    const seen = poseStrands(levels, guides, POINTS, skin)
    const furthest = (): number => {
      const w = [1, 0, 0]
      let along = 0
      let far = 0
      for (let i = 0; i < guides.length / 3; i++) {
        const p = [0, 1, 2].map((c) => guides[i * 3 + c])
        along = i % POINTS ? along + Math.hypot(...p.map((v, c) => v - guides[i * 3 - 3 + c])) : 0
        hairWeights(levels, p[1], along, w)
        const off = [0, 1, 2].map((r) => hair.offsets[i * 4 + r] - seen[i * 3 + r] + HAIR_BONES.reduce((sum, bone, b) => sum + w[b] * (skin[bone * 16 + r] * p[0] + skin[bone * 16 + 4 + r] * p[1] + skin[bone * 16 + 8 + r] * p[2] + skin[bone * 16 + 12 + r]), 0))
        far = Math.max(far, Math.hypot(...off))
      }
      return far
    }
    hair.hold(skin)
    expect(furthest()).toBeGreaterThan(0.005)
    hair.know(skin)
    hair.hold(skin)
    expect(furthest()).toBeLessThan(0.001)
  })
})

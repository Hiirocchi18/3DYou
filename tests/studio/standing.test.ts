import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, BodyModel } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { BONE, makeRig, restPose, SIDES, solvePose, type Pose, type Rig } from '@/body/skeleton'
import { readPack } from '@/core/pack'
import { qAxis, qMul, rotate, type Vec3 } from '@/core/vec'
import { standUp } from '@/studio/standing'

let rig: Rig
beforeAll(async () => {
  const model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
  rig = makeRig(model.joints(model.shape(averageShape())))
})

/** Two metres away at the height of the chest: the picture ends at the waist, or below the feet. */
const camera = (height: number) => ({ width: 800, height, focal: 1000, cx: 400, cy: 400, position: [0, 1.35, 2] as Vec3, rotation: [0, 0, 0, 1] as [number, number, number, number] })
/** The whole figure tipped over sideways like a plank. */
const leaning = (angle: number): Pose => {
  const pose = restPose(rig)
  return { ...pose, q: pose.q.map((q, i) => (i === 0 ? qMul(qAxis([0, 0, 1], angle), q) : q)) }
}

describe('somebody whose legs the photo does not show', () => {
  it('stands with both feet flat on the floor, below a trunk that stays as it was', () => {
    for (const angle of [-0.45, 0, 0.3]) {
      const before = solvePose(rig, leaning(angle))
      const { pose, shift } = standUp(rig, leaning(angle), camera(700))!
      const after = solvePose(rig, pose)
      for (const s of SIDES) {
        expect(after.p[BONE[`foot_${s}`]][1]).toBeCloseTo(rig.joints[`foot_${s}`][1], 2)
        expect(rotate(after.q[BONE[`ball_${s}`]], [0, 0, 1])[1]).toBeCloseTo(-1, 3)
        const [knee, hip] = [after.p[BONE[`calf_${s}`]], after.p[BONE[`thigh_${s}`]]]
        expect(Math.hypot(knee[0] - hip[0], knee[2] - hip[2]) / (hip[1] - knee[1])).toBeLessThan(0.4)
      }
      // chest, head and hands keep their places to each other, and the camera of the photo follows by the same way
      for (const name of ['spine_03', 'head', 'hand_l', 'hand_r'])
        for (let c = 0; c < 3; c++) expect(after.p[BONE[name]][c] - before.p[BONE[name]][c]).toBeCloseTo(shift[c], 5)
      expect(Math.abs(shift[0]) + Math.abs(shift[2])).toBeLessThan(1e-6)
      // the weight rests between the feet, not beside them
      const middle = (after.p[BONE.foot_l][0] + after.p[BONE.foot_r][0]) / 2
      expect(Math.abs(after.p[BONE.pelvis][0] - middle)).toBeLessThan(0.12)
    }
  })

  it('leaves legs alone that the photo shows, and people who lie', () => {
    expect(standUp(rig, leaning(0.3), camera(2400))).toBeNull()
    expect(standUp(rig, leaning(1.5), camera(700))).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { BONE, BONES, restPose, SIDES, solvePose, type Pose } from '@/body/skeleton'
import { add, dist, dot, len, rotate, sub, type Vec3 } from '@/core/vec'
import { poseFor, POSES } from '@/motion/poses'
import { adjustBetween, aimHead, dragHandle, HANDLES, limitPose, matchSides, mirror, overLimit, resetJoint } from '@/motion/posing'
import { qFromVector, qMul } from '@/core/vec'
import { BODIES, widest } from './setup'

const { rig } = BODIES.average
const pose = poseFor('pose-relaxed', rig) as Pose
const place = (p: Pose, bone: string) => solvePose(rig, p).p[BONE[bone]]

describe('posing', () => {
  it('brings hands to a reachable point with the elbow bent the right way', () => {
    for (const side of SIDES) {
      const m = side === 'l' ? 1 : -1
      for (const at of [[0.35, 1.2, 0.3], [0.15, 1.45, 0.25], [0.45, 1.6, 0.1], [0.1, 1.0, 0.3]]) {
        const target: Vec3 = [m * at[0], at[1], at[2]]
        const next = dragHandle(rig, pose, `hand_${side}`, target)
        expect(dist(place(next, `hand_${side}`), target)).toBeLessThan(0.004)
        for (const bone of ['lowerarm', 'hand']) expect(overLimit(rig, next, `${bone}_${side}`), `${bone} ${at}`).toBeLessThan(0.2)
      }
    }
  })

  it('stretches towards a point out of reach without tearing the arm', () => {
    const next = dragHandle(rig, pose, 'hand_l', [3, 1.4, 0])
    const world = solvePose(rig, next)
    expect(dist(world.p[BONE.upperarm_l], world.p[BONE.hand_l])).toBeLessThanOrEqual(len(rig.offset[BONE.lowerarm_l]) + len(rig.offset[BONE.hand_l]) + 1e-6)
  })

  it('moves feet with knees to the front and never through the floor', () => {
    const next = dragHandle(rig, pose, 'foot_l', [0.15, 0.4, 0.25])
    expect(dist(place(next, 'foot_l'), [0.15, 0.4, 0.25])).toBeLessThan(0.004)
    const w = solvePose(rig, next)
    const middle = add(w.p[BONE.thigh_l], w.p[BONE.foot_l]).map((x) => x / 2) as Vec3
    expect(dot(sub(w.p[BONE.calf_l], middle), rotate(w.q[0], [0, 0, 1]))).toBeGreaterThan(0.05)
    expect(place(dragHandle(rig, pose, 'foot_r', [-0.1, -0.5, 0]), 'foot_r')[1]).toBeGreaterThan(rig.joints.foot_r[1] - 0.004)
  })

  it('moves the hips over standing feet', () => {
    const hips = solvePose(rig, pose).p[0]
    const next = dragHandle(rig, pose, 'pelvis', add(hips, [0.06, -0.15, 0.03]))
    for (const s of SIDES) expect(dist(place(next, `foot_${s}`), place(pose, `foot_${s}`))).toBeLessThan(0.004)
    expect(place(next, 'pelvis')[1]).toBeLessThan(hips[1] - 0.12)
  })

  it('answers every handle, changing nothing when it is not moved', () => {
    for (const { id, bone } of HANDLES) {
      const next = dragHandle(rig, pose, id, place(pose, bone))
      expect(widest(pose, next), id).toBeLessThan(0.12)
      expect(dragHandle(rig, pose, id, add(place(pose, bone), [0.05, 0.03, 0.08])).q.flat().every(Number.isFinite)).toBe(true)
    }
  })

  it('knows what people can do', () => {
    const broken = restPose(rig)
    broken.q[BONE.calf_l] = qMul(broken.q[BONE.calf_l], qFromVector([-1, 0, 0]))
    expect(overLimit(rig, broken, 'calf_l')).toBeGreaterThan(0.5)
    const fixed = limitPose(rig, broken)
    for (const b of BONES) expect(overLimit(rig, fixed, b), b).toBeLessThan(1e-3)
    for (const { id } of POSES) for (const b of BONES) expect(overLimit(rig, poseFor(id, rig) as Pose, b), `${id} ${b}`).toBeLessThan(0.35)
  })

  it('looks where it is told', () => {
    const target: Vec3 = [1, 1.6, 2]
    const next = aimHead(rig, pose, target)
    const w = solvePose(rig, next)
    const front = rotate(w.q[BONE.head], [0, 0, 1])
    const way = sub(target, w.p[BONE.head])
    expect(dot(front, way) / len(way)).toBeGreaterThan(0.98)
  })

  it('mirrors, matches sides, resets and stores differences', () => {
    const wave = poseFor('pose-wave', rig) as Pose
    expect(widest(mirror(mirror(wave)), wave)).toBeLessThan(1e-6)
    const same = matchSides(wave, 'r')
    expect(widest({ ...same, q: [same.q[BONE.upperarm_l]] }, { ...same, q: [mirror(wave).q[BONE.upperarm_l]] })).toBeLessThan(1e-6)
    const back = resetJoint(wave, pose, 'upperarm_r', true)
    expect(back.q[BONE.pinky_03_r]).toEqual(pose.q[BONE.pinky_03_r])
    expect(back.q[BONE.upperarm_l]).toEqual(wave.q[BONE.upperarm_l])
    const offsets = adjustBetween(pose, wave)
    expect(widest({ hip: wave.hip, q: BONES.map((b, i) => qMul(pose.q[i], qFromVector(offsets[b] ?? [0, 0, 0]))) }, wave)).toBeLessThan(2e-3)
  })
})

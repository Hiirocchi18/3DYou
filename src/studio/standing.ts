/**
 * How somebody stands whose legs the photo does not show. The reader can only guess them, and mostly carries the lean of
 * the trunk on into legs and feet, so that the whole figure tips over like a plank. What the photo shows stays as it is:
 * the chest and everything that hangs on it. Below it the hips come upright and the legs carry the person.
 */
import type { Scan } from '@/avatar/types'
import { BONE, BONES, followChildren, reach, SIDES, solvePose, toPose, type Pose, type Rig } from '@/body/skeleton'
import { add, len, mul, qAxis, qBetween, qIdentity, qInv, qMul, rotate, slerp, sub, type Quat, type Vec3 } from '@/core/vec'

export interface Standing {
  pose: Pose
  /** How far the chest has moved in the world, in metres. The camera of the photo goes along. */
  shift: Vec3
}

/** Hips lean this much by themselves, and further only when the trunk leans more than a back can bend. In radians. */
const HIP_LEAN = 0.12
const BACK_BEND = 0.5
/** From here on somebody lies or hangs, and standing would be wrong. */
const LYING = 1.25
/** Share of the length of the legs that is used: a straight knee looks stiff. */
const REACH = 0.994
/** Toes point outwards a little, in radians. */
const TOES_OUT = 0.1

const UP: Vec3 = [0, 1, 0]
const tilt = (q: Quat) => Math.acos(Math.min(1, Math.max(-1, rotate(q, UP)[1])))

/** Whether a place lies inside the picture. */
function inPhoto({ width, height, focal, cx, cy, position, rotation }: Scan['camera'], at: Vec3): boolean {
  const [x, y, z] = rotate(qInv(rotation), sub(at, position))
  if (z > -0.05) return false
  const [u, v] = [cx - (focal * x) / z, cy + (focal * y) / z]
  return u > 0 && u < width && v > 0 && v < height
}

/** The pose to stand in, or null when the photo shows a knee or a person who does not stand. */
export function standUp(rig: Rig, pose: Pose, camera: Scan['camera']): Standing | null {
  const world = solvePose(rig, pose)
  if (SIDES.some((s) => inPhoto(camera, world.p[BONE[`calf_${s}`]]))) return null
  const [pelvis, low, middle, chest] = [BONE.pelvis, BONE.spine_01, BONE.spine_02, BONE.spine_03]
  const lean = tilt(world.q[chest])
  if (lean > LYING) return null

  // the hips come upright and the back makes up for it, joint by joint, until the chest is as it was
  const crooked = tilt(world.q[pelvis])
  const kept = Math.min(1, Math.max(HIP_LEAN, lean - BACK_BEND) / Math.max(1e-6, crooked))
  const righting = slerp(qBetween(rotate(world.q[pelvis], UP), UP), qIdentity(), kept)
  const turned = solvePose(rig, { ...pose, q: pose.q.map((q, i) => (i === pelvis ? qMul(righting, q) : q)) })
  ;[low, middle, chest].forEach((bone, i) => {
    const parent = i ? [low, middle][i - 1] : pelvis
    turned.p[bone] = add(turned.p[parent], rotate(turned.q[parent], rig.offset[bone]))
    turned.q[bone] = qMul(slerp(righting, qIdentity(), (i + 1) / 3), world.q[bone])
  })
  followChildren(rig, turned, chest, pose)

  // the feet lie flat below the hips, and a little towards the side to which the trunk leans, as balance wants it
  const ahead = rotate(turned.q[pelvis], [0, 0, 1])
  const heading = Math.atan2(ahead[0], ahead[2])
  const turn = qAxis(UP, heading)
  const hips = mul(add(turned.p[BONE.thigh_l], turned.p[BONE.thigh_r]), 0.5)
  const balance = mul(sub(turned.p[chest], hips), 0.4)
  const span = (rig.thigh + rig.calf) * REACH
  const { joints } = rig
  const feet = SIDES.map((s, i): Vec3 => {
    const beside = rotate(turn, [(joints[`thigh_${s}`][0] * 2 + joints[`foot_${s}`][0]) / 3, 0, i ? -0.03 : 0.03])
    return [hips[0] + balance[0] + beside[0], joints[`foot_${s}`][1], hips[2] + balance[2] + beside[2]]
  })
  const high = Math.min(...SIDES.map((s, i) => {
    const hip = turned.p[BONE[`thigh_${s}`]]
    const aside = Math.hypot(feet[i][0] - hip[0], feet[i][2] - hip[2])
    return feet[i][1] + Math.sqrt(Math.max(0, span * span - aside * aside)) - hip[1]
  }))
  const move: Vec3 = [world.p[chest][0] - turned.p[chest][0], high, world.p[chest][2] - turned.p[chest][2]]
  for (let i = 0; i < BONES.length; i++) turned.p[i] = add(turned.p[i], move)

  SIDES.forEach((s, i) => {
    const thigh = BONE[`thigh_${s}`]
    const [calf, foot, ball] = [thigh + 1, thigh + 2, thigh + 3]
    // hanging straight down first, with the knees to the front
    for (const bone of [thigh, calf]) turned.q[bone] = qMul(turn, rig.rest[bone])
    turned.p[calf] = add(turned.p[thigh], rotate(turned.q[thigh], rig.offset[calf]))
    turned.p[foot] = add(turned.p[calf], rotate(turned.q[calf], rig.offset[foot]))
    reach(turned, thigh, [feet[i][0] + move[0], feet[i][1], feet[i][2] + move[2]])
    turned.q[foot] = turned.q[ball] = qMul(qMul(turn, qAxis(UP, i ? -TOES_OUT : TOES_OUT)), rig.rest[foot])
    turned.p[ball] = add(turned.p[foot], rotate(turned.q[foot], rig.offset[ball]))
  })
  const shift = sub(turned.p[chest], world.p[chest])
  return len(shift) < 2 ? { pose: toPose(rig, turned), shift } : null
}

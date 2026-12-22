/** A first guess of the pose from the landmarks alone. */
import { BONE, BONES, FINGERS, PARENT, type Rig, type WorldPose } from '@/body/skeleton'
import { across, add, cross, dot, len, mul, qBasis, qIdentity, qInv, qMul, rotate, slerp, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import type { PosePoint } from '@/photo/types'

/** MediaPipe's world axes (x right, y down, z away) to camera space (x right, y up, z towards the viewer). */
export const toCamera = (p: PosePoint): Vec3 => [p.world[0], -p.world[1], -p.world[2]]

const MIRRORED = { l: 0, r: 1 } as const

export function startPose(rig: Rig, pose: PosePoint[], hip: Vec3): WorldPose {
  const at = (i: number) => toCamera(pose[i])
  const side = (s: 'l' | 'r', left: number) => at(left + MIRRORED[s])
  const q: Quat[] = new Array(BONES.length)
  const hips = mul(add(at(23), at(24)), 0.5)
  const chest = mul(add(at(11), at(12)), 0.5)
  const up = unit(sub(chest, hips))

  const frame = (x: Vec3, y: Vec3): Quat => {
    const ax = across(x, y)
    return qBasis(ax, y, cross(ax, y))
  }
  const pelvis = frame(sub(at(23), at(24)), up)
  const ribs = frame(sub(at(11), at(12)), up)
  q[BONE.pelvis] = pelvis
  q[BONE.spine_01] = slerp(pelvis, ribs, 0.33)
  q[BONE.spine_02] = slerp(pelvis, ribs, 0.66)
  q[BONE.spine_03] = ribs
  // the face plane: ears give the sideways axis, the nose the direction it looks
  const ears = sub(at(7), at(8))
  const middle = mul(add(at(7), at(8)), 0.5)
  const ahead = sub(at(0), middle)
  const headX = unit(ears)
  const headZ = across(ahead, headX)
  // the nose sits about 12 degrees below the ears' level when the head is upright
  const level = qBasis(headX, cross(headZ, headX), headZ)
  const head = qMul(level, [Math.sin(-0.1), 0, 0, Math.cos(-0.1)])
  q[BONE.neck_01] = slerp(ribs, head, 0.45)
  q[BONE.head] = head

  for (const s of ['l', 'r'] as const) {
    q[BONE[`clavicle_${s}`]] = ribs
    const shoulder = side(s, 11)
    const elbow = side(s, 13)
    const wrist = side(s, 15)
    const pinky = side(s, 17)
    const index = side(s, 19)
    const upper = unit(sub(elbow, shoulder))
    const fore = unit(sub(wrist, elbow))
    const palm = unit(sub(mul(add(pinky, index), 0.5), wrist))
    const handX = across(s === 'l' ? sub(pinky, index) : sub(index, pinky), palm)
    // the elbow's own bend tells where its hinge is; a straight arm borrows the resting relation
    const bend = cross(upper, fore)
    const relaxed = rotate(ribs, rotate(rig.rest[BONE[`upperarm_${s}`]], [1, 0, 0]))
    const trust = Math.min(1, Math.max(0, (len(bend) - 0.15) / 0.3))
    const hinge = unit(add(mul(unit(bend), trust), mul(relaxed, 1 - trust)))
    q[BONE[`upperarm_${s}`]] = frame(hinge, upper)
    q[BONE[`lowerarm_${s}`]] = frame(hinge, fore)
    q[BONE[`hand_${s}`]] = qBasis(handX, palm, cross(handX, palm))

    const hipJoint = side(s, 23)
    const knee = side(s, 25)
    const ankle = side(s, 27)
    const heel = side(s, 29)
    const toe = side(s, 31)
    const thigh = unit(sub(knee, hipJoint))
    const shin = unit(sub(ankle, knee))
    const heading = unit(sub(toe, heel))
    // knees bend backwards: the hinge is at right angles to the foot's heading
    const kneeBend = cross(thigh, shin)
    const fromFoot = across(cross(thigh, heading), thigh)
    const footHinge = dot(fromFoot, rotate(pelvis, [1, 0, 0])) < 0 ? mul(fromFoot, -1) : fromFoot
    const bendTrust = Math.min(1, Math.max(0, (len(kneeBend) - 0.2) / 0.3))
    const legHinge = unit(add(mul(footHinge, 1 - bendTrust), mul(dot(kneeBend, footHinge) < 0 ? footHinge : unit(kneeBend), bendTrust)))
    q[BONE[`thigh_${s}`]] = frame(legHinge, thigh)
    q[BONE[`calf_${s}`]] = frame(legHinge, shin)
    const footX = across(rotate(q[BONE[`calf_${s}`]], [1, 0, 0]), heading)
    q[BONE[`foot_${s}`]] = qBasis(footX, heading, cross(footX, heading))
    q[BONE[`ball_${s}`]] = q[BONE[`foot_${s}`]]
    for (const f of FINGERS)
      for (let i = 1; i <= 3; i++) {
        const bone = BONE[`${f}_0${i}_${s}`]
        q[bone] = qMul(q[PARENT[bone]], rig.restLocal[bone])
      }
  }
  for (let i = 0; i < BONES.length; i++) q[i] ??= qIdentity()
  // positions follow from the rotations; only the pelvis is needed to encode the pose
  const p: Vec3[] = BONES.map(() => [0, 0, 0])
  p[0] = add(hip, rotate(q[0], rig.offset[0]))
  return { q, p }
}

/** Rotation of b seen from a. */
export const between = (a: Quat, b: Quat): Quat => qMul(qInv(a), b)

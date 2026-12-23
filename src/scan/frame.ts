/** Puts a person who was measured in front of a camera onto the floor of the avatar's world. */
import { BONE, type Rig, type WorldPose } from '@/body/skeleton'
import { clamp } from '@/core/linalg'
import { across, add, cross, mul, qBasis, qInv, qMul, rotate, unit, type Quat, type Vec3 } from '@/core/vec'

/** World point = turn x camera-space point + shift. The camera itself therefore stands at `shift`. */
export interface Placement {
  turn: Quat
  shift: Vec3
}

/**
 * World frame in which the person stands upright and faces +Z.
 *
 * `lean` points from the feet to the centre of mass in camera space. Someone who stands has it straight above the
 * feet. Phones are held level more often than tilted sideways, so only half of a sideways lean is taken for a
 * tilted camera, while most of a lean towards or away from it is. `sure` is 1 when the legs were seen, less when not.
 */
export function placeInWorld(rig: Rig, world: WorldPose, lean: Vec3, sure: number, points: Float32Array): Placement {
  const l = unit(lean)
  // someone lying down is stood up
  const lying = l[1] < 0.7
  const up = lying ? l : unit([clamp(l[0] / l[1], -0.25, 0.25) * 0.5 * sure, 1, clamp(l[2] / l[1], -0.6, 0.6) * (0.35 + 0.5 * sure)])
  const facing = (bone: string) => rotate(qMul(world.q[BONE[bone]], qInv(rig.rest[BONE[bone]])), [0, 0, 1])
  const forward = across(add(facing('pelvis'), facing('spine_03')), up)
  const turn = qInv(qBasis(cross(up, forward), up, forward))
  const hips = rotate(turn, mul(add(world.p[BONE.thigh_l], world.p[BONE.thigh_r]), 0.5))
  let low = Infinity
  for (let i = 0; i < points.length; i += 3) low = Math.min(low, rotate(turn, [points[i], points[i + 1], points[i + 2]])[1])
  return { turn, shift: [-hips[0], -low, -hips[2]] }
}

export const movedWorld = (world: WorldPose, { turn, shift }: Placement): WorldPose => ({
  q: world.q.map((q) => qMul(turn, q)),
  p: world.p.map((p) => add(rotate(turn, p), shift)),
})

/** Position of a joint that has no bone of its own, such as an eye, in a posed skeleton. */
export function jointAt(rig: Rig, world: WorldPose, bone: string, at: Vec3): Vec3 {
  const i = BONE[bone]
  const from = rig.joints[bone]
  return add(world.p[i], rotate(qMul(world.q[i], qInv(rig.rest[i])), [at[0] - from[0], at[1] - from[1], at[2] - from[2]]))
}

/** How far a bone turned away from the way it points at rest, in the frame of `world`. */
export const turnOf = (rig: Rig, world: WorldPose, bone: string): Quat => qMul(world.q[BONE[bone]], qInv(rig.rest[BONE[bone]]))


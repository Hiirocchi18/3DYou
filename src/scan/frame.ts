/** Puts a person who was measured in front of a camera onto the floor of the avatar's world. */
import type { ScanGarment } from '@/avatar/types'
import { BONE, type Rig, type WorldPose } from '@/body/skeleton'
import { skinPositions } from '@/core/mesh'
import { across, add, cross, dot, mul, qBasis, qInv, qMul, rotate, type Quat, type Vec3 } from '@/core/vec'
import { lowest } from '@/fit/ground'
import { stanceOf } from '@/fit/shoeStance'

/** World point = turn x camera-space point + shift. The camera itself therefore stands at `shift`. */
export interface Placement {
  turn: Quat
  shift: Vec3
}

/**
 * World frame in which the person stands upright on the floor and faces +Z. `up` points upwards in camera space, and `points` are
 * the skin and the shoes there. The floor lies `lift` metres below the origin: an avatar in shoes is raised by that much.
 */
export function placeInWorld(rig: Rig, world: WorldPose, up: Vec3, points: ArrayLike<number>, lift = 0): Placement {
  const facing = (bone: string) => rotate(qMul(world.q[BONE[bone]], qInv(rig.rest[BONE[bone]])), [0, 0, 1])
  const forward = across(add(facing('pelvis'), facing('spine_03')), up)
  const turn = qInv(qBasis(cross(up, forward), up, forward))
  const hips = rotate(turn, mul(add(world.p[BONE.thigh_l], world.p[BONE.thigh_r]), 0.5))
  return { turn, shift: [-hips[0], -dot(up, lowest(points, up)) - lift, -hips[2]] }
}

/** A garment on the body it is bound to, at rest. */
export function atRest({ bindIds, bindWeights, offsets }: Pick<ScanGarment, 'bindIds' | 'bindWeights' | 'offsets'>, rest: ArrayLike<number>): Float32Array {
  const positions = Float32Array.from(offsets)
  for (let i = 0; i < positions.length; i += 3) for (let k = i; k < i + 3; k++) for (let c = 0; c < 3; c++) positions[i + c] += bindWeights[k] * rest[bindIds[k] * 3 + c]
  return positions
}

/** Shoes in the pose of the photo, and how far an avatar in them is raised above the floor. `rest` is the body they are bound to. */
export function shoesOn(garments: readonly ScanGarment[], rest: ArrayLike<number>, rig: Rig, matrices: Float32Array): { points: Float32Array[]; lift: number } {
  const shoes = garments.filter(({ slot }) => slot === 'shoes').map((garment) => ({ positions: atRest(garment, rest), bones: garment.bones, weights: garment.weights }))
  const { raise, depth } = stanceOf(shoes, rig)
  const flat = Math.max(0, ...shoes.map(({ positions }) => -lowest(positions, [0, 1, 0])[1]))
  return { points: shoes.map(({ positions, bones, weights }) => skinPositions(positions, bones, weights, matrices)), lift: raise.l || raise.r ? depth : flat }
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


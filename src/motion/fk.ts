/**
 * Forward kinematics without garbage. The functions in body/skeleton.ts return new arrays, which is right for
 * tools and fitting; the performer runs several passes per frame, so these variants write into arrays that
 * are allocated once. Both share the same types, so `reach` and the other helpers work on the results.
 */
import { BONE_COUNT, PARENT, type Pose, type Rig, type WorldPose } from '@/body/skeleton'
import type { Quat, Vec3 } from '@/core/vec'

export const newPose = (): Pose => ({ hip: [0, 0, 0], q: Array.from({ length: BONE_COUNT }, (): Quat => [0, 0, 0, 1]) })
export const newWorld = (): WorldPose => ({
  q: Array.from({ length: BONE_COUNT }, (): Quat => [0, 0, 0, 1]),
  p: Array.from({ length: BONE_COUNT }, (): Vec3 => [0, 0, 0]),
})

export function copyPose(from: Pose, to: Pose = newPose()): Pose {
  copy3(from.hip, to.hip)
  for (let i = 0; i < BONE_COUNT; i++) copy4(from.q[i], to.q[i])
  return to
}

export const copy3 = (from: Vec3, to: Vec3): void => {
  to[0] = from[0]
  to[1] = from[1]
  to[2] = from[2]
}
export const copy4 = (from: Quat, to: Quat): void => {
  to[0] = from[0]
  to[1] = from[1]
  to[2] = from[2]
  to[3] = from[3]
}

/** out = a * b. `out` may be a or b. */
export const mulInto = (a: Quat, b: Quat, out: Quat): void => {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  out[0] = aw * bx + ax * bw + ay * bz - az * by
  out[1] = aw * by - ax * bz + ay * bw + az * bx
  out[2] = aw * bz + ax * by - ay * bx + az * bw
  out[3] = aw * bw - ax * bx - ay * by - az * bz
}
/** out = inverse(a) * b. */
export const localInto = (a: Quat, b: Quat, out: Quat): void => {
  const ax = -a[0]
  const ay = -a[1]
  const az = -a[2]
  const aw = a[3]
  const [bx, by, bz, bw] = b
  out[0] = aw * bx + ax * bw + ay * bz - az * by
  out[1] = aw * by - ax * bz + ay * bw + az * bx
  out[2] = aw * bz + ax * by - ay * bx + az * bw
  out[3] = aw * bw - ax * bx - ay * by - az * bz
}
/** out = base + v turned by q. */
export const placeInto = (base: Vec3, q: Quat, v: Vec3, out: Vec3): void => {
  const [x, y, z, w] = q
  const tx = 2 * (y * v[2] - z * v[1])
  const ty = 2 * (z * v[0] - x * v[2])
  const tz = 2 * (x * v[1] - y * v[0])
  out[0] = base[0] + v[0] + w * tx + y * tz - z * ty
  out[1] = base[1] + v[1] + w * ty + z * tx - x * tz
  out[2] = base[2] + v[2] + w * tz + x * ty - y * tx
}
/** Normalised linear blend along the shorter way: for small steps the same as slerp, and much cheaper. */
export const blendInto = (a: Quat, b: Quat, t: number, out: Quat): void => {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -t : t
  const k = 1 - t
  const x = a[0] * k + b[0] * s
  const y = a[1] * k + b[1] * s
  const z = a[2] * k + b[2] * s
  const w = a[3] * k + b[3] * s
  const l = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1)
  out[0] = x * l
  out[1] = y * l
  out[2] = z * l
  out[3] = w * l
}
export const blendPoseInto = (a: Pose, b: Pose, t: number, out: Pose): void => {
  for (let c = 0; c < 3; c++) out.hip[c] = a.hip[c] + (b.hip[c] - a.hip[c]) * t
  for (let i = 0; i < BONE_COUNT; i++) blendInto(a.q[i], b.q[i], t, out.q[i])
}

const HIP: Vec3 = [0, 0, 0]

export function fk(rig: Rig, pose: Pose, world: WorldPose): WorldPose {
  for (let c = 0; c < 3; c++) HIP[c] = pose.hip[c] * rig.leg
  copy4(pose.q[0], world.q[0])
  placeInto(HIP, world.q[0], rig.offset[0], world.p[0])
  for (let i = 1; i < BONE_COUNT; i++) {
    const parent = PARENT[i]
    mulInto(world.q[parent], pose.q[i], world.q[i])
    placeInto(world.p[parent], world.q[parent], rig.offset[i], world.p[i])
  }
  return world
}

/** The last bone of the chain below each bone. Bones are listed limb by limb, so a subtree is a range. */
const LAST = Array.from({ length: BONE_COUNT }, (_, root) => {
  let last = root
  for (let i = root + 1; i < BONE_COUNT; i++) {
    let a = PARENT[i]
    while (a > root) a = PARENT[a]
    if (a === root) last = i
  }
  return last
})
const BELOW = LAST.map((last, root) => {
  const list: number[] = []
  for (let i = root + 1; i <= last; i++) {
    let a = PARENT[i]
    while (a > root) a = PARENT[a]
    if (a === root) list.push(i)
  }
  return list
})

/** Moves everything below a bone along with it, keeping the local rotations of `pose`. */
export function carry(rig: Rig, world: WorldPose, bone: number, pose: Pose): void {
  for (const i of BELOW[bone]) {
    const parent = PARENT[i]
    mulInto(world.q[parent], pose.q[i], world.q[i])
    placeInto(world.p[parent], world.q[parent], rig.offset[i], world.p[i])
  }
}

/** Local rotations and the hip position from a solved world pose. */
export function localize(rig: Rig, world: WorldPose, out: Pose): Pose {
  for (let i = BONE_COUNT - 1; i > 0; i--) localInto(world.q[PARENT[i]], world.q[i], out.q[i])
  copy4(world.q[0], out.q[0])
  const o = rig.offset[0]
  placeInto(world.p[0], world.q[0], [-o[0], -o[1], -o[2]], out.hip)
  for (let c = 0; c < 3; c++) out.hip[c] /= rig.leg
  return out
}

export const lift = (world: WorldPose, y: number): void => {
  if (y) for (let i = 0; i < BONE_COUNT; i++) world.p[i][1] += y
}

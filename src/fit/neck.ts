/**
 * Joins the head to the neck again. The face shows exactly where the head is and how large, the body fit only about, so
 * that the two differ by a centimetre or two. The skin of the neck makes up for it, and the joints move with the skin.
 */
import type { BodyModel, BodyShape } from '@/body/BodyModel'
import { BONE, makeRig, PARENT, solvePose, toPose, type Rig, type WorldPose } from '@/body/skeleton'
import { smoothstep } from '@/core/linalg'
import { add, len, qInv, qMul, rotate, sub, type Vec3 } from '@/core/vec'

export interface Joined {
  /** What to add to the body of the controls, base mesh x 3. */
  offsets: Float32Array
  rig: Rig
  /** The same pose with every joint at the end of its bone. */
  world: WorldPose
}

/** `before` is what has been added to the body already. */
export function joinHead(model: BodyModel, shape: BodyShape, found: { rig: Rig; world: WorldPose }, size: number, before: Float32Array | null = null): Joined {
  const plain = model.shape(shape)
  const rest = before ? plain.map((v, i) => v + before[i]) : plain.slice()
  const joints = model.joints(rest)
  const { head, neck_01 } = BONE
  // everything on the head moves with it, and the neck the more the higher
  const count = rest.length / 3
  const share = new Float32Array(count)
  for (let v = 0; v < count; v++) {
    let fixed = 0
    for (let j = 0; j < 4; j++) if (model.skinBones[v * 4 + j] === head) fixed += model.skinWeights[v * 4 + j]
    share[v] = fixed + (1 - fixed) * smoothstep(joints.neck_01[1] - 0.012, joints.head[1], rest[v * 3 + 1])
  }
  const target = found.world.p[head]
  const pose = toPose(found.rig, found.world)
  const moved = rest.slice()
  let shift: Vec3 = [0, 0, 0]
  let rig = found.rig
  let world = found.world
  for (let round = 0; round < 6; round++) {
    for (let v = 0; v < count; v++) for (let c = 0; c < 3; c++) moved[v * 3 + c] = rest[v * 3 + c] + share[v] * ((size - 1) * (rest[v * 3 + c] - joints.head[c]) + shift[c])
    rig = makeRig(model.joints(moved))
    world = solvePose(rig, pose)
    const gap = sub(target, world.p[head])
    if (len(gap) < 5e-5) break
    const above = PARENT[head]
    const below = neck_01
    // the skin between the ends of the neck turns with both of its bones
    const turned = [above, below].map((b) => rotate(qInv(qMul(world.q[b], qInv(rig.rest[b]))), gap))
    shift = add(shift, [0, 1, 2].map((c) => (turned[0][c] + turned[1][c]) / 2) as Vec3)
  }
  return { offsets: moved.map((v, i) => v - rest[i] + (before?.[i] ?? 0)), rig, world }
}

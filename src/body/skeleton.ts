/**
 * The canonical skeleton every part of the app shares: photo fitting, animation clips, hands and export.
 *
 * Each bone carries an anatomical frame that is derived from joint positions by one rule on every body:
 *   limbs       Y along the bone, X the flexion hinge (positive X flexes elbow, knee and finger), Z = X x Y
 *   hand        Y from the wrist to the middle of the four knuckles, X the palm's flexion axis, Z out of the palm
 *   foot, ball  X to the avatar's left, Y the heading on the ground, Z down
 *   core        pelvis, spine, neck, head and clavicles are aligned with the world at rest
 *
 * A pose is a hip position in leg lengths plus one local rotation per bone, so the same pose fits every
 * body. World: metres, Y up, the avatar faces +Z and its left side is +X.
 */
import { across, add, cross, dot, ease, len, mix3, mul, qAxis, qBasis, qBetween, qIdentity, qInv, qMul, qUnit, rotate, slerp, sub, swingTwist, unit, writeMatrix, type Quat, type Vec3 } from '@/core/vec'

export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const
export const SIDES = ['l', 'r'] as const
export type Side = (typeof SIDES)[number]

const bones: [name: string, parent: string | null][] = [
  ['pelvis', null],
  ['spine_01', 'pelvis'],
  ['spine_02', 'spine_01'],
  ['spine_03', 'spine_02'],
  ['neck_01', 'spine_03'],
  ['head', 'neck_01'],
]
for (const s of SIDES) {
  bones.push([`clavicle_${s}`, 'spine_03'], [`upperarm_${s}`, `clavicle_${s}`], [`lowerarm_${s}`, `upperarm_${s}`], [`hand_${s}`, `lowerarm_${s}`])
  for (const f of FINGERS) bones.push([`${f}_01_${s}`, `hand_${s}`], [`${f}_02_${s}`, `${f}_01_${s}`], [`${f}_03_${s}`, `${f}_02_${s}`])
}
for (const s of SIDES) bones.push([`thigh_${s}`, 'pelvis'], [`calf_${s}`, `thigh_${s}`], [`foot_${s}`, `calf_${s}`], [`ball_${s}`, `foot_${s}`])

/** The 52 posed bones, parents first. */
export const BONES: readonly string[] = bones.map(([name]) => name)
export const BONE: Readonly<Record<string, number>> = Object.fromEntries(BONES.map((name, i) => [name, i]))
export const PARENT: readonly number[] = bones.map(([, parent]) => (parent === null ? -1 : BONE[parent]))
export const BONE_COUNT = BONES.length

/**
 * Helper bones that spread arm twist along the limb so wrists and shoulders do not collapse. They follow
 * the 52 posed bones in skin indices, and each is a child of the bone named second.
 */
export const TWISTS = [
  ['lowerarm_twist_01_l', 'lowerarm_l'],
  ['lowerarm_twist_01_r', 'lowerarm_r'],
  ['upperarm_twist_01_l', 'upperarm_l'],
  ['upperarm_twist_01_r', 'upperarm_r'],
] as const
export const SKIN_BONE_COUNT = BONE_COUNT + TWISTS.length

/** Rest positions by bone name, plus the tips `${finger}_tip_${side}` and `toe_${side}`. */
export type Joints = Record<string, Vec3>

export interface Pose {
  /** Centre between the hip joints, in leg lengths. */
  hip: Vec3
  /** Local rotation of every bone in BONES order. */
  q: Quat[]
}

export interface Rig {
  joints: Joints
  /** World rotation of each bone's anatomical frame at rest. */
  rest: Quat[]
  /** Rest rotation relative to the parent. */
  restLocal: Quat[]
  /** Joint position in the parent's frame. For the pelvis: relative to the centre between the hips. */
  offset: Vec3[]
  thigh: number
  calf: number
  /** Hip to sole, the unit of Pose.hip. */
  leg: number
}

/** World rotations and positions of the 52 bones. */
export interface WorldPose {
  q: Quat[]
  p: Vec3[]
}

const frame = (along: Vec3, hinge: Vec3): Quat => {
  const y = unit(along)
  const x = across(hinge, y)
  return qBasis(x, y, cross(x, y))
}

/** World rotation of every anatomical frame at rest, from joint positions alone. */
export function restFrames(joints: Joints): Quat[] {
  const frames: Record<string, Quat> = {}
  for (const name of ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head', 'clavicle_l', 'clavicle_r']) frames[name] = qIdentity()
  for (const s of SIDES) {
    const at = (name: string) => joints[`${name}_${s}`]
    const knuckles = ['index_01', 'middle_01', 'ring_01', 'pinky_01'].map(at)
    const handY = unit(sub(mul(knuckles.reduce(add), 0.25), at('hand')))
    const handX = across(s === 'l' ? sub(knuckles[3], knuckles[0]) : sub(knuckles[0], knuckles[3]), handY)
    frames[`hand_${s}`] = qBasis(handX, handY, cross(handX, handY))

    const upper = unit(sub(at('lowerarm'), at('upperarm')))
    const fore = unit(sub(at('hand'), at('lowerarm')))
    let hinge = cross(upper, fore)
    if (len(hinge) < 0.12) hinge = handX
    frames[`upperarm_${s}`] = frame(upper, hinge)
    frames[`lowerarm_${s}`] = frame(fore, hinge)

    for (const f of FINGERS) {
      const p = [at(`${f}_01`), at(`${f}_02`), at(`${f}_03`), joints[`${f}_tip_${s}`]]
      for (let i = 0; i < 3; i++) {
        const along = unit(sub(p[i + 1], p[i]))
        frames[`${f}_0${i + 1}_${s}`] = frame(along, f === 'thumb' ? cross(along, unit(sub(at('pinky_01'), p[0]))) : handX)
      }
    }

    frames[`thigh_${s}`] = frame(sub(at('calf'), at('thigh')), [1, 0, 0])
    frames[`calf_${s}`] = frame(sub(at('foot'), at('calf')), [1, 0, 0])
    const toBall = sub(at('ball'), at('foot'))
    const heading = unit([toBall[0], 0, toBall[2]])
    const footX = unit(cross(heading, [0, -1, 0]))
    frames[`foot_${s}`] = qBasis(footX, heading, cross(footX, heading))
    frames[`ball_${s}`] = frames[`foot_${s}`]
  }
  return BONES.map((name) => frames[name])
}

export function makeRig(joints: Joints): Rig {
  const rest = restFrames(joints)
  const hips = mul(add(joints.thigh_l, joints.thigh_r), 0.5)
  const thigh = len(sub(joints.calf_l, joints.thigh_l))
  const calf = len(sub(joints.foot_l, joints.calf_l))
  return {
    joints,
    rest,
    restLocal: rest.map((q, i) => (PARENT[i] < 0 ? q : qMul(qInv(rest[PARENT[i]]), q))),
    offset: BONES.map((name, i) => (PARENT[i] < 0 ? sub(joints.pelvis, hips) : rotate(qInv(rest[PARENT[i]]), sub(joints[name], joints[BONES[PARENT[i]]])))),
    thigh,
    calf,
    leg: thigh + calf + joints.foot_l[1],
  }
}

/** The body's own rest pose. */
export function restPose(rig: Rig): Pose {
  const hips = mul(add(rig.joints.thigh_l, rig.joints.thigh_r), 0.5)
  return { hip: mul(hips, 1 / rig.leg), q: rig.restLocal.map((q) => [...q] as Quat) }
}

/** Forward kinematics. */
export function solvePose(rig: Rig, pose: Pose): WorldPose {
  const q: Quat[] = new Array(BONE_COUNT)
  const p: Vec3[] = new Array(BONE_COUNT)
  const hip = mul(pose.hip, rig.leg)
  for (let i = 0; i < BONE_COUNT; i++) {
    const parent = PARENT[i]
    if (parent < 0) {
      q[i] = pose.q[i]
      p[i] = add(hip, rotate(pose.q[i], rig.offset[i]))
    } else {
      q[i] = qMul(q[parent], pose.q[i])
      p[i] = add(p[parent], rotate(q[parent], rig.offset[i]))
    }
  }
  return { q, p }
}

/** Turns a world pose back into local rotations, for example after inverse kinematics. */
export function toPose(rig: Rig, world: WorldPose): Pose {
  const hips = sub(world.p[0], rotate(world.q[0], rig.offset[0]))
  return { hip: mul(hips, 1 / rig.leg), q: world.q.map((q, i) => (PARENT[i] < 0 ? q : qMul(qInv(world.q[PARENT[i]]), q))) }
}

export function blendPoses(a: Pose, b: Pose, t: number): Pose {
  return { hip: mix3(a.hip, b.hip, t), q: a.q.map((q, i) => slerp(q, b.q[i], t)) }
}

/** The same pose seen in a mirror: left and right change places. */
export function mirrorPose(pose: Pose): Pose {
  // Core frames flip like the world (x, -y, -z). Limb frames are built by mirrored rules, with the same result.
  const flip = (q: Quat): Quat => [q[0], -q[1], -q[2], q[3]]
  return {
    hip: [-pose.hip[0], pose.hip[1], pose.hip[2]],
    q: BONES.map((name) => {
      const other = name.endsWith('_l') ? `${name.slice(0, -2)}_r` : name.endsWith('_r') ? `${name.slice(0, -2)}_l` : name
      return flip(pose.q[BONE[other]])
    }),
  }
}

/**
 * Two-bone inverse kinematics in place, for the bones upper, upper + 1 and upper + 2 (arm or leg). The
 * joint keeps bending the way it already bends. The end bone keeps its world rotation; bones below it
 * must be moved by the caller (see followChildren).
 */
export function reach(world: WorldPose, upper: number, target: Vec3, weight = 1, stretch = 0.9995): void {
  if (weight <= 0) return
  const mid = upper + 1
  const end = upper + 2
  const from = world.p[upper]
  const joint = world.p[mid]
  const tip = world.p[end]
  const a = len(sub(joint, from))
  const b = len(sub(tip, joint))
  const goal = weight >= 1 ? target : mix3(tip, target, weight)
  const toGoal = sub(goal, from)
  if (len(toGoal) < 1e-6) return
  const direction = unit(toGoal)
  const distance = Math.min((a + b) * stretch, Math.max(Math.abs(a - b) * 1.001 + 1e-4, len(toGoal)))

  const hinge = rotate(world.q[upper], [1, 0, 0])
  const bend = sub(sub(joint, from), mul(direction, dot(sub(joint, from), direction)))
  const bent = len(bend)
  let pole = cross(direction, hinge)
  pole = len(pole) > 1e-4 ? unit(pole) : bend
  if (bent > 1e-5) {
    const trust = ease((bent / a - 0.02) / 0.15)
    const current = mul(bend, 1 / bent)
    if (dot(current, pole) > -0.2 || trust === 1) pole = unit(mix3(pole, current, trust))
  }
  pole = across(pole, direction)

  const cos = Math.min(1, Math.max(-1, (a * a + distance * distance - b * b) / (2 * a * distance)))
  const newJoint = add(from, add(mul(direction, a * cos), mul(pole, a * Math.sqrt(1 - cos * cos))))
  const newTip = add(from, mul(direction, distance))
  world.q[upper] = qUnit(qMul(qBetween(unit(sub(joint, from)), unit(sub(newJoint, from))), world.q[upper]))
  world.q[mid] = qUnit(qMul(qBetween(unit(sub(tip, joint)), unit(sub(newTip, newJoint))), world.q[mid]))
  world.p[mid] = newJoint
  world.p[end] = newTip
}

const DESCENDANTS = BONES.map((_, root) => {
  const list: number[] = []
  for (let i = root + 1; i < BONE_COUNT; i++) if (PARENT[i] === root || list.includes(PARENT[i])) list.push(i)
  return list
})

/** Moves everything below a bone along with it, using the local rotations of the given pose. */
export function followChildren(rig: Rig, world: WorldPose, bone: number, pose: Pose): void {
  for (const i of DESCENDANTS[bone]) {
    const parent = PARENT[i]
    world.q[i] = qMul(world.q[parent], pose.q[i])
    world.p[i] = add(world.p[parent], rotate(world.q[parent], rig.offset[i]))
  }
}

/** Local rotations of the four helper bones, relative to the limb bone they belong to. */
export function twistRotations(rig: Rig, world: WorldPose, share = 0.5): Quat[] {
  return TWISTS.map(([, limb], k) => {
    const forearm = k < 2
    const i = forearm ? BONE[limb] + 1 : BONE[limb]
    const local = qMul(qInv(world.q[PARENT[i]]), world.q[i])
    let { twist } = swingTwist(qMul(qInv(rig.restLocal[i]), local), [0, 1, 0])
    if (twist[3] < 0) twist = [-twist[0], -twist[1], -twist[2], -twist[3]]
    return slerp(qIdentity(), forearm ? twist : qInv(twist), share)
  })
}

/**
 * Skinning matrices for the 52 posed bones and the helper bones: pose times inverse rest, 16 floats
 * each in three.js order.
 */
export function skinMatrices(rig: Rig, world: WorldPose, out = new Float32Array(SKIN_BONE_COUNT * 16)): Float32Array {
  const write = (at: number, bone: number, q: Quat) => {
    const turn = qMul(q, qInv(rig.rest[bone]))
    writeMatrix(turn, sub(world.p[bone], rotate(turn, rig.joints[BONES[bone]])), out, at * 16)
  }
  for (let i = 0; i < BONE_COUNT; i++) write(i, i, world.q[i])
  twistRotations(rig, world).forEach((twist, k) => {
    const limb = BONE[TWISTS[k][1]]
    write(BONE_COUNT + k, limb, qMul(world.q[limb], twist))
  })
  return out
}

/** Rotates one bone about an axis given in its own frame, on top of the pose. */
export function bend(pose: Pose, bone: string, axis: Vec3, angle: number): void {
  const i = BONE[bone]
  pose.q[i] = qUnit(qMul(pose.q[i], qAxis(axis, angle)))
}

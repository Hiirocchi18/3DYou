/**
 * Posing by hand: which joints can be dragged, where the rest of the body goes when one is, and how far each
 * joint turns. Everything here is a pure function from pose to pose.
 */
import { BONE, BONES, mirrorPose, SIDES, solvePose, toPose, followChildren, type Pose, type Rig, type Side, type WorldPose } from '@/body/skeleton'
import { across, add, cross, dist, dot, ease, len, mul, qAxis, qBasis, qBetween, qInv, qMul, qToVector, qFromVector, qUnit, rotate, slerp, sub, swingTwist, unit, type Quat, type Vec3 } from '@/core/vec'

export type HandleKind = 'reach' | 'swivel' | 'turn' | 'move'
export interface Handle {
  id: string
  label: string
  /** The bone whose joint the handle sits on. */
  bone: string
  /** reach: hands and feet by inverse kinematics. swivel: elbows and knees. turn: aims a joint. move: the whole body over its feet. */
  kind: HandleKind
}

const sided = (side: Side): Handle[] => {
  const name = side === 'l' ? 'Left' : 'Right'
  return [
    { id: `hand_${side}`, label: `${name} hand`, bone: `hand_${side}`, kind: 'reach' },
    { id: `lowerarm_${side}`, label: `${name} elbow`, bone: `lowerarm_${side}`, kind: 'swivel' },
    { id: `upperarm_${side}`, label: `${name} shoulder`, bone: `upperarm_${side}`, kind: 'turn' },
    { id: `foot_${side}`, label: `${name} foot`, bone: `foot_${side}`, kind: 'reach' },
    { id: `calf_${side}`, label: `${name} knee`, bone: `calf_${side}`, kind: 'swivel' },
  ]
}
export const HANDLES: readonly Handle[] = [
  { id: 'head', label: 'Head', bone: 'head', kind: 'turn' },
  { id: 'spine_03', label: 'Chest', bone: 'spine_03', kind: 'turn' },
  { id: 'pelvis', label: 'Hips', bone: 'pelvis', kind: 'move' },
  ...sided('l'),
  ...sided('r'),
]

// --- limits ---

/** Allowed turn about the hinge (x), about the length of the bone (y) and sideways (z), in radians, for the left side. */
interface Limit {
  x: [number, number]
  y: [number, number]
  z: [number, number]
  /** True when the limits count from a straight joint, false when they count from the body's rest pose. */
  straight: boolean
}
const limit = (x: [number, number], y: number | [number, number], z: number | [number, number], straight = false): Limit => ({ x, y: typeof y === 'number' ? [-y, y] : y, z: typeof z === 'number' ? [-z, z] : z, straight })

const LIMITS: [RegExp, Limit][] = [
  [/^spine_0[12]/, limit([-0.5, 0.75], 0.5, 0.45)],
  [/^spine_03/, limit([-0.5, 0.75], 0.55, 0.45)],
  [/^neck/, limit([-0.6, 0.7], 0.75, 0.5)],
  [/^head/, limit([-0.6, 0.6], 0.85, 0.5)],
  [/^clavicle/, limit([-0.35, 0.35], 0.5, 0.65)],
  [/^upperarm/, limit([-2.7, 2.7], 1.9, 2.7)],
  [/^lowerarm/, limit([-0.12, 2.65], 0.5, 0.85, true)],
  // from palm up, 0, to palm down: the forearm turns half a circle, in one direction only
  [/^hand/, limit([-1.35, 1.45], [-0.4, 3.2], 0.8, true)],
  [/^thumb_01/, limit([-0.9, 0.9], 1.6, 0.9)],
  [/^thumb_0[23]/, limit([-0.6, 1.5], 0.75, 1.4)],
  [/^(index|middle|ring|pinky)_01/, limit([-0.75, 1.75], 0.45, 0.5)],
  [/^(index|middle|ring|pinky)_0[23]/, limit([-0.45, 2.0], 0.3, 0.3)],
  [/^thigh/, limit([-2.45, 0.9], 1.9, 1.35)],
  [/^calf/, limit([-0.12, 2.7], 0.75, 0.3, true)],
  [/^foot/, limit([-1.1, 1.05], 0.6, 0.6)],
  [/^ball/, limit([-1.2, 0.8], 0.2, 0.2)],
]
const LIMIT_OF = BONES.map((name) => LIMITS.find(([test]) => test.test(name))?.[1] ?? null)

const clamp = (x: number, [low, high]: [number, number]) => Math.min(high, Math.max(low, x))

/** The right side is the mirror image of the left: turns about y and z change their sign. */
const sideOf = (bone: number) => (BONES[bone].endsWith('_r') ? -1 : 1)

/** Splits a local rotation into turn about the bone (y) and swing (x, z), both as on the left side. */
function anglesOf(rig: Rig, bone: number, q: Quat): Vec3 {
  const from = LIMIT_OF[bone]?.straight ? q : qMul(qInv(rig.restLocal[bone]), q)
  const { swing, twist } = swingTwist(from, [0, 1, 0])
  const v = qToVector(swing)
  const m = sideOf(bone)
  let y = qToVector(twist)[1] * m
  if (y < -2) y += 2 * Math.PI
  return [v[0], y, v[2] * m]
}

/** The turn of a joint as [hinge, about its length, sideways] in radians, the same on both sides for mirrored poses. */
export const jointAngles = (rig: Rig, pose: Pose, bone: string): Vec3 => anglesOf(rig, BONE[bone], pose.q[BONE[bone]])

/** How far a joint is beyond what people can do, in radians. 0 within the limits. */
export function overLimit(rig: Rig, pose: Pose, bone: string): number {
  const i = BONE[bone]
  const range = LIMIT_OF[i]
  if (!range) return 0
  const a = anglesOf(rig, i, pose.q[i])
  return Math.max(Math.abs(a[0] - clamp(a[0], range.x)), Math.abs(a[1] - clamp(a[1], range.y)), Math.abs(a[2] - clamp(a[2], range.z)))
}

/** The same pose with every joint, or the given ones, brought back within reach of a person. */
export function limitPose(rig: Rig, pose: Pose, bones: readonly string[] = BONES): Pose {
  const q = pose.q.map((r) => [...r] as Quat)
  for (const name of bones) {
    const i = BONE[name]
    const range = LIMIT_OF[i]
    if (!range) continue
    const a = anglesOf(rig, i, q[i])
    const b: Vec3 = [clamp(a[0], range.x), clamp(a[1], range.y), clamp(a[2], range.z)]
    if (dist(a, b) < 1e-6) continue
    const m = sideOf(i)
    const inside = qMul(qFromVector([b[0], 0, b[2] * m]), qFromVector([0, b[1] * m, 0]))
    q[i] = qUnit(range.straight ? inside : qMul(rig.restLocal[i], inside))
  }
  return { hip: [...pose.hip], q }
}

// --- inverse kinematics ---

/**
 * Places a two-bone limb exactly: upper bone at its joint, end at the target (or as near as the limb is
 * long), middle joint towards `pole`. Both frames get the bending plane as their hinge, which keeps the skin
 * free of twist. The end bone keeps its rotation relative to the limb.
 */
export function placeLimb(rig: Rig, world: WorldPose, pose: Pose, upper: number, target: Vec3, pole: Vec3): void {
  const from = world.p[upper]
  const a = len(rig.offset[upper + 1])
  const b = len(rig.offset[upper + 2])
  const to = sub(target, from)
  const direction = len(to) > 1e-6 ? unit(to) : unit(sub(world.p[upper + 2], from))
  const d = Math.min((a + b) * 0.9985, Math.max(Math.abs(a - b) * 1.05 + 1e-3, len(to)))
  let side = sub(pole, mul(direction, dot(pole, direction)))
  if (len(side) < 1e-4) side = across(rotate(world.q[upper], [0, 0, -1]), direction)
  side = unit(side)
  const cos = Math.min(1, Math.max(-1, (a * a + d * d - b * b) / (2 * a * d)))
  const middle = add(from, add(mul(direction, a * cos), mul(side, a * Math.sqrt(1 - cos * cos))))
  const end = add(from, mul(direction, d))
  const y1 = unit(sub(middle, from))
  const y2 = unit(sub(end, middle))
  // the middle joint lies on the outside of the bend, so this is the axis that bends the limb further
  const hinge = unit(cross(side, direction))
  const frame = (y: Vec3): Quat => {
    const x = across(hinge, y)
    return qBasis(x, y, cross(x, y))
  }
  // offsets of the next joint are along Y up to rounding, the small rest is taken out here
  const aim = (q: Quat, offset: Vec3, y: Vec3) => qUnit(qMul(qBetween(unit(rotate(q, offset)), y), q))
  world.q[upper] = aim(frame(y1), rig.offset[upper + 1], y1)
  world.q[upper + 1] = aim(frame(y2), rig.offset[upper + 2], y2)
  world.p[upper + 1] = middle
  world.p[upper + 2] = end
  world.q[upper + 2] = qMul(world.q[upper + 1], pose.q[upper + 2])
  followChildren(rig, world, upper + 2, pose)
}

/**
 * Moves the end of a limb. The limb is placed by rule where it is, with its bend towards `from`, and where it goes,
 * with its bend towards `pole`. What sets its present twist apart from the rule is kept for small moves and
 * fades over the first 20 centimetres, so a handle that is touched but not moved changes nothing.
 */
function dragLimb(rig: Rig, world: WorldPose, pose: Pose, upper: number, target: Vec3, from: Vec3, pole: Vec3): void {
  const was = [world.q[upper], world.q[upper + 1]]
  const start = [world.p[upper + 1], world.p[upper + 2]]
  placeLimb(rig, world, pose, upper, start[1], from)
  const rule = [world.q[upper], world.q[upper + 1]]
  placeLimb(rig, world, pose, upper, target, pole)
  const moved = Math.min(1, Math.max(dist(start[0], world.p[upper + 1]), dist(start[1], world.p[upper + 2])) / 0.2)
  for (const k of [0, 1]) {
    const q = qMul(world.q[upper + k], slerp(qMul(qInv(rule[k]), was[k]), [0, 0, 0, 1], moved))
    // an almost straight limb is placed with a trace of bend, which must not move the hand
    world.q[upper + k] = qUnit(qMul(qBetween(unit(rotate(q, rig.offset[upper + k + 1])), unit(sub(world.p[upper + k + 1], world.p[upper + k]))), q))
  }
  world.q[upper + 2] = qMul(world.q[upper + 1], pose.q[upper + 2])
  followChildren(rig, world, upper + 2, pose)
}

const side3 = (side: Side) => (side === 'l' ? 1 : -1)

/** Where an elbow points for a hand at `target`: down and outwards, further out the higher the hand is. */
export function elbowPole(world: WorldPose, side: Side, target: Vec3): Vec3 {
  const chest = world.q[BONE.spine_03]
  const local = rotate(qInv(chest), sub(target, world.p[BONE[`upperarm_${side}`]]))
  const high = ease((local[1] + 0.25) / 0.6)
  const across = ease((-local[0] * side3(side) + 0.05) / 0.3)
  return rotate(chest, unit([side3(side) * (0.35 + 0.75 * high + 0.4 * across), -1 + 0.75 * high, -0.55 + 0.35 * high + 0.5 * across]))
}

/** Knees point where the foot points, a little outwards. */
export function kneePole(world: WorldPose, side: Side): Vec3 {
  const foot = rotate(world.q[BONE[`foot_${side}`]], [0, 1, 0])
  const front = rotate(world.q[0], [0, 0, 1])
  return unit(add(add(mul(foot, 0.6), front), rotate(world.q[0], [side3(side) * 0.12, 0, 0])))
}

/** The direction in which the middle joint of a limb sticks out now, or null when the limb is straight. */
function bendOf(world: WorldPose, upper: number): Vec3 | null {
  const line = unit(sub(world.p[upper + 2], world.p[upper]))
  const out = sub(world.p[upper + 1], world.p[upper])
  const side = sub(out, mul(line, dot(out, line)))
  return len(side) > 0.015 ? unit(side) : null
}

/** Drags a hand to a point in the avatar's space. The elbow keeps to its side but drifts to a natural place. */
export function reachHand(rig: Rig, pose: Pose, side: Side, target: Vec3): Pose {
  const world = solvePose(rig, pose)
  const arm = BONE[`upperarm_${side}`]
  const natural = elbowPole(world, side, target)
  const now = bendOf(world, arm)
  const moved = ease(dist(target, world.p[arm + 2]) / 0.25)
  dragLimb(rig, world, pose, arm, target, now ?? natural, now ? unit(add(mul(now, 1 - 0.7 * moved), mul(natural, 0.7 * moved))) : natural)
  return limitPose(rig, toPose(rig, world), [`clavicle_${side}`, `hand_${side}`])
}

/** Drags a foot. It keeps its direction on the ground, and stays above the ground. */
export function reachFoot(rig: Rig, pose: Pose, side: Side, target: Vec3): Pose {
  const world = solvePose(rig, pose)
  const leg = BONE[`thigh_${side}`]
  const goal: Vec3 = [target[0], Math.max(rig.joints[`foot_${side}`][1], target[1]), target[2]]
  const sole = world.q[leg + 2]
  const now = bendOf(world, leg)
  const natural = kneePole(world, side)
  const moved = ease(dist(goal, world.p[leg + 2]) / 0.25)
  const from = world.p[leg + 2][1]
  dragLimb(rig, world, pose, leg, goal, now ?? natural, now ? unit(add(now, mul(natural, 0.5 * moved))) : natural)
  // the sole stays level near the ground and hangs with the shin when the foot is lifted high
  const lifted = ease((goal[1] - from) / (0.35 * rig.leg))
  world.q[leg + 2] = slerp(sole, world.q[leg + 2], lifted)
  followChildren(rig, world, leg + 2, pose)
  return limitPose(rig, toPose(rig, world), [`foot_${side}`])
}

/** Turns an elbow or knee about the line from shoulder to hand, or hip to foot, towards a point. */
export function swivel(rig: Rig, pose: Pose, limb: 'arm' | 'leg', side: Side, target: Vec3): Pose {
  const world = solvePose(rig, pose)
  const upper = BONE[`${limb === 'arm' ? 'upperarm' : 'thigh'}_${side}`]
  const end = world.q[upper + 2]
  dragLimb(rig, world, pose, upper, world.p[upper + 2], sub(world.p[upper + 1], world.p[upper]), sub(target, world.p[upper]))
  world.q[upper + 2] = end
  followChildren(rig, world, upper + 2, pose)
  return limitPose(rig, toPose(rig, world), [BONES[upper + 2]])
}

/** Moves the hips over feet that stay where they are. */
export function moveHips(rig: Rig, pose: Pose, target: Vec3): Pose {
  const before = solvePose(rig, pose)
  const by = sub(target, before.p[0])
  const reach = (rig.thigh + rig.calf) * 0.995
  // the lower leg limits how far the hips can go before a foot would leave the ground
  let hip = add(mul(pose.hip, rig.leg), by)
  for (let k = 0; k < 4; k++)
    for (const s of SIDES) {
      const joint = add(hip, rotate(pose.q[0], sub(rig.joints[`thigh_${s}`], mul(add(rig.joints.thigh_l, rig.joints.thigh_r), 0.5))))
      const line = sub(joint, before.p[BONE[`foot_${s}`]])
      if (len(line) > reach) hip = add(hip, mul(line, reach / len(line) - 1))
    }
  const world = solvePose(rig, { hip: mul(hip, 1 / rig.leg), q: pose.q })
  for (const s of SIDES) {
    const leg = BONE[`thigh_${s}`]
    const foot = before.q[leg + 2]
    const pole = bendOf(before, leg) ?? kneePole(before, s)
    dragLimb(rig, world, pose, leg, before.p[leg + 2], pole, pole)
    world.q[leg + 2] = foot
    followChildren(rig, world, leg + 2, pose)
  }
  return toPose(rig, world)
}

/** Shares a turn among a chain of joints, so that a back or neck bends as a curve. */
function bendChain(rig: Rig, pose: Pose, chain: string[], turn: Quat, keep?: Quat): Pose {
  let next: Pose = { hip: [...pose.hip], q: pose.q.map((q) => [...q] as Quat) }
  const part = slerp([0, 0, 0, 1], turn, 1 / chain.length)
  for (const name of chain) {
    const i = BONE[name]
    const world = solvePose(rig, next)
    const parent = qMul(world.q[i], qInv(next.q[i]))
    next.q[i] = qUnit(qMul(qInv(parent), qMul(part, world.q[i])))
  }
  next = limitPose(rig, next, chain)
  if (keep) {
    const world = solvePose(rig, next)
    next.q[BONE.neck_01] = qUnit(qMul(qInv(world.q[BONE.spine_03]), keep))
    next = limitPose(rig, next, ['neck_01'])
  }
  return next
}

/** Drags one handle to a point in the avatar's space. */
export function dragHandle(rig: Rig, pose: Pose, id: string, target: Vec3): Pose {
  const side: Side = id.endsWith('_r') ? 'r' : 'l'
  if (id.startsWith('hand')) return reachHand(rig, pose, side, target)
  if (id.startsWith('foot')) return reachFoot(rig, pose, side, target)
  if (id.startsWith('lowerarm')) return swivel(rig, pose, 'arm', side, target)
  if (id.startsWith('calf')) return swivel(rig, pose, 'leg', side, target)
  if (id === 'pelvis') return moveHips(rig, pose, target)
  const world = solvePose(rig, pose)
  const aim = (from: Vec3, to: Vec3) => qBetween(unit(sub(to, from)), unit(sub(target, from)))
  if (id === 'head') return bendChain(rig, pose, ['neck_01', 'head'], aim(world.p[BONE.neck_01], world.p[BONE.head]))
  if (id === 'spine_03') return bendChain(rig, pose, ['spine_01', 'spine_02', 'spine_03'], aim(world.p[BONE.spine_01], world.p[BONE.spine_03]))
  if (id.startsWith('upperarm')) return bendChain(rig, pose, [`clavicle_${side}`], aim(world.p[BONE[`clavicle_${side}`]], world.p[BONE[id]]))
  return pose
}

/** Turns the head to look at a point, sharing the turn with the neck. */
export function aimHead(rig: Rig, pose: Pose, target: Vec3): Pose {
  const world = solvePose(rig, pose)
  const head = world.p[BONE.head]
  return bendChain(rig, pose, ['neck_01', 'head'], qBetween(rotate(world.q[BONE.head], [0, 0, 1]), unit(sub(target, head))))
}

// --- editing ---

export const mirror = mirrorPose

/** Copies one side of the body onto the other. The trunk stays. */
export function matchSides(pose: Pose, from: Side): Pose {
  const flipped = mirrorPose(pose)
  const to = from === 'l' ? '_r' : '_l'
  return { hip: [...pose.hip], q: pose.q.map((q, i) => [...(BONES[i].endsWith(to) ? flipped.q[i] : q)] as Quat) }
}

/** Puts one joint, and with `below` everything that hangs on it, back to another pose. */
export function resetJoint(pose: Pose, base: Pose, bone: string, below = false): Pose {
  const list = new Set([bone])
  if (below) {
    const side = bone.slice(-2)
    if (/^(clavicle|upperarm|lowerarm|hand)/.test(bone)) for (const n of BONES.slice(BONE[bone], BONE[`clavicle${side}`] + 19)) list.add(n)
    if (/^(thigh|calf|foot)/.test(bone)) for (const n of BONES.slice(BONE[bone], BONE[`thigh${side}`] + 4)) list.add(n)
  }
  return { hip: bone === 'pelvis' ? [...base.hip] : [...pose.hip], q: pose.q.map((q, i) => [...(list.has(BONES[i]) ? base.q[i] : q)] as Quat) }
}

/** The rotation offsets that lead from one pose to another, in the form MotionSpec.adjust stores. */
export function adjustBetween(base: Pose, edited: Pose): Record<string, [number, number, number]> {
  const out: Record<string, [number, number, number]> = {}
  BONES.forEach((name, i) => {
    const v = qToVector(qMul(qInv(base.q[i]), edited.q[i]))
    if (len(v) > 1e-3) out[name] = v
  })
  return out
}

/** Bends a trunk joint by angles: forward, to the avatar's left, and leaning to its left. */
export function bendTrunk(pose: Pose, bone: string, forward: number, left: number, lean: number): void {
  const i = BONE[bone]
  pose.q[i] = qUnit(qMul(pose.q[i], qMul(qAxis([0, 1, 0], left), qMul(qAxis([1, 0, 0], forward), qAxis([0, 0, 1], -lean)))))
}


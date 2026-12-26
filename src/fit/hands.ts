/** Finger and wrist rotations from the 21 landmarks of each hand. */
import { BONE, BONES, FINGERS, PARENT, type Rig, type Side, type WorldPose } from '@/body/skeleton'
import { levenbergMarquardt } from '@/core/linalg'
import type { PhotoCamera } from '@/core/raster'
import { across, add, cross, len, mul, qAngle, qBasis, qFromVector, qInv, qMul, qUnit, rotate, slerp, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import type { PosePoint } from '@/photo/types'
import { project } from './human'

/** Landmark numbers of the joints of each finger, root to tip. */
const CHAIN: Record<(typeof FINGERS)[number], [number, number, number, number]> = {
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
}
/** Bend of the three joints of a hand that hangs loosely, in radians. */
const LOOSE: Record<(typeof FINGERS)[number], [number, number, number]> = {
  thumb: [0.1, 0.2, 0.25],
  index: [0.28, 0.4, 0.22],
  middle: [0.36, 0.48, 0.26],
  ring: [0.42, 0.54, 0.3],
  pinky: [0.46, 0.56, 0.3],
}

/** Per finger: root bend, root spread, root turn (thumb only), middle bend, end bend. */
const PER_FINGER = 5
const KNOBS = 4 + FINGERS.length * PER_FINGER

interface Range {
  prior: number
  sigma: number
  low: number
  high: number
}
const RANGES: Range[] = [
  // wrist rotation relative to the start, and log of the hand's size in the photo relative to the model
  ...[0, 1, 2].map(() => ({ prior: 0, sigma: 0.7, low: -1.6, high: 1.6 })),
  { prior: 0, sigma: 0.08, low: -0.25, high: 0.25 },
  ...FINGERS.flatMap((f) => {
    const [a, b, c] = LOOSE[f]
    return f === 'thumb'
      ? [{ prior: a, sigma: 0.4, low: -0.7, high: 1 }, { prior: 0, sigma: 0.35, low: -0.8, high: 0.8 }, { prior: 0, sigma: 0.2, low: -0.5, high: 0.5 }, { prior: b, sigma: 0.4, low: -0.3, high: 1.1 }, { prior: c, sigma: 0.5, low: -0.4, high: 1.4 }]
      : [{ prior: a, sigma: 0.6, low: -0.5, high: 1.6 }, { prior: 0, sigma: 0.14, low: -0.4, high: 0.4 }, { prior: 0, sigma: 0.03, low: -0.05, high: 0.05 }, { prior: b, sigma: 0.7, low: -0.05, high: 1.9 }, { prior: c, sigma: 0.35, low: -0.1, high: 1.3 }]
  }),
]

/** Bends of a finger that is closed around something, in radians. */
const CLOSED = [0.95, 1.15, 0.55]
/** The long fingers: everybody holds these side by side, and bends them much alike. */
const LONG = [1, 2, 3, 4]
/** Where the numbers of a finger begin. */
const from = (finger: number) => 4 + finger * PER_FINGER
const curlOf = (x: ArrayLike<number>, finger: number) => x[from(finger)] + x[from(finger) + 3] + x[from(finger) + 4]

/** The spread that puts each finger beside its neighbours. At rest the fingers of the rig stand apart like a fan. */
function sideBySide(rig: Rig, side: Side): number[] {
  const lean = FINGERS.map((finger) => {
    const [x, y] = rotate(rig.restLocal[BONE[`${finger}_01_${side}`]], rig.offset[BONE[`${finger}_02_${side}`]])
    return Math.atan2(-x, y)
  })
  return lean.map((angle, f) => (f === 0 ? 0 : 0.9 * (lean[2] - angle)))
}

/** The bends of a hand that hangs loosely, or is nearly flat when `curl` is small. */
export function looseBends(rig: Rig, side: Side, curl = 1): Float64Array {
  const bends = Float64Array.from(RANGES, (r) => r.prior * curl)
  sideBySide(rig, side).forEach((spread, f) => (bends[from(f) + 1] += spread))
  return bends
}

/** A loose hand about which nothing is known. Its thumb lies beside the forefinger, while that of the rig at rest stands far away from it. */
function hanging(rig: Rig, side: Side): Float64Array {
  const bends = looseBends(rig, side)
  bends[from(0)] += 0.25
  bends[from(0) + 1] -= side === 'l' ? 0.25 : -0.25
  return bends
}

/** Whether an earlier step has set the fingers of this hand already: the body fit leaves them exactly at rest. */
export function fingersSet(rig: Rig, world: WorldPose, side: Side): boolean {
  const bone = BONE[`middle_02_${side}`]
  return qAngle(qMul(world.q[PARENT[bone]], rig.restLocal[bone]), world.q[bone]) > 1e-3
}

/** Places the bones of one hand below a given wrist. Returns the places of the 21 marks. */
export function fingersOf(rig: Rig, wrist: Quat, at: Vec3, x: ArrayLike<number>, side: Side, world: WorldPose, scale: number): Vec3[] {
  const points: Vec3[] = new Array(21)
  points[0] = at
  FINGERS.forEach((finger, f) => {
    const o = 4 + f * PER_FINGER
    const turns: Quat[] = [qFromVector([x[o], x[o + 2], x[o + 1]]), qFromVector([x[o + 3], 0, 0]), qFromVector([x[o + 4], 0, 0])]
    let q = wrist
    let p = at
    for (let k = 0; k < 3; k++) {
      const bone = BONE[`${finger}_0${k + 1}_${side}`]
      p = add(p, mul(rotate(q, rig.offset[bone]), scale))
      q = qMul(q, qMul(rig.restLocal[bone], turns[k]))
      world.p[bone] = p
      world.q[bone] = q
      points[CHAIN[finger][k]] = p
    }
    const last = BONE[`${finger}_03_${side}`]
    const tip = rotate(qInv(rig.rest[last]), sub(rig.joints[`${finger}_tip_${side}`], rig.joints[BONES[last]]))
    points[CHAIN[finger][3]] = add(p, mul(rotate(q, tip), scale))
  })
  return points
}

const twistLimit = (parent: Quat, rest: Quat, q: Quat, most: number): Quat => {
  // a wrist cannot turn past its range, whatever the landmarks of a blurry hand say
  const neutral = qMul(parent, rest)
  const angle = qAngle(neutral, q)
  return angle <= most ? q : slerp(neutral, q, most / angle)
}

/** Turns of a wrist that are tried for a hand the network did not find, in radians: around the forearm, bending, and to the side. */
const TWISTS = [0, 0.5, -0.5, 1, -1, 1.5, -1.5]
const BENDS = [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]
const ASIDE = [0, 0.3, -0.3]

/** The turn of a loose hand that contradicts the photo least and lies closest to the one that the arm suggests. */
function looseWrist(rig: Rig, world: WorldPose, camera: PhotoCamera, side: Side, bends: Float64Array, wrong: (x: number, y: number) => number): Quat {
  const wrist = BONE[`hand_${side}`]
  const at = world.p[wrist]
  const start = world.q[wrist]
  const along = unit(sub(at, world.p[PARENT[wrist]]))
  // joints turn around x to bend, and around z to the side
  const hinge = rotate(start, [1, 0, 0])
  const scratch: WorldPose = { q: [...world.q], p: [...world.p] }
  let best = start
  let least = Infinity
  for (const twist of TWISTS)
    for (const bend of BENDS)
      for (const aside of ASIDE) {
        const usual = (twist / 1.1) ** 2 + (bend / 0.75) ** 2 + (aside / 0.3) ** 2
        if (usual >= least) continue
        const q = qMul(qFromVector(mul(along, twist)), qMul(qFromVector(mul(hinge, bend)), qMul(qFromVector(mul(cross(hinge, along), aside)), start)))
        const cost = usual + fingersOf(rig, q, at, bends, side, scratch, 1).reduce((sum, p) => sum + wrong(...project(camera, p)), 0)
        if (cost < least) [best, least] = [q, cost]
      }
  return qUnit(best)
}

export interface HandShape {
  turn: Quat
  bends: Float64Array
  /** How well the fingers follow each of the 21 marks: less where they are closed against what the network says. */
  sure: Float64Array
}

/**
 * The turn of a wrist and the bends of its fingers that explain the 21 marks of a hand. The network draws every finger
 * somewhere, also those it can hardly see, so neighbours have a say: fingers lie side by side and bend alike unless the
 * marks speak clearly against it. `trust` tells how far each mark can be believed, 0..1.
 */
export function readHand(rig: Rig, world: WorldPose, camera: PhotoCamera, marks: Float32Array, side: Side, trust?: ArrayLike<number>): HandShape {
  const wrist = BONE[`hand_${side}`]
  const at = world.p[wrist]
  const start = looseBends(rig, side)
  const metres = -at[2] / camera.focal
  const mark = (i: number): Vec3 => [marks[i * 3] * metres, -marks[i * 3 + 1] * metres, -marks[i * 3 + 2] * metres]
  // the palm's frame follows from the wrist and the knuckles by the skeleton's own rule
  const knuckles = [5, 9, 13, 17].map(mark)
  const along = unit(sub(mul(knuckles.reduce(add), 0.25), mark(0)))
  const hinge = across(side === 'l' ? sub(knuckles[3], knuckles[0]) : sub(knuckles[0], knuckles[3]), along)
  const seen = qBasis(hinge, along, cross(hinge, along))
  const parent = world.q[PARENT[wrist]]
  const turn = twistLimit(parent, rig.restLocal[wrist], seen, 2)
  const size = len(sub(mark(9), mark(0)))
  const scratch: WorldPose = { q: [...world.q], p: [...world.p] }
  const sure = Float64Array.from({ length: 21 }, (_, i) => trust?.[i] ?? 1)
  const followed = new Float64Array(21).fill(1)
  const wanted = start.slice()
  const sigmas = RANGES.map((r) => r.sigma)
  const total = 21 * 3 + KNOBS + (LONG.length - 1) * 3
  const solve = (begin: Float64Array) =>
    levenbergMarquardt(
    (x, out) => {
      const q = qMul(turn, qFromVector([x[0], x[1], x[2]]))
      const points = fingersOf(rig, q, at, x, side, scratch, Math.exp(x[3]))
      let n = 0
      for (let i = 0; i < 21; i++) {
        const [px, py] = project(camera, points[i])
        // measured from the wrist landmark, because the body fit already placed the wrist
        out[n++] = ((px - project(camera, at)[0] - (marks[i * 3] - marks[0])) * metres * sure[i]) / 0.007
        out[n++] = ((py - project(camera, at)[1] - (marks[i * 3 + 1] - marks[1])) * metres * sure[i]) / 0.007
        out[n++] = ((points[i][2] - at[2] - (mark(i)[2] - mark(0)[2])) * sure[i]) / Math.max(0.02, size * 0.25)
      }
      for (let i = 0; i < KNOBS; i++) out[n++] = (x[i] - wanted[i]) / sigmas[i]
      for (const f of LONG.slice(1)) {
        const [a, b] = [from(f - 1), from(f)]
        out[n++] = (curlOf(x, f) - curlOf(x, f - 1) - curlOf(wanted, f) + curlOf(wanted, f - 1)) / 0.35
        out[n++] = (x[b] - x[a] - wanted[b] + wanted[a]) / 0.3
        out[n++] = (x[b + 1] - x[a + 1] - wanted[b + 1] + wanted[a + 1]) / 0.05
      }
    },
    begin,
    total,
    { steps: new Float64Array(KNOBS).fill(2e-3), lower: Float64Array.from(RANGES, (r) => r.low), upper: Float64Array.from(RANGES, (r) => r.high), maxIterations: 30, damping: 1e-2, tolerance: 1e-5 },
  )
  let { x } = solve(start)
  // a finger that sticks out of a closed hand is nearly always one that lies along the thing that the hand holds
  const curls = LONG.map((f) => curlOf(x, f)).sort((a, b) => a - b)
  if (curls[2] > 1.3 && curls[0] < curls[2] - 0.35) {
    for (const f of LONG) {
      const straight = curlOf(x, f) < curls[2] - 0.35
      CLOSED.forEach((bend, k) => {
        const i = from(f) + (k ? k + 2 : 0)
        wanted[i] = bend
        sigmas[i] = 0.25
      })
      for (let i = 1; i < 5; i++) {
        const share = straight ? (i === 1 ? 0.6 : 0.15) : 0.6
        sure[f * 4 + i] *= share
        followed[f * 4 + i] = share
      }
    }
    x = solve(x).x
  }
  return { bends: x, sure: followed, turn: qUnit(twistLimit(parent, rig.restLocal[wrist], qMul(turn, qFromVector([x[0], x[1], x[2]])), 2.1)) }
}

/**
 * Bends the fingers of both hands in place. Hands the network did not find hang loosely where the photo has room for
 * them: `wrong` tells how much a place of the photo speaks against a hand there, for example because it shows the face.
 * But those that lie on the head, `raised`, lie before the face or the hair, the way the marks of the body have them.
 * `world` is the camera-space pose of the body.
 */
export function fitHands(rig: Rig, world: WorldPose, camera: PhotoCamera, hands: { l: Float32Array | null; r: Float32Array | null }, wrong: (x: number, y: number) => number = () => 0, raised = { l: false, r: false }): { l: boolean; r: boolean } {
  const found = { l: false, r: false }
  for (const side of ['l', 'r'] as const) {
    const wrist = BONE[`hand_${side}`]
    const at = world.p[wrist]
    const marks = hands[side]
    if (fingersSet(rig, world, side)) {
      found[side] = !!marks
      continue
    }
    if (!marks) {
      const start = hanging(rig, side)
      if (!raised[side]) world.q[wrist] = looseWrist(rig, world, camera, side, start, wrong)
      fingersOf(rig, world.q[wrist], at, start, side, world, 1)
      continue
    }
    const { bends, turn } = readHand(rig, world, camera, marks, side)
    world.q[wrist] = turn
    fingersOf(rig, turn, at, bends, side, world, 1)
    found[side] = true
  }
  return found
}

/**
 * Two detections of the same hand (the other one is hidden, for example with crossed arms) leave only the
 * one that fits its own wrist.
 */
export function distinctHands(hands: { l: Float32Array | null; r: Float32Array | null }, pose: PosePoint[], pixelsPerMetre: number): { l: Float32Array | null; r: Float32Array | null } {
  const { l, r } = hands
  if (!l || !r) return hands
  let apart = 0
  for (let i = 0; i < 21; i++) apart += Math.hypot(l[i * 3] - r[i * 3], l[i * 3 + 1] - r[i * 3 + 1]) / 21
  if (apart > 0.04 * pixelsPerMetre) return hands
  // the forearm that belongs to the hand arrives from the side of its own elbow
  const miss = (hand: Float32Array, wrist: PosePoint, elbow: PosePoint) => {
    const reach = [wrist.x - elbow.x, wrist.y - elbow.y]
    const palm = [hand[27] - hand[0], hand[28] - hand[1]]
    const turn = (reach[0] * palm[0] + reach[1] * palm[1]) / (Math.hypot(...reach) * Math.hypot(...palm) || 1)
    return Math.hypot(hand[0] - wrist.x, hand[1] - wrist.y) / (0.05 * pixelsPerMetre) - turn - wrist.visibility
  }
  return miss(l, pose[15], pose[13]) < miss(r, pose[16], pose[14]) ? { l, r: null } : { l: null, r }
}

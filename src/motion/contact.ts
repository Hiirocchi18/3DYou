/**
 * Brings thumb and fingertips together where they touch on the reference hand. Handcraft carries over the
 * direction of every finger bone; on a hand with shorter fingers the tips then stop short of each other, and an
 * "OK" sign stays open. This step closes those gaps after the retargeting, shared by all joints of both fingers.
 */
import { across, add, cross, dot, len, mix3, mul, qBasis, qInv, qMul, qUnit, rotate, sub, unit, type Quat, type Vec3 } from '@/core/vec'

/** Joint offsets of one hand: 15 finger joints from their parents, index first and thumb last, then 5 tips. */
export interface HandShape {
  offsets: Vec3[]
  tips: Vec3[]
  /** Knuckle to knuckle, index to little finger. Every distance is measured in this. */
  width: number
  /** Radius at the fingertips. */
  radius: number[]
}

const THUMB = 4
/** Where the pad of the last bone touches, as a share of its length. */
const PAD = 0.85

interface Chain {
  p: Vec3[]
  q: Quat[]
  pad: Vec3
}

/** Positions in the frame of the hand. `q` holds a frame of 16 local rotations, the wrist first. */
function chain(shape: HandShape, q: Quat[], finger: number): Chain {
  const out: Chain = { p: [], q: [], pad: [0, 0, 0] }
  let at: Vec3 = [0, 0, 0]
  let turn: Quat = [0, 0, 0, 1]
  for (let k = 0; k < 3; k++) {
    at = add(at, rotate(turn, shape.offsets[finger * 3 + k]))
    turn = qMul(turn, q[1 + finger * 3 + k])
    out.p.push(at)
    out.q.push(turn)
  }
  out.pad = add(at, mul(rotate(turn, shape.tips[finger]), PAD))
  return out
}

/** Axes of the palm in the frame of the hand, found from the knuckles so that they mean the same on every hand. */
function palm({ offsets }: HandShape): Quat {
  const forward = unit(add(offsets[3], offsets[6]))
  const side = across(sub(offsets[0], offsets[9]), forward)
  return qBasis(side, forward, cross(side, forward))
}

/** The way from the thumb to each other finger, along the axes of the palm and in palm widths. */
export function thumbGaps(shape: HandShape, q: Quat[]): Vec3[] {
  const back = qInv(palm(shape))
  const thumb = chain(shape, q, THUMB).pad
  return [0, 1, 2, 3].map((f) => mul(rotate(back, sub(chain(shape, q, f).pad, thumb)), 1 / shape.width))
}

/** Flexing is easy, moving sideways is not. The base of the thumb turns freely. */
const EASE: Record<'thumb' | 'finger', [x: number, y: number, z: number][]> = {
  thumb: [[1, 0.3, 1], [0.7, 0, 0.05], [0.7, 0, 0]],
  finger: [[0.8, 0, 0.12], [1, 0, 0], [0.5, 0, 0]],
}

/** Turns the joints of one finger so that its pad moves by about `by` along `n`. */
function shift(shape: HandShape, q: Quat[], finger: number, n: Vec3, by: number): void {
  const c = chain(shape, q, finger)
  const ease = EASE[finger === THUMB ? 'thumb' : 'finger']
  const slopes: Vec3[] = []
  let sum = 1e-5 * shape.width ** 2
  for (let k = 0; k < 3; k++) {
    const arm = sub(c.pad, c.p[k])
    const slope = [0, 1, 2].map((a) => dot(cross(rotate(c.q[k], [+(a === 0), +(a === 1), +(a === 2)]), arm), n)) as Vec3
    slopes.push(slope)
    for (let a = 0; a < 3; a++) sum += ease[k][a] * slope[a] ** 2
  }
  for (let k = 0; k < 3; k++) {
    const v = [0, 1, 2].map((a) => Math.max(-0.12, Math.min(0.12, (ease[k][a] * slopes[k][a] * by) / sum)) / 2) as Vec3
    const i = 1 + finger * 3 + k
    q[i] = qUnit(qMul(q[i], [v[0], v[1], v[2], 1]))
  }
}

/** Closes the gaps of one frame. `wanted` are the gaps of the reference hand in the same moment. */
export function closeGaps(shape: HandShape, q: Quat[], wanted: Vec3[]): void {
  const pull = wanted.map((gap) => Math.max(0, Math.min(1, (0.62 - len(gap)) / 0.3)) ** 2)
  if (!pull.some((w) => w > 0)) return
  const axes = palm(shape)
  const back = qInv(axes)
  const now = thumbGaps(shape, q)
  // skin touches skin: closer than both radii would push one finger into the other
  const touch = wanted.map((_, f) => ((shape.radius[THUMB] + shape.radius[f]) * 0.94) / shape.width)
  for (let turn = 0; turn < 16; turn++)
    for (let f = 0; f < 4; f++) {
      if (!pull[f]) continue
      const finger = chain(shape, q, f)
      // where the tips meet, the way between them says little: there the thumb belongs on the pad of the finger
      const pad = rotate(back, rotate(finger.q[2], [0, 0, -0.18]))
      const way = add(wanted[f], mul(pad, Math.max(0, 1 - len(wanted[f]) / 0.22)))
      const goal = mix3(now[f], mul(unit(way), Math.max(len(wanted[f]), touch[f])), pull[f])
      const error = sub(mul(rotate(axes, goal), shape.width), sub(finger.pad, chain(shape, q, THUMB).pad))
      const size = len(error)
      if (size < 2e-3 * shape.width) continue
      const n = mul(error, 1 / size)
      shift(shape, q, THUMB, n, size * -0.55)
      shift(shape, q, f, n, size * 0.45)
    }
}

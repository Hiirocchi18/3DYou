/**
 * The floor below a person. A photo hardly tells how far the camera was tilted: the lean of the body gives a guess that is some
 * degrees off, and then one of the shoes hangs in the air. Whoever stands or walks touches the floor with both feet. So the lowest
 * points of both come to one height, by tilting the floor a little and by moving the feet along the line of sight, neither of
 * which a photo can show.
 */
import type { Side } from '@/body/skeleton'
import { clamp, smoothstep } from '@/core/linalg'
import { add, cross, dot, mul, sub, unit, type Vec3 } from '@/core/vec'

/**
 * Upward direction in camera space. `lean` points from the feet to the centre of mass. Someone who stands has it straight above
 * the feet. Phones are held level more often than tilted sideways, so only half of a sideways lean is taken for a tilted camera,
 * while most of a lean towards or away from it is. `sure` is 1 when the legs were seen, less when not.
 */
export function groundOf(lean: Vec3, sure = 1): Vec3 {
  const l = unit(lean)
  // someone lying down is stood up
  return l[1] < 0.7 ? l : unit([clamp(l[0] / l[1], -0.25, 0.25) * 0.5 * sure, 1, clamp(l[2] / l[1], -0.6, 0.6) * (0.35 + 0.5 * sure)])
}

export interface Floor {
  /** Upward direction in camera space. */
  up: Vec3
  /** How each foot has to move, in metres. */
  move: Record<Side, Vec3>
  /** How much higher the left foot stays: nothing, unless one of them is in the air. */
  apart: number
}

/** How far the guess of the tilt is usually off, forwards and sideways, in radians: phones are held level sideways. */
const TILT = 0.07
const ROLL = 0.035
/** How far a foot may be from its true distance, in metres. */
const DEPTH = 0.05
/** So many times that is still taken for a mistake. A foot that is higher up is really in the air. */
const RAISED = [2.4, 3.6]

/** The lowest of some points (x, y, z, x, …). */
export function lowest(points: ArrayLike<number>, up: Vec3): Vec3 {
  let least = Infinity
  let at = 0
  for (let i = 0; i < points.length; i += 3) {
    const height = points[i] * up[0] + points[i + 1] * up[1] + points[i + 2] * up[2]
    if (height < least) [least, at] = [height, i]
  }
  return [points[at], points[at + 1], points[at + 2]]
}

/** Levels the floor below two feet. `up` is a first guess, `soles` are points of what each foot stands on, in camera space. */
export function levelFloor(up: Vec3, soles: Record<Side, ArrayLike<number>>): Floor {
  const move: Floor['move'] = { l: [0, 0, 0], r: [0, 0, 0] }
  const [first, right] = [unit(up), unit([up[1], -up[0], 0])]
  const ahead = cross(right, first)
  let [pitch, roll, now, stays] = [0, 0, first, 0]
  // the lowest point is another one when the floor tilts
  for (let round = 0; round < 4; round++) {
    const [l, r] = [add(lowest(soles.l, now), move.l), add(lowest(soles.r, now), move.r)]
    const apart = sub(l, r)
    const high = dot(now, apart)
    const [far, wide] = [dot(ahead, apart), dot(right, apart)]
    const [sl, sr] = [unit(l), unit(r)]
    const [cl, cr] = [dot(now, sl), dot(now, sr)]
    const spread = (TILT * far) ** 2 + (ROLL * wide) ** 2 + DEPTH ** 2 * (cl * cl + cr * cr)
    if (spread < 1e-9) break
    // what the difference was before anything moved, and the part of it that stays
    const whole = high - pitch * far - roll * wide - dot(now, sub(move.l, move.r))
    stays = whole * smoothstep(RAISED[0], RAISED[1], Math.abs(whole) / Math.sqrt(spread))
    const k = (stays - high) / spread
    pitch += TILT ** 2 * far * k
    roll += ROLL ** 2 * wide * k
    move.l = add(move.l, mul(sl, DEPTH ** 2 * cl * k))
    move.r = add(move.r, mul(sr, -(DEPTH ** 2) * cr * k))
    now = unit(add(first, add(mul(ahead, pitch), mul(right, roll))))
  }
  return { up: now, move, apart: stays }
}

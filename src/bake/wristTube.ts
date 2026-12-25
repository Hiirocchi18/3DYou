/** The skin of a forearm down to the wrist, laid out flat: a tube around the bone, whose every cell knows the place of the skin it stands for. */
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { BONES, TWISTS, type Joints, type Side } from '@/body/skeleton'
import { rasterTriangles } from '@/core/raster'
import { across, add, cross, dot, mul, sub, unit, type Vec3 } from '@/core/vec'

/** Cells around the arm, and their height along it in metres. */
export const AROUND = 384
export const CELL = 0.0005
/** The tube begins on the forearm this far from the wrist and ends on the hand, in metres. */
const ABOVE = 0.13
const BELOW = 0.066
export const ROWS = Math.round((ABOVE + BELOW) / CELL)
/** Farthest skin from the bone that still belongs to the arm. */
const WIDEST = 0.075

export interface Tube {
  /** From elbow to wrist, at rest. Row 0 is the one nearest to the elbow. */
  axis: Vec3
  /** On the axis, at row 0. */
  from: Vec3
  /** Three skin vertices and their weights per cell. */
  ids: Uint16Array
  shares: Float32Array
  /** Distance of the skin from the axis at rest, 0 where the tube has a hole. */
  radius: Float32Array
}

/** The row that lies at the wrist. */
export const WRIST_ROW = Math.round(ABOVE / CELL)

const FOREARM = (side: Side) => {
  const names = [...BONES, ...TWISTS.map(([name]) => name)]
  // the ball of the thumb is a part of the ring that a loose bracelet lies on
  return new Set([`lowerarm_${side}`, `lowerarm_twist_01_${side}`, `hand_${side}`, `thumb_01_${side}`].map((name) => names.indexOf(name)))
}

/** Direction from the axis to column `x` at rest. */
export function outwards(axis: Vec3, x: number): Vec3 {
  // any fixed direction across the arm will do, as arms never point at the camera at rest
  const front = across([0, 0, 1], axis)
  const side = cross(axis, front)
  const angle = (x / AROUND) * 2 * Math.PI
  return add(mul(front, Math.cos(angle)), mul(side, Math.sin(angle)))
}

export function tubeOf(model: Pick<BodyModel, 'skinBones' | 'skinWeights'>, rest: ArrayLike<number>, triangles: ArrayLike<number>, joints: Joints, side: Side): Tube {
  const [elbow, wrist] = [joints[`lowerarm_${side}`], joints[`hand_${side}`]]
  const axis = unit(sub(wrist, elbow))
  const from = sub(wrist, mul(axis, ABOVE))
  const [front, aside] = [outwards(axis, 0), outwards(axis, AROUND / 4)]
  const bones = FOREARM(side)
  const { skinBones, skinWeights } = model
  const onArm = (v: number) => {
    let share = 0
    for (let k = 0; k < 4; k++) if (bones.has(skinBones[v * 4 + k])) share += skinWeights[v * 4 + k]
    return share > 0.5
  }
  /** Column, row and distance from the axis of every vertex on the arm. */
  const at = new Float32Array(SKIN_VERTS * 3).fill(NaN)
  for (let v = 0; v < SKIN_VERTS; v++) {
    if (!onArm(v)) continue
    const p = sub([rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]], from)
    const [a, b] = [dot(p, front), dot(p, aside)]
    const far = Math.hypot(a, b)
    if (far > WIDEST) continue
    at.set([(Math.atan2(b, a) / (2 * Math.PI)) * AROUND, dot(p, axis) / CELL, far], v * 3)
  }
  const ids = new Uint16Array(AROUND * ROWS * 3)
  const shares = new Float32Array(AROUND * ROWS * 3)
  const radius = new Float32Array(AROUND * ROWS)
  const flat = new Float32Array(9)
  for (let t = 0; t < triangles.length; t += 3) {
    const v = [triangles[t], triangles[t + 1], triangles[t + 2]]
    if (v.some((i) => i >= SKIN_VERTS || Number.isNaN(at[i * 3]))) continue
    const x = v.map((i) => at[i * 3])
    for (let k = 1; k < 3; k++) x[k] -= Math.round((x[k] - x[0]) / AROUND) * AROUND
    // what crosses the seam is drawn on both of its sides
    for (const shift of [0, AROUND]) {
      for (let k = 0; k < 3; k++) flat.set([x[k] + shift, at[v[k] * 3 + 1], at[v[k] * 3 + 2]], k * 3)
      rasterTriangles(flat, 3, [0, 1, 2], AROUND, ROWS, (i, _, b0, b1, b2) => {
        const far = b0 * flat[2] + b1 * flat[5] + b2 * flat[8]
        if (far <= radius[i]) return
        radius[i] = far
        ids.set(v, i * 3)
        shares.set([b0, b1, b2], i * 3)
      })
    }
  }
  return { axis, from, ids, shares, radius }
}

/** Where the cells of the tube are on a body, xyz per cell. Cells in a hole are NaN. */
export function placeTube({ ids, shares, radius }: Tube, points: ArrayLike<number>): Float32Array {
  const out = new Float32Array(radius.length * 3)
  for (let i = 0; i < radius.length; i++)
    for (let c = 0; c < 3; c++) out[i * 3 + c] = radius[i] > 0 ? shares[i * 3] * points[ids[i * 3] * 3 + c] + shares[i * 3 + 1] * points[ids[i * 3 + 1] * 3 + c] + shares[i * 3 + 2] * points[ids[i * 3 + 2] * 3 + c] : NaN
  return out
}

/** Direction in which the tube faces at every cell, read from cells a few millimetres apart so that it is as smooth as a wrist. */
export function facesOf(places: Float32Array, reach = 9): Float32Array {
  const out = new Float32Array(places.length)
  const rows = places.length / 3 / AROUND
  const get = (x: number, y: number): Vec3 => {
    const i = (Math.min(rows - 1, Math.max(0, y)) * AROUND + ((x + AROUND) % AROUND)) * 3
    return [places[i], places[i + 1], places[i + 2]]
  }
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < AROUND; x++) {
      const n = unit(cross(sub(get(x + reach, y), get(x - reach, y)), sub(get(x, y + reach), get(x, y - reach))))
      out.set(n, (y * AROUND + x) * 3)
    }
  return out
}

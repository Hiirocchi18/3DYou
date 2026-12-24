/**
 * How hair follows the skeleton. Roots belong to the head; the further a point is along its strand and the lower
 * it hangs, the more it belongs to the neck and the upper back, so that long hair stays on the shoulders when the
 * head turns. The same rule runs here and in the vertex shader.
 */
import type { BodyModel } from '@/body/BodyModel'
import { BONE } from '@/body/skeleton'
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'

export const HAIR_BONES = [BONE.head, BONE.neck_01, BONE.spine_03] as const
/** Metres along the strand over which it stops belonging to the head alone. */
export const LOOSE: readonly [number, number] = [0.05, 0.2]

/** Metres that loose hair below the chin is drawn nearer than it is, so that it lies on cloth that moves in another way. */
export const ON_TOP = 0.025
/** Metres that such hair may therefore sink into the shoulders before it is pushed out of its way. */
const SINK = 0.01

/** Least distance to the skin of a point `along` its strand, for hair that keeps `margin` on the head. */
export function clearance(levels: HairLevels, y: number, along: number, margin: number): number {
  return margin - SINK * smoothstep(LOOSE[0], LOOSE[1], along) * (1 - smoothstep(levels.neck, levels.head, y))
}

/** Heights at rest between which hair changes over: head to neck, neck to upper back. */
export interface HairLevels {
  head: number
  neck: number
  back: number
  /** Depth of the top of the shoulders: hair before it hangs in front. */
  ridge: number
}

export function hairLevels(model: BodyModel, rest: ArrayLike<number>): HairLevels {
  const joints = model.joints(rest)
  const [head, neck] = [joints.head[1], joints.neck_01[1]]
  return { head: head + 0.02, neck: neck + 0.03, back: neck - 0.09, ridge: joints.neck_01[2] - 0.01 }
}

/** Weights of head, neck and upper back for a height at rest and a distance along the strand. */
export function hairWeights(levels: HairLevels, y: number, along: number, out: number[]): number[] {
  const loose = smoothstep(LOOSE[0], LOOSE[1], along)
  const low = 1 - smoothstep(levels.neck, levels.head, y)
  const back = 1 - smoothstep(levels.back, levels.neck, y)
  out[2] = loose * back
  out[1] = loose * low * (1 - back)
  out[0] = 1 - out[1] - out[2]
  return out
}

/**
 * Share of hanging: hair that has left the head points down whichever way the back leans, and only turns with it.
 * The simulation and the photo both use this, so that hair that hangs in the photo hangs at rest as well.
 */
export const HANG = 0.9

/** Direction at rest from the upper back to a camera that saw it in a pose. */
export function sightOf(matrices: ArrayLike<number>, camera: ArrayLike<number>): Vec3 {
  const m = BONE.spine_03 * 16
  // about where the base of the neck comes to be
  const to = [0, 1, 2].map((c) => camera[c] - (matrices[m + 4 + c] * 1.4 + matrices[m + 12 + c]))
  const at = [0, 4, 8].map((k) => matrices[m + k] * to[0] + matrices[m + k + 1] * to[1] + matrices[m + k + 2] * to[2])
  const l = Math.hypot(...at) || 1
  return at.map((v) => v / l) as Vec3
}

/** Turns a direction at rest as the bones of the hair carry it. */
export function carry(matrices: ArrayLike<number>, w: number[], [x, y, z]: Vec3): Vec3 {
  const out: Vec3 = [0, 0, 0]
  HAIR_BONES.forEach((bone, k) => { for (let r = 0; r < 3; r++) out[r] += w[k] * (matrices[bone * 16 + r] * x + matrices[bone * 16 + 4 + r] * y + matrices[bone * 16 + 8 + r] * z) })
  return out
}

const blend = (matrices: ArrayLike<number>, w: number[], m: number[]) => {
  for (let i = 0; i < 12; i++) m[i] = 0
  HAIR_BONES.forEach((bone, k) => {
    if (w[k] > 0) for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[c * 3 + r] += w[k] * matrices[bone * 16 + c * 4 + r]
  })
}

/** Moves strands from rest into a pose, where loose hair hangs as it does in the simulation. */
export function poseStrands(levels: HairLevels, positions: ArrayLike<number>, points: number, matrices: ArrayLike<number>, out = new Float32Array(positions.length)): Float32Array {
  const w = [1, 0, 0]
  const m = new Array<number>(12)
  let along = 0
  const last = [0, 0, 0]
  const added = [0, 0, 0]
  for (let i = 0, n = positions.length / 3; i < n; i++) {
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    along = i % points === 0 ? 0 : along + Math.hypot(x - positions[i * 3 - 3], y - positions[i * 3 - 2], z - positions[i * 3 - 1])
    blend(matrices, hairWeights(levels, y, along, w), m)
    for (let r = 0; r < 3; r++) out[i * 3 + r] = m[r] * x + m[3 + r] * y + m[6 + r] * z + m[9 + r]
    if (i % points === 0) added.fill(0)
    else if (w[0] < 1) {
      const h = HANG * (1 - w[0])
      const l = Math.hypot(m[6], m[8]) || 1
      const [s, c] = [m[6] / l, m[8] / l]
      const [dx, dy, dz] = [x - positions[i * 3 - 3], y - positions[i * 3 - 2], z - positions[i * 3 - 1]]
      const hung = [c * dx + s * dz, dy, c * dz - s * dx]
      for (let k = 0; k < 3; k++) added[k] += h * (hung[k] - (out[i * 3 + k] - last[k]))
    }
    for (let k = 0; k < 3; k++) {
      last[k] = out[i * 3 + k]
      out[i * 3 + k] += added[k]
    }
  }
  return out
}

/**
 * Moves strands from a pose back to rest. The weights depend on the answer, so it is found in a few rounds. The pose
 * has to stand upright in the space of the matrices, because loose hair keeps its direction to the ground.
 */
export function restStrands(levels: HairLevels, positions: ArrayLike<number>, points: number, matrices: ArrayLike<number>, out = new Float32Array(positions.length)): Float32Array {
  const w = [1, 0, 0]
  const m = new Array<number>(12)
  let along = 0
  // the point before without hanging, and what hanging has added so far
  const last = [0, 0, 0]
  const added = [0, 0, 0]
  for (let i = 0, n = positions.length / 3; i < n; i++) {
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    const first = i % points === 0
    along = first ? 0 : along + Math.hypot(x - positions[i * 3 - 3], y - positions[i * 3 - 2], z - positions[i * 3 - 1])
    let guess = first ? Infinity : out[i * 3 - 2] - added[1]
    for (let round = 0; round < 6; round++) {
      blend(matrices, hairWeights(levels, guess, along, w), m)
      const [a, b, c, d, e, f, g, h, k] = m
      const [dx, dy, dz] = [x - m[9], y - m[10], z - m[11]]
      // inverse of the column-major 3 x 3 part
      const [A, B, C] = [e * k - f * h, f * g - d * k, d * h - e * g]
      const det = a * A + b * B + c * C
      out[i * 3] = (A * dx + B * dy + C * dz) / det
      out[i * 3 + 1] = ((c * h - b * k) * dx + (a * k - c * g) * dy + (b * g - a * h) * dz) / det
      out[i * 3 + 2] = ((b * f - c * e) * dx + (c * d - a * f) * dy + (a * e - b * d) * dz) / det
      if (Math.abs(out[i * 3 + 1] - guess) < 1e-5) break
      guess = guess === Infinity ? out[i * 3 + 1] : (guess + out[i * 3 + 1]) / 2
    }
    if (first) added.fill(0)
    else if (w[0] < 1) {
      const h = HANG * (1 - w[0])
      const l = Math.hypot(m[6], m[8]) || 1
      const [s, c] = [m[6] / l, m[8] / l]
      const [dx, dy, dz] = [x - positions[i * 3 - 3], y - positions[i * 3 - 2], z - positions[i * 3 - 1]]
      const hung = [c * dx - s * dz, dy, s * dx + c * dz]
      for (let k = 0; k < 3; k++) added[k] += h * (hung[k] - (out[i * 3 + k] - last[k]))
    }
    for (let k = 0; k < 3; k++) {
      last[k] = out[i * 3 + k]
      out[i * 3 + k] += added[k]
    }
  }
  return out
}

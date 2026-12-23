/**
 * How hair follows the skeleton. Roots belong to the head; the further a point is along its strand and the lower
 * it hangs, the more it belongs to the neck and the upper back, so that long hair stays on the shoulders when the
 * head turns. The same rule runs here and in the vertex shader.
 */
import type { BodyModel } from '@/body/BodyModel'
import { BONE } from '@/body/skeleton'
import { smoothstep } from '@/core/linalg'

export const HAIR_BONES = [BONE.head, BONE.neck_01, BONE.spine_03] as const
/** Metres along the strand over which it stops belonging to the head alone. */
export const LOOSE: readonly [number, number] = [0.05, 0.2]

/** Heights at rest between which hair changes over: head to neck, neck to upper back. */
export interface HairLevels {
  head: number
  neck: number
  back: number
}

export function hairLevels(model: BodyModel, rest: ArrayLike<number>): HairLevels {
  const joints = model.joints(rest)
  const [head, neck] = [joints.head[1], joints.neck_01[1]]
  return { head: head + 0.02, neck: neck + 0.03, back: neck - 0.09 }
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

const blend = (matrices: ArrayLike<number>, w: number[], m: number[]) => {
  for (let i = 0; i < 12; i++) m[i] = 0
  HAIR_BONES.forEach((bone, k) => {
    if (w[k] > 0) for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[c * 3 + r] += w[k] * matrices[bone * 16 + c * 4 + r]
  })
}

/** Moves strands from rest into a pose. */
export function poseStrands(levels: HairLevels, positions: ArrayLike<number>, points: number, matrices: ArrayLike<number>, out = new Float32Array(positions.length)): Float32Array {
  const w = [1, 0, 0]
  const m = new Array<number>(12)
  let along = 0
  for (let i = 0, n = positions.length / 3; i < n; i++) {
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    along = i % points === 0 ? 0 : along + Math.hypot(x - positions[i * 3 - 3], y - positions[i * 3 - 2], z - positions[i * 3 - 1])
    blend(matrices, hairWeights(levels, y, along, w), m)
    for (let r = 0; r < 3; r++) out[i * 3 + r] = m[r] * x + m[3 + r] * y + m[6 + r] * z + m[9 + r]
  }
  return out
}

/** Moves strands from a pose back to rest. The weights depend on the answer, so it is found in a few rounds. */
export function restStrands(levels: HairLevels, positions: ArrayLike<number>, points: number, matrices: ArrayLike<number>, out = new Float32Array(positions.length)): Float32Array {
  const w = [1, 0, 0]
  const m = new Array<number>(12)
  let along = 0
  for (let i = 0, n = positions.length / 3; i < n; i++) {
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    along = i % points === 0 ? 0 : along + Math.hypot(x - positions[i * 3 - 3], y - positions[i * 3 - 2], z - positions[i * 3 - 1])
    let guess = i % points === 0 ? Infinity : out[i * 3 - 2]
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
  }
  return out
}

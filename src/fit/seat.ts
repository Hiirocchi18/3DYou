/**
 * Keeps together what the photo shows only in part: eyeballs move along with their lids, teeth and tongue with
 * the lips. Lids may slide over the eyeball, but they stay as far from its centre as the model has them.
 */
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'

/** First and last vertex (exclusive) of the helper surfaces in the base mesh. */
const BALLS = { l: [14598, 14670], r: [14670, 14742] } as const
const MOUTH = [[13380, 13606], [14998, 15128]] as const

export interface Eye {
  centre: Vec3
  radius: number
}

/** An eyeball for positions of all base vertices, at rest or posed. */
export function eyeOf(model: BodyModel, positions: ArrayLike<number>, side: 'l' | 'r'): Eye {
  const list = model.jointVertices[`eye_${side}`]
  const centre: Vec3 = [0, 0, 0]
  for (const v of list) for (let c = 0; c < 3; c++) centre[c] += positions[v * 3 + c] / list.length
  const [first, end] = BALLS[side]
  let radius = 0
  for (let v = first; v < end; v++) radius += Math.hypot(positions[v * 3] - centre[0], positions[v * 3 + 1] - centre[1], positions[v * 3 + 2] - centre[2]) / (end - first)
  return { centre, radius }
}

/** Changes `residual` (offsets on all base vertices at rest) so that eyes and mouth fit together. `lips` are vertices on the edge of the lips. */
export function seat(model: BodyModel, rest: Float32Array, residual: Float32Array, lips: Iterable<number>): void {
  for (const side of ['l', 'r'] as const) {
    const { centre, radius } = eyeOf(model, rest, side)
    const share = new Float32Array(SKIN_VERTS)
    const shift: Vec3 = [0, 0, 0]
    let total = 0
    for (let v = 0; v < SKIN_VERTS; v++) {
      const d = Math.hypot(rest[v * 3] - centre[0], rest[v * 3 + 1] - centre[1], rest[v * 3 + 2] - centre[2])
      if (d > radius + 0.007) continue
      share[v] = 1 - smoothstep(0.0015, 0.007, d - radius)
      total += share[v]
      for (let c = 0; c < 3; c++) shift[c] += share[v] * residual[v * 3 + c]
    }
    for (let c = 0; c < 3; c++) shift[c] /= total || 1
    for (let v = 0; v < SKIN_VERTS; v++) {
      if (!share[v]) continue
      let own = 0
      let now = 0
      for (let c = 0; c < 3; c++) {
        own += (rest[v * 3 + c] - centre[c]) ** 2
        now += (rest[v * 3 + c] + residual[v * 3 + c] - centre[c] - shift[c]) ** 2
      }
      const stretch = 1 + (Math.sqrt(own / Math.max(1e-10, now)) - 1) * share[v]
      for (let c = 0; c < 3; c++) {
        const middle = centre[c] + shift[c]
        residual[v * 3 + c] = middle + (rest[v * 3 + c] + residual[v * 3 + c] - middle) * stretch - rest[v * 3 + c]
      }
    }
    const [first, end] = BALLS[side]
    for (const v of model.jointVertices[`eye_${side}`]) residual.set(shift, v * 3)
    for (let v = first; v < end; v++) residual.set(shift, v * 3)
  }
  const shift: Vec3 = [0, 0, 0]
  let count = 0
  for (const v of lips) {
    for (let c = 0; c < 3; c++) shift[c] += residual[v * 3 + c]
    count++
  }
  for (const [first, end] of MOUTH) for (let v = first; v < end; v++) residual.set(shift.map((s) => s / Math.max(1, count)), v * 3)
}

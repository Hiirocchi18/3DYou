/** Grows eyebrows from single hairs between the brow landmarks of the face. */
import type { Strands } from '@/avatar/types'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Bed } from './grow'
import { hash, random } from './scalp'
import { POINTS } from './strands'

export interface BrowShape {
  /** Height of the brow relative to the measured landmarks. */
  width: number
  /** Length of a hair in metres, number of hairs of both brows, radius of a hair. */
  length: number
  count: number
  thick: number
  /** Lifts the outer third, in metres. */
  arch: number
  /** Hairs stand up (1) or lie along the brow (0). */
  brushed: number
  color: Vec3
}

/** Upper and lower landmarks from the outer end to the nose, on the avatar's right side. */
const UPPER = [70, 63, 105, 66, 107]
const LOWER = [46, 53, 52, 65, 55]

export function growBrows({ scalp, rest, field }: Bed, shape: BrowShape, seed = 9): Strands {
  const marks = scalp.model.faceLandmarks(scalp.average)
  // measured on one side and used for both, so that the pair matches
  const knots = UPPER.map((u, k) => {
    const [a, b] = [u * 3, LOWER[k] * 3]
    return { x: Math.abs(marks[a] + marks[b]) / 2, y: (marks[a + 1] + marks[b + 1]) / 2, half: Math.abs(marks[a + 1] - marks[b + 1]) / 2 }
  }).reverse()
  const [first, last] = [knots[0].x, knots[knots.length - 1].x]
  const front = marks[168 * 3 + 2] - 0.05
  /** Place along the brow (0 at the nose, 1 at the outer end) and across it (-1 to 1). */
  const locate = (p: ArrayLike<number>): [number, number] => {
    const x = Math.abs(p[0])
    let k = 0
    while (k < knots.length - 2 && x > knots[k + 1].x) k++
    const t = (x - knots[k].x) / Math.max(1e-4, knots[k + 1].x - knots[k].x)
    const along = (x - first) / Math.max(1e-4, last - first)
    const y = lerp(knots[k].y, knots[k + 1].y, clamp(t, -0.5, 1.5)) + shape.arch * smoothstep(0.35, 0.72, along) * (1 - smoothstep(0.8, 1.1, along) * 0.8)
    const taper = lerp(1, 0.32, smoothstep(0.6, 1.02, along)) * lerp(0.75, 1, smoothstep(-0.05, 0.15, along))
    const half = Math.max(0.0022, lerp(knots[k].half, knots[k + 1].half, clamp(t, 0, 1))) * shape.width * taper
    return [along, (p[1] - y) / half]
  }
  const roots = scalp.sample(rest, shape.count, seed, (_, p) => {
    if (p[2] < front) return 0
    const [along, across] = locate(p)
    return smoothstep(-0.06, 0.06, along) * (1 - smoothstep(0.96, 1.06, along)) * (1 - smoothstep(0.55, 1.1, Math.abs(across))) * lerp(0.5, 1, smoothstep(0, 0.25, along))
  })
  const { count } = roots
  const rand = random(seed + 1)
  const out: Strands = { count, points: POINTS, positions: new Float32Array(count * POINTS * 3), colors: new Uint8Array(count * POINTS * 3), radii: new Float32Array(count), roots: roots.triangles }
  const spot: Vec3 = [0, 0, 0]
  for (let s = 0; s < count; s++) {
    for (let c = 0; c < 3; c++) spot[c] = (scalp.average[roots.triangles[s * 3] * 3 + c] + scalp.average[roots.triangles[s * 3 + 1] * 3 + c] + scalp.average[roots.triangles[s * 3 + 2] * 3 + c]) / 3
    const [along, across] = locate(spot)
    const side = Math.sign(roots.positions[s * 3]) || 1
    // hairs near the nose grow up, further out they follow the brow; the upper ones bend down, the lower ones up
    const up = clamp(lerp(1.5, -0.12, smoothstep(0, 0.45, along)) + shape.brushed * 0.7 - across * 0.35 + (rand() - 0.5) * 0.35, -0.7, 2)
    const n = [roots.normals[s * 3], roots.normals[s * 3 + 1], roots.normals[s * 3 + 2]]
    const v = [side, up, -0.1]
    const dot = v[0] * n[0] + v[1] * n[1] + v[2] * n[2]
    let l = 0
    for (let c = 0; c < 3; c++) {
      v[c] += n[c] * (0.28 - dot)
      l += v[c] * v[c]
    }
    l = Math.sqrt(l)
    const length = shape.length * (0.65 + 0.6 * rand()) * lerp(1, 0.65, smoothstep(0.55, 1, along))
    const tone = 0.55 + 0.9 * hash(s * 5 + 2)
    out.radii[s] = shape.thick * (0.75 + 0.5 * rand())
    for (let i = 0; i < POINTS; i++) {
      const t = i / (POINTS - 1)
      const o = (s * POINTS + i) * 3
      for (let c = 0; c < 3; c++) {
        out.positions[o + c] = roots.positions[s * 3 + c] + (v[c] / l) * length * t
        out.colors[o + c] = Math.max(1, Math.round(255 * shape.color[c] * tone))
      }
      // along the brow the hair bends back to the skin
      out.positions[o + 1] -= length * 0.22 * t * t
      if (i) field.push(out.positions, o, Math.min(0.0009, 0.0002 + t * length * 0.2))
    }
  }
  return out
}

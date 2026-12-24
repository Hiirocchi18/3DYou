/**
 * The skin that the photo does not show. The two halves of a person look about the same, so most of it is copied from the half
 * that is seen, and what neither side shows follows its surroundings.
 */
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { smoothstep, solveSPD } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { edgesOf, type Edges } from './edges'
import { displace, Planes } from './register'

/**
 * How the head is held differently than thought: moved to one side (metres), and turned about its axes y and z (radians)
 * through its joint. This is the part of the offsets that a mirror would turn around.
 */
export interface Lean {
  shift: number
  yaw: number
  roll: number
}

/** Offsets further from the common movement than this many metres are features of one half, such as half a smile. */
const COMMON = 0.002

/** What the two halves of the face disagree about in the same way everywhere. `held` is how much each vertex moves with the head. */
export function leanOf(model: BodyModel, residual: ArrayLike<number>, seen: ArrayLike<number>, rest: Float32Array, held: ArrayLike<number>): Lean {
  const centre = model.joints(rest).head
  const { area } = edgesOf(model.quads, rest, SKIN_VERTS)
  const rows: [Vec3, number, number][] = []
  for (let i = 0; i < SKIN_VERTS; i++) {
    const j = model.mirror[i]
    if (j < i || j >= SKIN_VERTS || held[i] < 0.95) continue
    const w = Math.min(seen[i], seen[j]) * area[i]
    if (w <= 0.05 * area[i]) continue
    const [x, y, z] = [0, 1, 2].map((c) => rest[i * 3 + c] - centre[c])
    const odd = [0, 1, 2].map((c) => (residual[i * 3 + c] + (c ? -1 : 1) * residual[j * 3 + c]) / 2)
    rows.push([[1, z, -y], odd[0], w], [[0, 0, x], odd[1], w], [[0, -x, 0], odd[2], w])
  }
  let lean: Vec3 = [0, 0, 0]
  for (let round = 0; round < 5; round++) {
    const a = new Float64Array(9)
    const b = new Float64Array(3)
    let sum = 0
    for (const [row, value, weight] of rows) {
      const rest = value - row[0] * lean[0] - row[1] * lean[1] - row[2] * lean[2]
      const w = round ? weight / (1 + (rest / COMMON) ** 2) : weight
      sum += w
      for (let p = 0; p < 3; p++) {
        b[p] += w * row[p] * value
        for (let q = 0; q < 3; q++) a[p * 3 + q] += w * row[p] * row[q]
      }
    }
    if (!sum) break
    // a few vertices beside the middle do not turn a head
    for (let p = 0; p < 3; p++) a[p * 4] += sum * 0.01 * (p ? 0.06 ** 2 : 1)
    const found = solveSPD(a, b)
    if (!found) break
    lean = [found[0], found[1], found[2]]
  }
  return { shift: lean[0], yaw: lean[1], roll: lean[2] }
}

/**
 * How much of its width the skin keeps in this pose: less than 1 where a joint is bent, because its two bones carry the skin
 * to different sides and meet half way.
 */
export function firmness({ skinBones, skinWeights }: BodyModel, matrices: ArrayLike<number>): Float32Array {
  const m = new Float64Array(9)
  return Float32Array.from({ length: SKIN_VERTS }, (_, v) => {
    m.fill(0)
    for (let j = v * 4; j < v * 4 + 4; j++) for (let k = 0; k < 9; k++) m[k] += skinWeights[j] * matrices[skinBones[j] * 16 + k + ((k / 3) | 0)]
    return Math.sqrt(Math.max(0, m[0] * (m[4] * m[8] - m[5] * m[7]) - m[3] * (m[1] * m[8] - m[2] * m[7]) + m[6] * (m[1] * m[5] - m[2] * m[4])))
  })
}

/** Rows of vertices around a bent joint whose shape says nothing about the other side: about ten centimetres. */
const BENT = 8
/** Rows of vertices over which the seen half of a head passes into the copied one. */
const PASSING = 14

/** Mean of every value and its neighbours, a number of times. */
function spread(values: Float32Array, { start, list }: Edges, rounds: number): Float32Array {
  let now = values
  for (let round = 0; round < rounds; round++)
    now = now.map((sum, v) => {
      for (let j = start[v]; j < start[v + 1]; j++) sum += now[list[j]]
      return sum / (1 + start[v + 1] - start[v])
    })
  return now
}

export interface CompleteInput {
  model: BodyModel
  /** Offsets at rest, changed in place, and how well each vertex was seen. */
  residual: Float32Array
  seen: Float32Array
  rest: Float32Array
  /** Vertices around the eyes and the mouth: there the landmarks have the last word. */
  rims: number[]
  firm: Float32Array
  /** How much each vertex moves with the head, and how the head is held. */
  held: Float32Array
  lean: Lean
  /** For skin that no photo shows, such as inside the nose, the vertex outside that it follows, else -1. */
  inner: Int32Array
}

/**
 * Fills unseen skin from its mirror side and calms the rest. At a joint that is bent far the photo asks for skin that the bones
 * have lost: this tells nothing about the straight joint on the other side, and not all of it is kept for other poses.
 */
export function completeResidual({ model, residual, seen, rest, rims, firm, held, lean, inner }: CompleteInput): void {
  for (let i = 0; i < SKIN_VERTS * 3; i++) residual[i] *= Math.min(1, firm[(i / 3) | 0])
  const edges = edgesOf(model.quads, rest, SKIN_VERTS)
  // the photo pulls at the skin around such a joint as well
  let straight = firm.map((f) => smoothstep(0.8, 0.96, f))
  for (let ring = 0; ring < BENT; ring++) straight = straight.map((f, v) => { for (let j = edges.start[v]; j < edges.start[v + 1]; j++) f = Math.min(f, straight[edges.list[j]] + 1 / BENT); return f })
  // beside the outline of a face its shape is known less and less
  const inside = spread(seen, edges, PASSING)
  const sure = seen.map((s, i) => s * (1 - held[i] * (1 - smoothstep(0.45, 0.9, inside[i]))))
  const centre = model.joints(rest).head
  const planes = new Planes()
  const flat = new Float32Array(SKIN_VERTS * 3)
  for (let i = 0; i < SKIN_VERTS; i++) {
    if (inner[i] >= 0) {
      for (let c = 0; c < 3; c++) planes.blend([i, inner[i], inner[i]], [1, -1, 0], c === 0 ? 1 : 0, c === 1 ? 1 : 0, c === 2 ? 1 : 0, 0, edges.area[i])
      continue
    }
    const m = model.mirror[i]
    const own = seen[i]
    const other = m < SKIN_VERTS ? seen[m] * Math.min(1, straight[m]) : 0
    const target = [0, 1, 2].map((c) => residual[i * 3 + c])
    let trust = own
    const share = m < SKIN_VERTS ? smoothstep(0, 0.9, sure[m] * Math.min(1, straight[m]) - sure[i]) : 0
    if (share > 0) {
      const [x, y, z] = [0, 1, 2].map((c) => rest[i * 3 + c] - centre[c])
      // how the whole head is held is the same on both sides, and only its shape is mirrored
      const both = [lean.shift + lean.yaw * z - lean.roll * y, lean.roll * x, -lean.yaw * x].map((v) => 2 * v * held[i])
      const mirrored = [both[0] - residual[m * 3], both[1] + residual[m * 3 + 1], both[2] + residual[m * 3 + 2]]
      for (let c = 0; c < 3; c++) target[c] += (mirrored[c] - target[c]) * share
      trust = Math.max(own, other * 0.6)
    }
    if (trust < 0.05) continue
    for (let c = 0; c < 3; c++) planes.vertex(i, c === 0 ? 1 : 0, c === 1 ? 1 : 0, c === 2 ? 1 : 0, target[c], edges.area[i] * trust * 4)
  }
  const field = displace(flat, edges, planes, { length: 0.006, bend: 0.2 }, residual.slice(0, SKIN_VERTS * 3), edges.area.map((a) => a * 0.02))
  for (let i = 0; i < SKIN_VERTS; i++) {
    let near = Infinity
    for (const v of rims) near = Math.min(near, Math.hypot(rest[i * 3] - rest[v * 3], rest[i * 3 + 1] - rest[v * 3 + 1], rest[i * 3 + 2] - rest[v * 3 + 2]))
    const exact = 1 - smoothstep(0.008, 0.02, near)
    for (let c = 0; c < 3; c++) residual[i * 3 + c] = field[i * 3 + c] + (residual[i * 3 + c] - field[i * 3 + c]) * exact
  }
}

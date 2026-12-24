/**
 * What the photo shows can push skin further than the skin beside it, until it folds over itself: in the creases of the
 * eyelids and beside the wings of the nose, or at an elbow that stands out further than expected. There the shift is spread
 * evenly over the skin around, until every piece of it faces its usual way again. Ears are thin, so they move as a whole:
 * front and back of one place get the same shift.
 */
import { averageShape, SKIN_VERTS, type BodyModel, type Expression } from '@/body/BodyModel'
import { SIDES, socketsOf } from '@/body/eyes'
import { lipsOf } from '@/body/mouth'
import { BONES } from '@/body/skeleton'
import { smoothstep, solveSPD } from '@/core/linalg'
import { buildAdjacency } from '@/core/mesh'

/** Skin counts as folded over when it is turned further away from its usual direction than this, as a cosine. */
const TURNED = 0.15
/** The same below the neck, where skin has no creases. */
const TURNED_BODY = 0.45
const ROUNDS = 14
/** Steps of smoothing in the first round. Later ones reach further and need more of them. */
const STEPS = 30
/** Shorter edges count as if they had this length in metres. */
const SHORT = 0.0002

/** Lids within so many radii of the ball lie on it, and stay there. */
const TOUCHING = 0.075

/** How readily an ear is stretched and turned: this many vertices speak against it. */
const STIFF = 12
const EARS = new WeakMap<BodyModel, Float32Array[]>()

/** How much each skin vertex belongs to the left and to the right ear: the slider that shifts ears knows. */
function earsOf(model: BodyModel): Float32Array[] {
  let ears = EARS.get(model)
  if (ears) return ears
  const plain = model.shape(averageShape()).slice()
  const raised = model.shape({ ...averageShape(), details: { earLevel: 1 } })
  const shift = Float32Array.from({ length: SKIN_VERTS }, (_, v) => Math.abs(raised[v * 3 + 1] - plain[v * 3 + 1]))
  const most = shift.reduce((a, b) => Math.max(a, b), 1e-9)
  ears = [1, -1].map((side) => shift.map((d, v) => (plain[v * 3] * side > 0 ? smoothstep(0.1, 0.8, d / most) : 0)))
  EARS.set(model, ears)
  return ears
}

/** Lets each ear move as a whole. `seen` tells how well each skin vertex is known. */
export function steadyEars(model: BodyModel, rest: Float32Array, residual: Float32Array, seen: Float32Array): void {
  for (const ear of earsOf(model)) {
    const part = Array.from(ear.keys()).filter((v) => ear[v] > 0)
    const weight = (v: number) => ear[v] * (0.05 + seen[v])
    const total = part.reduce((sum, v) => sum + weight(v), 0)
    const middle = [0, 1, 2].map((c) => part.reduce((sum, v) => sum + weight(v) * rest[v * 3 + c], 0) / total)
    const size = part.reduce((sum, v) => sum + weight(v) * [0, 1, 2].reduce((d, c) => d + (rest[v * 3 + c] - middle[c]) ** 2, 0), 0) / total
    // shift = m0 + m1 x + m2 y + m3 z, for each direction
    const a = new Float64Array(16)
    const b = [0, 1, 2].map(() => new Float64Array(4))
    const row = (v: number) => [1, rest[v * 3] - middle[0], rest[v * 3 + 1] - middle[1], rest[v * 3 + 2] - middle[2]]
    for (const v of part) {
      const r = row(v)
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) a[i * 4 + j] += weight(v) * r[i] * r[j]
        for (let c = 0; c < 3; c++) b[c][i] += weight(v) * r[i] * residual[v * 3 + c]
      }
    }
    for (let i = 1; i < 4; i++) a[i * 5] += (STIFF * size * total) / part.length
    const moves = b.map((right) => solveSPD(a.slice(), right))
    for (const v of part) {
      const r = row(v)
      moves.forEach((m, c) => m && (residual[v * 3 + c] += (r.reduce((sum, x, i) => sum + x * m[i], 0) - residual[v * 3 + c]) * ear[v]))
    }
  }
}

const STILL = /^(thumb|index|middle|ring|pinky|foot|ball)/

/** All skin except fingers and feet, and except the edges of the lids and the lips, whose places are known better. */
export function loose(model: BodyModel, rest: Float32Array): Float32Array {
  const { neck_01: neck } = model.joints(rest)
  const { share } = lipsOf(model)
  const free = new Float32Array(SKIN_VERTS)
  for (let v = 0; v < SKIN_VERTS; v++)
    if (rest[v * 3 + 1] > neck[1]) free[v] = 1 - smoothstep(0, 0.5, share[v])
    else {
      free[v] = 1
      for (let j = 0; j < 4; j++) if (STILL.test(BONES[model.skinBones[v * 4 + j]] ?? '')) free[v] -= model.skinWeights[v * 4 + j]
      if (free[v] < 0.05) free[v] = 0
    }
  const sockets = socketsOf(model)
  for (const side of SIDES) sockets[side].vertices.forEach((v, i) => sockets[side].height[i] < TOUCHING && (free[v] = 0))
  return free
}

export interface Folded {
  model: BodyModel
  /** Base vertices at rest without the residual. */
  rest: Float32Array
  /** Offsets on all base vertices at rest. Will be changed. */
  residual: Float32Array
  /** The face in the photo: skin may be folded there, or at rest. */
  expression: Expression
  /** How far each skin vertex may be moved, 0 to 1. */
  free: Float32Array
}

/** Returns how many pieces are still folded over. */
export function unfold({ model, rest, residual, expression, free }: Folded): number {
  const { quads } = model
  const near = buildAdjacency(quads, SKIN_VERTS, 4)
  const faces: number[] = []
  for (let q = 0; q < quads.length; q += 4) if (free[quads[q]] + free[quads[q + 1]] + free[quads[q + 2]] + free[quads[q + 3]] > 0) faces.push(q)
  const chin = model.joints(rest).neck_01[1]
  const turnedAt = faces.map((q) => (rest[quads[q] * 3 + 1] > chin ? TURNED : TURNED_BODY))
  const looks: Expression[] = [{}, expression]
  const usual = looks.map((look) => directions(quads, faces, model.express(rest.slice(), look)))
  // each edge takes its share of a shift by its length. Lids end in very short ones
  const pull = Float32Array.from(near.list)
  for (let v = 0; v < SKIN_VERTS; v++) {
    let sum = 0
    for (let n = near.start[v]; n < near.start[v + 1]; n++) {
      const o = near.list[n]
      pull[n] = 1 / Math.max(SHORT, Math.hypot(rest[v * 3] - rest[o * 3], rest[v * 3 + 1] - rest[o * 3 + 1], rest[v * 3 + 2] - rest[o * 3 + 2]))
      sum += pull[n]
    }
    for (let n = near.start[v]; n < near.start[v + 1]; n++) pull[n] /= sum
  }
  const reach = new Float32Array(SKIN_VERTS)
  let turned = 0
  for (let round = 0; round <= ROUNDS; round++) {
    const marked = new Uint8Array(SKIN_VERTS)
    turned = 0
    const moved = rest.map((v, i) => v + residual[i])
    looks.forEach((look, k) => {
      const now = directions(quads, faces, model.express(moved.slice(), look))
      faces.forEach((q, f) => {
        const [a, b] = [f * 3, usual[k]]
        if (now[a] * b[a] + now[a + 1] * b[a + 1] + now[a + 2] * b[a + 2] >= turnedAt[f]) return
        turned++
        for (let c = 0; c < 4; c++) marked[quads[q + c]] = 1
      })
    })
    if (!turned || round === ROUNDS) return turned
    // the longer it takes, the more skin around has to help
    for (let v = 0; v < SKIN_VERTS; v++) if (marked[v]) reach[v] = 1
    for (let ring = 0; ring < (round >> 1) + 1; ring++) {
      const before = reach.slice()
      for (let v = 0; v < SKIN_VERTS; v++) for (let n = near.start[v]; n < near.start[v + 1]; n++) reach[v] = Math.max(reach[v], before[near.list[n]] * 0.7)
    }
    const part = Array.from(reach.keys()).filter((v) => reach[v] > 0.1 && free[v] > 0)
    for (let step = 0; step < STEPS * (round + 1); step++)
      for (const v of part) {
        const share = 0.8 * reach[v] * free[v]
        for (let c = 0; c < 3; c++) {
          const own = residual[v * 3 + c]
          let sum = 0
          for (let n = near.start[v]; n < near.start[v + 1]; n++) sum += (residual[near.list[n] * 3 + c] - own) * pull[n]
          residual[v * 3 + c] = own + sum * share
        }
      }
  }
  return turned
}

/** Unit normals of some quads. */
function directions(quads: ArrayLike<number>, faces: number[], points: Float32Array): Float32Array {
  const out = new Float32Array(faces.length * 3)
  const side = (a: number, b: number, c: number) => points[b * 3 + c] - points[a * 3 + c]
  faces.forEach((q, f) => {
    const [a, b, c, d] = [quads[q], quads[q + 1], quads[q + 2], quads[q + 3]]
    const x = side(a, c, 1) * side(b, d, 2) - side(a, c, 2) * side(b, d, 1)
    const y = side(a, c, 2) * side(b, d, 0) - side(a, c, 0) * side(b, d, 2)
    const z = side(a, c, 0) * side(b, d, 1) - side(a, c, 1) * side(b, d, 0)
    const l = Math.hypot(x, y, z) || 1
    out.set([x / l, y / l, z / l], f * 3)
  })
  return out
}

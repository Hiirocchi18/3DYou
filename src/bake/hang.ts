/**
 * Shirts, jackets and coats hang from the shoulders and the seat. They span the hollow between the buttocks instead of
 * following it, and no cloth ever dips into the skin it lies on.
 */
import { smoothstep } from '@/core/linalg'
import { edgesOfShell, FOOT_L, FOOT_R, TRUNK, type Shell } from '@/fit/shell'
import { contactTree } from '@/wardrobe/tree'
import type { Back } from './back'
import type { Fill } from './quilt'
import { cellAt, type Roll, type Unrolled } from './unroll'

/** Columns to both sides from which cloth can span a hollow, and those that are left out in between. */
const SPAN = 34
const STRIDE = 3
/** Share of the trunk above which the back is not touched, and where all of it hangs. */
const FROM = 0.5
const FULL = 0.62
/** Least distance from the skin in metres. */
const CLEAR = 0.0025
/** Depth in metres up to which cloth is brought out of the skin. */
const DEEP = 0.03

interface Dressed {
  shell: Shell
  unrolled: Unrolled
  /** Base vertices of the real body at rest, and the triangles of its skin. */
  rest: Float32Array
  skin: Uint32Array
}

interface Skin {
  positions: Float32Array
  triangles: Uint32Array
}

/** Positions at rest of the cells of the trunk, NaN outside. */
function placed({ columns, rows, triangle, b1, b2 }: Roll, triangles: Uint32Array, points: Float32Array): Float32Array {
  const out = new Float32Array(columns * rows * 3).fill(NaN)
  triangle.forEach((t, i) => {
    if (t < 0) return
    const [a, b, c] = [0, 1, 2].map((k) => triangles[t * 3 + k] * 3)
    for (let k = 0; k < 3; k++) out[i * 3 + k] = (1 - b1[i] - b2[i]) * points[a + k] + b1[i] * points[b + k] + b2[i] * points[c + k]
  })
  return out
}

/** How far (in metres) every cell of the back has to come out to lie on the lines that span it from side to side. */
export function hollows(at: Float32Array, W: number, H: number, hangs: (i: number) => boolean): Float32Array {
  const out = new Float32Array(W * H)
  for (let r = Math.floor(H * FROM); r < H; r++) {
    const row = r * W
    let [x, z, n] = [0, 0, 0]
    for (let c = 0; c < W; c++) {
      if (Number.isNaN(at[(row + c) * 3])) continue
      x += at[(row + c) * 3]
      z += at[(row + c) * 3 + 2]
      n++
    }
    if (n < W * 0.8) continue
    for (let c = 0; c < W; c++) {
      // the front lies on belly and thighs as the photo shows it
      const aside = Math.abs(c + 0.5 - W / 2) / W
      if (aside < 0.3 || !hangs(row + c)) continue
      const o = (row + c) * 3
      const [ox, oz] = [at[o] - x / n, at[o + 2] - z / n]
      const l = Math.hypot(ox, oz)
      let most = 0
      for (let d = STRIDE; d <= SPAN; d += STRIDE) {
        const [p, q] = [(row + ((c + d) % W)) * 3, (row + ((c + W - d) % W)) * 3]
        const [px, pz, qx, qz] = [at[p] - at[o], at[p + 2] - at[o + 2], at[q] - at[o], at[q + 2] - at[o + 2]]
        // where the line from one side to the other meets the way out
        const [dx, dz] = [qx - px, qz - pz]
        const cross = (ox * dz - oz * dx) / l
        const way = Math.abs(cross) < 1e-6 ? 0 : (px * dz - pz * dx) / cross
        if (way > most && way < 0.05) most = way
      }
      out[row + c] = most * smoothstep(FROM, FULL, r / H) * smoothstep(0.3, 0.38, aside)
    }
  }
  return out
}

function meanOf(at: Float32Array, axis: number): number {
  let [sum, n] = [0, 0]
  for (let o = axis; o < at.length; o += 3)
    if (!Number.isNaN(at[o])) {
      sum += at[o]
      n++
    }
  return sum / Math.max(1, n)
}

/** Brings the resting shape of the clothes out of hollows and out of the skin. `tops` are the garments that hang. */
export function hang({ shell, unrolled, rest, skin }: Dressed, outer: Float32Array, backs: Back[], fills: Fill[], tops: Set<number>): Float32Array {
  const out = outer.slice()
  const roll = unrolled.rolls[TRUNK]
  const { columns: W, rows: H } = roll
  const { label } = backs[TRUNK]
  const T = shell.triangles
  const at = placed(roll, T, outer)
  const deep = hollows(at, W, H, (i) => tops.has(label[i]))
  const [x, z] = [0, 2].map((axis) => meanOf(at, axis))
  const done = new Uint8Array(shell.count)
  for (let t = 0; t < shell.partOf.length; t++) {
    if (shell.partOf[t] !== TRUNK) continue
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k]
      const i = cellAt(roll, unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1])
      if (done[v] || fills[TRUNK].share[i] < 0 || !(deep[i] > 0)) continue
      done[v] = 1
      const [dx, dz] = [out[v * 3] - x, out[v * 3 + 2] - z]
      const l = Math.hypot(dx, dz) || 1
      out[v * 3] += (dx / l) * deep[i]
      out[v * 3 + 2] += (dz / l) * deep[i]
    }
  }
  return onTop(shell, { positions: rest, triangles: skin }, out)
}

/** Lifts what lies in the skin onto it: collarbones and shoulders of the real body stand out of the smooth one. Changes `points`. */
function onTop(shell: Shell, { positions, triangles }: Skin, points: Float32Array): Float32Array {
  const tree = contactTree(positions, triangles)
  const edges = edgesOfShell(shell, points)
  const feet = new Uint8Array(shell.count)
  shell.partOf.forEach((part, t) => {
    if (part === FOOT_L || part === FOOT_R) for (let k = 0; k < 3; k++) feet[shell.triangles[t * 3 + k]] = 1
  })
  let lift = new Float32Array(shell.count * 3)
  for (let v = 0; v < shell.count; v++) {
    if (feet[v] || !tree.closest(points[v * 3], points[v * 3 + 1], points[v * 3 + 2], DEEP)) continue
    const deep = CLEAR - (tree.dx * tree.nx + tree.dy * tree.ny + tree.dz * tree.nz)
    if (deep > 0) lift.set([tree.nx * deep, tree.ny * deep, tree.nz * deep], v * 3)
  }
  // no dents where only single points move
  for (let round = 0; round < 6; round++) {
    const next = lift.slice()
    for (let v = 0; v < shell.count; v++) {
      const count = edges.start[v + 1] - edges.start[v]
      if (feet[v] || !count) continue
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (let e = edges.start[v]; e < edges.start[v + 1]; e++) sum += lift[edges.list[e] * 3 + c]
        if (Math.abs(sum / count) > Math.abs(lift[v * 3 + c])) next[v * 3 + c] = sum / count
      }
    }
    lift = next
  }
  return points.map((p, o) => p + lift[o])
}

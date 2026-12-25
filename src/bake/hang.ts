/**
 * Shirts, jackets and coats hang from the shoulders and the seat. They span the hollow between the buttocks and that of the
 * back instead of following them, and no cloth ever dips into the skin it lies on.
 */
import { smoothstep } from '@/core/linalg'
import { edgesOfShell, FOOT_L, FOOT_R, TRUNK, type Shell } from '@/fit/shell'
import { contactTree } from '@/wardrobe/tree'
import { apart, type Back } from './back'
import { blur, type Look } from './look'
import type { Fill } from './quilt'
import { CELL, cellAt, type Roll, type Unrolled } from './unroll'

/** Columns to both sides from which cloth can span a hollow, and those that are left out in between. */
const SPAN = 64
const STRIDE = 4
/** Share of the trunk above which the back is not touched, and where all of it hangs. */
const FROM = 0.5
const FULL = 0.62
/** Most that cloth is brought out of a hollow, in metres. */
const DEEPEST = 0.09
/** Least distance from the skin in metres. */
const CLEAR = 0.0025
/** Depth in metres up to which cloth is brought out of the skin. */
const DEEP = 0.03

/** Shares of the trunk between which the shoulder blades lie, from which the back of a jacket falls. */
const BLADES = [0.14, 0.45]
/** How much closer to the body cloth comes per metre below its widest place, and the most it stands off in metres. */
const INWARD = 0.08
const OFF = 0.075
/** How much of the hollow of the back a shirt and a dress span. An open jacket spans all of it. */
const SPANS = { top: 0.5, dress: 0.3, outer: 1 }
/** Share of the front around its middle that tells whether a jacket is open, and how different the shirt in it has to be. */
const MIDDLE = 0.1
const OTHER = 25

interface Dressed {
  shell: Shell
  unrolled: Unrolled
  looks: Look[]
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
  let middle: [number, number] | null = null
  for (let r = Math.floor(H * FROM); r < H; r++) {
    const row = r * W
    let [x, z, n] = [0, 0, 0]
    for (let c = 0; c < W; c++) {
      if (Number.isNaN(at[(row + c) * 3])) continue
      x += at[(row + c) * 3]
      z += at[(row + c) * 3 + 2]
      n++
    }
    // the last rows end raggedly where the legs begin, and have the middle of those above
    if (n >= W * 0.8) middle = [x / n, z / n]
    if (!middle || n < W * 0.3) continue
    for (let c = 0; c < W; c++) {
      // the front lies on belly and thighs as the photo shows it
      const aside = Math.abs(c + 0.5 - W / 2) / W
      if (aside < 0.3 || !hangs(row + c)) continue
      const o = (row + c) * 3
      const [ox, oz] = [at[o] - middle[0], at[o + 2] - middle[1]]
      const l = Math.hypot(ox, oz)
      let most = 0
      for (let d = STRIDE; d <= SPAN; d += STRIDE) {
        const [p, q] = [(row + ((c + d) % W)) * 3, (row + ((c + W - d) % W)) * 3]
        const [px, pz, qx, qz] = [at[p] - at[o], at[p + 2] - at[o + 2], at[q] - at[o], at[q + 2] - at[o + 2]]
        // where the line from one side to the other meets the way out
        const [dx, dz] = [qx - px, qz - pz]
        const cross = (ox * dz - oz * dx) / l
        const way = Math.abs(cross) < 1e-6 ? 0 : (px * dz - pz * dx) / cross
        if (way > most && way < DEEPEST) most = way
      }
      out[row + c] = most * smoothstep(FROM, FULL, r / H) * smoothstep(0.3, 0.38, aside)
    }
  }
  return out
}

/**
 * How far (in metres) every cell of the back has to come out, so that the cloth falls from the shoulder blades to the seat
 * and from there straight to the hem. From the front nobody sees the profile of a back, so it is not measured but hung.
 * `off` is the distance from the axis of the body per cell, NaN outside, `spans` how much of the hollow this cloth spans.
 */
export function falls(off: Float32Array, W: number, H: number, spans: (i: number) => number, sides: (r: number, side: 0 | 1) => number = () => 0): Float32Array {
  const out = new Float32Array(W * H)
  for (let c = 0; c < W; c++) {
    const aside = Math.abs(c + 0.5 - W / 2) / W
    const back = smoothstep(0.29, 0.4, aside)
    const side = smoothstep(0.13, 0.2, aside)
    if (!side) continue
    let blade = -1
    for (let r = Math.floor(H * BLADES[0]); r < H * BLADES[1]; r++) if (off[r * W + c] > (blade < 0 ? 0 : off[blade * W + c])) blade = r
    if (blade < 0) continue
    // the line that a thread would take from there: the upper hull of the profile, which then hangs
    const rows: number[] = []
    let widest = blade
    for (let r = blade; r < H; r++) {
      const i = r * W + c
      if (Number.isNaN(off[i])) continue
      if (off[i] >= off[widest * W + c]) widest = r
      while (rows.length > 1) {
        const [a, b] = [rows[rows.length - 2], rows[rows.length - 1]]
        if ((off[b * W + c] - off[a * W + c]) * (r - a) > (off[i] - off[a * W + c]) * (b - a)) break
        rows.pop()
      }
      rows.push(r)
    }
    for (let r = blade, k = 0; r < H; r++) {
      const i = r * W + c
      const span = spans(i)
      if (Number.isNaN(off[i])) {
        // so that the last cells of the hem do not lean towards nothing
        out[i] = out[i - W]
        continue
      }
      if (!span) continue
      while (k < rows.length - 2 && rows[k + 1] < r) k++
      const [a, b] = [rows[k], rows[Math.min(rows.length - 1, k + 1)]]
      const line = b > a ? off[a * W + c] + ((off[b * W + c] - off[a * W + c]) * (r - a)) / (b - a) : off[a * W + c]
      const straight = r > widest ? off[widest * W + c] - INWARD * CELL * (r - widest) : 0
      // the outline of a waist is seen from the front, unless crossed arms hide it
      const share = Math.max(back, span >= 1 && back < 1 ? side * sides(r, c < W / 2 ? 0 : 1) : 0)
      out[i] = share * span * Math.min(OFF, Math.max(0, Math.max(line, straight) - off[i]))
    }
  }
  return blur(out, W, H, 6)
}

/** How much the photo leaves open where the waist runs, per row and side (0 for the lower columns): 1 where arms hide it. */
export function hiddenSides({ roll: { columns: W, rows: H, triangle }, known }: Pick<Look, 'known'> & { roll: Pick<Roll, 'columns' | 'rows' | 'triangle'> }): (r: number, side: 0 | 1) => number {
  const maps = [0, 1].map((side) => {
    const [from, to] = side ? [0.63, 0.73] : [0.27, 0.37]
    const open = new Float32Array(H)
    for (let r = 0; r < H; r++) {
      let [seen, all] = [0, 0]
      for (let c = Math.floor(W * from); c < W * to; c++) {
        if (triangle[r * W + c] < 0) continue
        all++
        seen += known[r * W + c]
      }
      open[r] = all && seen < 0.3 * all ? 1 : 0
    }
    return open.map((_, r) => {
      let [sum, n] = [0, 0]
      for (let q = Math.max(0, r - 20); q <= Math.min(H - 1, r + 20); q++, n++) sum += open[q]
      return sum / n
    })
  })
  return (r, side) => maps[side][r]
}

/** How much of the hollow of the back each garment spans: open jackets show their shirt in the middle of the chest. */
export function spanOf(garments: { slot: string }[], usual: number[][], { roll: { columns: W, rows: H } }: { roll: Pick<Roll, 'columns' | 'rows'> }, { label, tone }: Back): number[] {
  return garments.map(({ slot }, g) => {
    if (slot !== 'top' && slot !== 'dress' && slot !== 'outer') return 0
    let [worn, other] = [0, 0]
    for (let r = Math.floor(H * 0.25); r < H * 0.7; r++) {
      if (label[r * W + Math.floor(W * 0.3)] !== g && label[r * W + Math.floor(W * 0.7)] !== g) continue
      for (let c = Math.floor(W * (0.5 - MIDDLE)); c < W * (0.5 + MIDDLE); c++) {
        const i = r * W + c
        if (label[i] < -1) continue
        worn++
        if (label[i] !== g || apart(tone.subarray(i * 3, i * 3 + 3), usual[g]) > OTHER) other++
      }
    }
    return worn > 100 && other > 0.35 * worn ? 1 : SPANS[slot]
  })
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

/** Brings the resting shape of the clothes out of hollows and out of the skin. `spans` tells for each garment how much of a hollow it spans. */
export function hang({ shell, unrolled, rest, skin, looks }: Dressed, outer: Float32Array, backs: Back[], fills: Fill[], spans: number[]): Float32Array {
  const out = outer.slice()
  const roll = unrolled.rolls[TRUNK]
  const { columns: W, rows: H } = roll
  const { label } = backs[TRUNK]
  const T = shell.triangles
  const at = placed(roll, T, outer)
  const deep = hollows(at, W, H, (i) => spans[label[i]] > 0)
  const [x, z] = [0, 2].map((axis) => meanOf(at, axis))
  const off = deep.map((d, i) => Math.hypot(at[i * 3] - x, at[i * 3 + 2] - z) + d)
  falls(off, W, H, (i) => spans[label[i]] ?? 0, hiddenSides(looks[TRUNK])).forEach((d, i) => (deep[i] += d))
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

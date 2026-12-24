/**
 * The upper of a shoe and the foot in it, both in the frame of the shoe: how far the leather stays away from the skin, how
 * straps lie on it, and that both bend together.
 */
import { closestOnTriangle, skinPositions, vertexNormals } from '@/core/mesh'
import { lerp, smoothstep } from '@/core/linalg'
import { facesOf } from '@/fit/shoe'
import { intoShoe, type Last } from '@/fit/shoePose'

/** Straps above the skin, a little more than clothes keep from it anyway. */
const ABOVE = 0.003
/** Closed leather above the skin: room for tights and the lining. */
const ROOM = 0.0072
/** More of it in a shaft, where clothes stay away from the shin. */
const SHAFT_ROOM = 0.004
/** Share of the rows over which the leather comes in from the edge of the sole. */
const RISE = 0.16

export interface FootInShoe {
  points: Float32Array
  faces: number[]
  /** Shares of the three bones that move a shoe, per point. */
  shares: Float32Array
}

/** The part of the skin that a shoe can cover, standing in the shoe. `own` are the bones of the shoe. */
export function footIn(last: Last, rest: ArrayLike<number>, triangles: ArrayLike<number>, { skinBones, skinWeights }: { skinBones: ArrayLike<number>; skinWeights: ArrayLike<number> }, skinVertices: number, own: ArrayLike<number>): FootInShoe {
  const mine: number[] = []
  const place = new Map<number, number>()
  const wanted = [own[0], own[1], own[2]]
  for (let v = 0; v < skinVertices; v++) {
    if (!wanted.includes(skinBones[v * 4]) || rest[v * 3 + 1] >= 0.3) continue
    place.set(v, mine.length)
    mine.push(v)
  }
  const faces: number[] = []
  // the frame of a right shoe is mirrored
  const order = last.form.side === 'l' ? [0, 1, 2] : [0, 2, 1]
  for (let t = 0; t < triangles.length; t += 3) {
    const found = order.map((k) => place.get(triangles[t + k]))
    if (found.every((v) => v !== undefined)) faces.push(...found)
  }
  const pick = (of: ArrayLike<number>, n: number) => Float32Array.from({ length: mine.length * n }, (_, i) => of[mine[Math.floor(i / n)] * n + (i % n)])
  const shares = new Float32Array(mine.length * 3)
  mine.forEach((v, i) => {
    let sum = 0
    for (let k = 0; k < 4; k++) {
      const at = wanted.indexOf(skinBones[v * 4 + k])
      if (at < 0) continue
      shares[i * 3 + at] += skinWeights[v * 4 + k]
      sum += skinWeights[v * 4 + k]
    }
    for (let k = 0; k < 3; k++) shares[i * 3 + k] /= sum || 1
  })
  return { points: intoShoe(last, skinPositions(pick(rest, 3), Uint16Array.from(pick(skinBones, 4)), pick(skinWeights, 4), last.matrices)), faces, shares }
}

/** Finds the skin next to a point: gives the point on it and the direction away from it. */
function skinSeeker({ points: p, faces }: FootInShoe): (x: number, y: number, z: number, at: number[], out: number[]) => void {
  const n = vertexNormals(p, faces)
  const around: number[][] = Array.from({ length: p.length / 3 }, () => [])
  faces.forEach((v, i) => around[v].push(i - (i % 3)))
  const bary = [0, 0, 0]
  return (x, y, z, at, out) => {
    let [vertex, least] = [0, Infinity]
    for (let i = 0; i < p.length; i += 3) {
      const d = (p[i] - x) ** 2 + (p[i + 1] - y) ** 2 + (p[i + 2] - z) ** 2
      if (d < least) [vertex, least] = [i / 3, d]
    }
    least = Infinity
    for (const t of around[vertex]) {
      const [a, b, e] = [faces[t] * 3, faces[t + 1] * 3, faces[t + 2] * 3]
      const d = closestOnTriangle(x, y, z, p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[e], p[e + 1], p[e + 2], bary)
      if (d >= least) continue
      least = d
      for (let k = 0; k < 3; k++) {
        at[k] = bary[0] * p[a + k] + bary[1] * p[b + k] + bary[2] * p[e + k]
        out[k] = bary[0] * n[a + k] + bary[1] * n[b + k] + bary[2] * n[e + k]
      }
    }
    const l = Math.hypot(out[0], out[1], out[2]) || 1
    for (let k = 0; k < 3; k++) out[k] /= l
  }
}

/** Mean of the neighbours in a sheet that runs around the foot. */
function around(values: Float32Array, size: number, columns: number, rows: number, r: number, c: number, k: number): number {
  const at = (row: number, column: number) => values[(row * (columns + 1) + column) * size + k]
  const across = (at(r, c > 0 ? c - 1 : columns - 1) + at(r, c < columns ? c + 1 : 1)) / 2
  return r === rows || r === 0 ? across : (across + (at(r - 1, c) + at(r + 1, c)) / 2) / 2
}

/** Lays the upper of an open shoe on the skin. */
export function wrap(sheet: Float32Array, columns: number, rows: number, foot: FootInShoe): void {
  if (!foot.faces.length) return
  const W = columns + 1
  const seek = skinSeeker(foot)
  const [at, out] = [[0, 0, 0], [0, 0, 0]]
  for (let i = W * 3; i < sheet.length; i += 3) {
    seek(sheet[i], sheet[i + 1], sheet[i + 2], at, out)
    const share = smoothstep(0, RISE, Math.floor(i / 3 / W) / rows)
    for (let k = 0; k < 3; k++) sheet[i + k] = lerp(sheet[i + k], at[k] + ABOVE * out[k], share)
  }
  // leather spans the gaps between toes
  for (let round = 0; round < 6; round++) {
    const before = sheet.slice()
    for (let r = 1; r <= rows; r++) for (let c = 0; c <= columns; c++) for (let k = 0; k < 3; k++) sheet[(r * W + c) * 3 + k] = 0.5 * before[(r * W + c) * 3 + k] + 0.5 * around(before, 3, columns, rows, r, c, k)
  }
}

/** A foot needs room over some centimetres. What a few places alone ask for is a fold in the skin, and would stand out of the leather like a thorn. */
function withoutThorns(need: Float32Array, columns: number, rows: number): void {
  const W = columns + 1
  const size = Float32Array.from({ length: need.length / 3 }, (_, i) => Math.hypot(need[i * 3], need[i * 3 + 1], need[i * 3 + 2]))
  for (let r = 1; r <= rows; r++)
    for (let c = 0; c <= columns; c++) {
      const i = r * W + c
      if (size[i] < 0.001) continue
      const near: number[] = []
      for (let b = Math.max(1, r - 2); b <= Math.min(rows, r + 2); b++) for (let a = c - 2; a <= c + 2; a++) if (a !== c || b !== r) near.push(size[b * W + ((a + columns) % columns)])
      const most = near.sort((a, b) => b - a)[Math.floor(near.length * 0.4)] + 0.001
      if (size[i] > most) for (let k = 0; k < 3; k++) need[i * 3 + k] *= most / size[i]
    }
}

/** Widens a closed shoe where the leg or the foot needs it. */
export function makeRoom(sheet: Float32Array, columns: number, rows: number, foot: FootInShoe, boot: boolean): void {
  if (!foot.faces.length) return
  const W = columns + 1
  const seek = skinSeeker(foot)
  const [at, out] = [[0, 0, 0], [0, 0, 0]]
  for (let pass = 0; pass < 2; pass++) {
    const need = new Float32Array(sheet.length)
    const normals = vertexNormals(sheet, facesOf({ columns, rows }, 0, true))
    for (let i = W * 3; i < sheet.length; i += 3) {
      seek(sheet[i], sheet[i + 1], sheet[i + 2], at, out)
      const up = Math.floor(i / 3 / W) / rows
      const depth = ROOM * smoothstep(0, RISE, up) + (boot ? SHAFT_ROOM * smoothstep(0.4, 0.8, up) : 0) - out.reduce((sum, v, k) => sum + v * (sheet[i + k] - at[k]), 0)
      // toes that were pressed can be folded, and what faces sideways there would pull a thorn out of the leather
      const agree = smoothstep(0, 0.3, out.reduce((sum, v, k) => sum + v * normals[i + k], 0))
      // the skin under the heel is the sole's business: going out there leads down
      const beside = 1 - smoothstep(0.3, 0.65, -out[1])
      if (depth > 0) for (let k = 0; k < 3; k++) need[i + k] = out[k] * Math.min(0.02, depth) * agree * beside
    }
    withoutThorns(need, columns, rows)
    // the places around go along
    let way: Float32Array = need
    for (let round = 0; round < 12; round++) {
      const before = way
      way = new Float32Array(need.length)
      for (let r = 1; r <= rows; r++)
        for (let c = 0; c <= columns; c++) {
          const o = (r * W + c) * 3
          const mean = [0, 1, 2].map((k) => around(before, 3, columns, rows, r, c, k))
          const wanted = Math.hypot(need[o], need[o + 1], need[o + 2])
          const along = wanted ? (mean[0] * need[o] + mean[1] * need[o + 1] + mean[2] * need[o + 2]) / wanted : 0
          for (let k = 0; k < 3; k++) way[o + k] = mean[k] + (wanted > along ? (need[o + k] / wanted) * (wanted - along) : 0)
        }
    }
    for (let i = 0; i < sheet.length; i++) sheet[i] += way[i]
  }
}

/** Distance from the skin of what is hidden below a shaft, and the height over which a boot goes there. */
const HIDDEN = 0.0065
const GOING = 0.012

/** Lays the top of a boot close to the leg from a height on, so that the shaft that begins there lies over it everywhere. */
export function goUnder(sheet: Float32Array, columns: number, foot: FootInShoe, from: number): void {
  if (!foot.faces.length) return
  const seek = skinSeeker(foot)
  const [at, out] = [[0, 0, 0], [0, 0, 0]]
  for (let i = (columns + 1) * 3; i < sheet.length; i += 3) {
    const share = smoothstep(from, from + GOING, sheet[i + 1])
    if (!share) continue
    seek(sheet[i], sheet[i + 1], sheet[i + 2], at, out)
    const far = out.reduce((sum, v, k) => sum + v * (sheet[i + k] - at[k]), 0)
    if (far > HIDDEN) for (let k = 0; k < 3; k++) sheet[i + k] -= out[k] * (far - HIDDEN) * share
  }
}

/** Weights that make an upper bend at the ankle exactly where the skin in it does, or skin comes through. At the ball it bends like its sole. */
export function moveAlong(sheet: Float32Array, columns: number, rows: number, weights: Float32Array, { points, shares }: FootInShoe): Float32Array {
  if (!points.length) return weights
  const W = columns + 1
  let out = weights.slice()
  for (let i = 0; i < sheet.length; i += 3) {
    let [best, least] = [0, Infinity]
    for (let v = 0; v < points.length; v += 3) {
      const d = (points[v] - sheet[i]) ** 2 + (points[v + 1] - sheet[i + 1]) ** 2 + (points[v + 2] - sheet[i + 2]) ** 2
      if (d < least) [best, least] = [v, d]
    }
    const shin = shares[best + 2]
    const toes = weights[(i / 3) * 4 + 1] / Math.max(1e-6, 1 - weights[(i / 3) * 4 + 2])
    out.set([(1 - shin) * (1 - toes), (1 - shin) * toes, shin], (i / 3) * 4)
  }
  // from vertex to vertex the weights jump
  for (let round = 0; round < 8; round++) {
    const before = out
    out = out.map((v, i) => (i % 4 === 3 ? v : 0.5 * v + 0.5 * around(before, 4, columns, rows, Math.floor(i / 4 / W), Math.floor(i / 4) % W, i % 4)))
  }
  // the edge at the sole stays with the sole
  return out.map((v, i) => lerp(weights[i], v, smoothstep(0.06, 0.3, Math.floor(i / 4 / W) / rows)))
}

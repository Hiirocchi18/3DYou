/**
 * Trunk, arms, legs and feet of the clothes layer rolled out flat: columns run around a limb, rows along it.
 * In this form "the same height, further round the back" is a step to the side, which is how the side of the
 * clothes that a photo does not show is continued from the side it does show.
 */
import { rasterTriangles } from '@/core/raster'
import { PARTS, SEAT, TRUNK, type Shell } from '@/fit/shell'

/** Metres per cell, along and (on average) around. */
export const CELL = 0.002

export interface Roll {
  part: number
  columns: number
  rows: number
  /** Patch triangle in every cell, -1 for none, and the weights of its second and third corner. */
  triangle: Int32Array
  b1: Float32Array
  b2: Float32Array
  /** The cell itself, or for empty cells the nearest one with a triangle within three cells, -1 for none. */
  near: Int32Array
  /** Distance around the limb from column 0, in metres. Gaps such as armholes have no length. */
  arc: Float32Array
  /** Whole way round, per row. */
  girth: Float32Array
  /** Position along the limb at the first and after the last row, in metres. For trunk and legs this is the height. */
  high: number
  low: number
}

export interface Unrolled {
  /** Column and row of the three corners of every triangle on its own roll. Columns may lie outside 0..columns. */
  corners: Float32Array
  /** One roll per part. Those of missing parts are empty. */
  rolls: Roll[]
  /** From this row on the trunk is a skirt, which consists of nothing but this garment. That of a coat may be open. */
  skirt: { row: number; garment: number; coat?: boolean } | null
}

/**
 * `body` is the smooth body below the clothes and `outer` their surface, both at rest. The way around a limb is
 * measured on the outside, while its middle comes from the body, which has no folds. A skirt begins at the height
 * `from`.
 */
export function unroll({ triangles, partOf }: Shell, body: Float32Array, outer: Float32Array, skirt?: { from: number; garment: number; coat?: boolean } | null): Unrolled {
  const corners = new Float32Array(triangles.length * 2)
  const rolls = PARTS.map((_, part) => rollOf(part, triangles, partOf, body, outer, corners))
  return { corners, rolls, skirt: skirt ? { row: Math.round(rowAt(rolls[TRUNK], skirt.from)), garment: skirt.garment, coat: skirt.coat } : null }
}

/** Row at a height, for trunk, seat and legs. */
export const rowAt = ({ high, low, rows }: Pick<Roll, 'high' | 'low' | 'rows'>, height: number): number => ((high - height) / (high - low)) * rows

function rollOf(part: number, triangles: Uint32Array, partOf: Uint8Array, body: Float32Array, outer: Float32Array, corners: Float32Array): Roll {
  const mine: number[] = []
  for (let t = 0; t < partOf.length; t++) if (partOf[t] === part) mine.push(t)
  if (!mine.length) return { part, columns: 1, rows: 1, triangle: new Int32Array(1).fill(-1), b1: new Float32Array(1), b2: new Float32Array(1), near: new Int32Array(1).fill(-1), arc: new Float32Array(1), girth: new Float32Array(1), high: 1, low: 0 }
  const members = new Set<number>()
  for (const t of mine) for (let k = 0; k < 3; k++) members.add(triangles[t * 3 + k])
  const { along, front, side } = axes(part, members, body)
  const dot = (v: number, a: number[], p: Float32Array) => p[v * 3] * a[0] + p[v * 3 + 1] * a[1] + p[v * 3 + 2] * a[2]

  let low = Infinity
  let high = -Infinity
  for (const v of members) {
    const h = dot(v, along, body)
    low = Math.min(low, h)
    high = Math.max(high, h)
  }
  const rows = Math.max(2, Math.ceil((high - low) / CELL))
  // the middle of the limb, slowly changing along it
  const slots = Math.max(2, Math.ceil((high - low) / 0.02) + 1)
  const box = Array.from({ length: slots }, () => [Infinity, -Infinity, Infinity, -Infinity])
  for (const v of members) {
    const at = Math.round((dot(v, along, body) - low) / 0.02)
    const f = dot(v, front, body)
    const s = dot(v, side, body)
    for (let k = Math.max(0, at - 1); k <= Math.min(slots - 1, at + 1); k++) {
      const b = box[k]
      b[0] = Math.min(b[0], f)
      b[1] = Math.max(b[1], f)
      b[2] = Math.min(b[2], s)
      b[3] = Math.max(b[3], s)
    }
  }
  let last = box.find((b) => b[0] < b[1]) ?? [0, 0, 0, 0]
  const middle = box.map((b) => {
    if (b[0] < b[1]) last = b
    return [(last[0] + last[1]) / 2, part === TRUNK || part === SEAT ? 0 : (last[2] + last[3]) / 2]
  })
  for (let round = 0; round < 3; round++) {
    const before = middle.map((m) => m.slice())
    for (let k = 1; k < slots - 1; k++) for (let c = 0; c < 2; c++) middle[k][c] = (before[k - 1][c] + 2 * before[k][c] + before[k + 1][c]) / 4
  }

  let around = 0
  const angle = new Map<number, number>()
  const row = new Map<number, number>()
  for (const v of members) {
    // rows follow the body, so that a fold does not fold the picture
    const h = dot(v, along, body)
    const at = Math.min(slots - 1.001, Math.max(0, (h - low) / 0.02))
    const k = Math.floor(at)
    const f = dot(v, front, body) - (middle[k][0] + (at - k) * (middle[k + 1][0] - middle[k][0]))
    const s = dot(v, side, body) - (middle[k][1] + (at - k) * (middle[k + 1][1] - middle[k][1]))
    angle.set(v, Math.atan2(s, f))
    row.set(v, ((high - h) / (high - low)) * rows)
    around += Math.hypot(s, f) / members.size
  }
  const columns = 2 * Math.ceil((Math.PI * around * 1.15) / CELL)

  const flat: number[] = []
  const owner: number[] = []
  for (const t of mine) {
    const v = [0, 1, 2].map((k) => triangles[t * 3 + k])
    const first = angle.get(v[0])!
    const x = v.map((i) => {
      let a = angle.get(i)! - first
      if (a > Math.PI) a -= 2 * Math.PI
      if (a < -Math.PI) a += 2 * Math.PI
      return ((first + a) / (2 * Math.PI) + 0.5) * columns
    })
    const y = v.map((i) => row.get(i)!)
    for (let k = 0; k < 3; k++) {
      corners[(t * 3 + k) * 2] = x[k]
      corners[(t * 3 + k) * 2 + 1] = y[k]
    }
    for (const shift of [0, -columns, columns]) {
      if (shift && !(Math.min(...x) + shift < columns && Math.max(...x) + shift > 0)) continue
      if (shift === 0 || Math.min(...x) < 0 || Math.max(...x) > columns) {
        flat.push(x[0] + shift, y[0], x[1] + shift, y[1], x[2] + shift, y[2])
        owner.push(t)
      }
    }
  }
  const cells = columns * rows
  const triangle = new Int32Array(cells).fill(-1)
  const b1 = new Float32Array(cells)
  const b2 = new Float32Array(cells)
  rasterTriangles(flat, 2, Uint32Array.from({ length: flat.length / 2 }, (_, i) => i), columns, rows, (i, t, _, u, w) => {
    triangle[i] = owner[t]
    b1[i] = u
    b2[i] = w
  })

  const near = nearest(triangle, columns, rows)

  // steps between neighbouring cells across the limb, evened out so that folds do not count
  const arc = new Float32Array(cells)
  const girth = new Float32Array(rows)
  const place = (i: number, out: number[]) => {
    const t = triangle[i]
    const [a, b, c] = [triangles[t * 3], triangles[t * 3 + 1], triangles[t * 3 + 2]]
    for (let k = 0; k < 3; k++) out[k] = (1 - b1[i] - b2[i]) * outer[a * 3 + k] + b1[i] * outer[b * 3 + k] + b2[i] * outer[c * 3 + k]
  }
  const here = [0, 0, 0]
  const next = [0, 0, 0]
  const steps = new Float32Array(columns)
  const calm = new Float32Array(columns)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const i = r * columns + c
      const j = r * columns + ((c + 1) % columns)
      steps[c] = 0
      if (triangle[i] < 0 || triangle[j] < 0) continue
      place(i, here)
      place(j, next)
      const d = [next[0] - here[0], next[1] - here[1], next[2] - here[2]]
      steps[c] = Math.min(4 * CELL, Math.hypot(d[0] * front[0] + d[1] * front[1] + d[2] * front[2], d[0] * side[0] + d[1] * side[1] + d[2] * side[2]))
    }
    for (let c = 0; c < columns; c++) {
      if (triangle[r * columns + c] < 0) {
        calm[c] = 0
        continue
      }
      let sum = 0
      let n = 0
      for (let k = -5; k <= 5; k++) {
        const j = (c + k + columns) % columns
        if (triangle[r * columns + j] < 0) continue
        sum += steps[j]
        n++
      }
      calm[c] = sum / n
    }
    let way = 0
    for (let c = 0; c < columns; c++) {
      arc[r * columns + c] = way
      way += calm[c]
    }
    girth[r] = way
  }
  return { part, columns, rows, triangle, b1, b2, near, arc, girth, high, low }
}

/** Column and row of a place on a roll as the index of its cell, or of the nearest one that has cloth. */
export function cellAt({ columns, rows, near }: Roll, c: number, r: number): number {
  const i = Math.min(rows - 1, Math.max(0, Math.floor(r))) * columns + (((Math.floor(c) % columns) + columns) % columns)
  return near[i] < 0 ? i : near[i]
}

function nearest(triangle: Int32Array, columns: number, rows: number): Int32Array {
  const near = Int32Array.from(triangle, (t, i) => (t < 0 ? -1 : i))
  for (let round = 0; round < 3; round++) {
    const before = near.slice()
    for (let i = 0; i < near.length; i++) {
      if (before[i] >= 0) continue
      const c = i % columns
      const row = i - c
      for (const j of [i - columns, i + columns, row + ((c + 1) % columns), row + ((c + columns - 1) % columns)])
        if (j >= 0 && j < columns * rows && before[j] >= 0) near[i] = before[j]
    }
  }
  return near
}

/** Directions along a limb (towards row 0), to its front (column in the middle) and to its side. */
function axes(part: number, members: Set<number>, body: Float32Array): { along: number[]; front: number[]; side: number[] } {
  if (part < 1 || part === 3 || part === 4 || part === SEAT) return { along: [0, 1, 0], front: [0, 0, 1], side: [1, 0, 0] }
  // toes first, seen from above
  if (part > 4) return { along: [0, 0, 1], front: [0, 1, 0], side: [1, 0, 0] }
  // from the hand to the shoulder: the line between the outer and the inner end
  const list = [...members].sort((a, b) => Math.abs(body[a * 3]) - Math.abs(body[b * 3]))
  const tenth = Math.ceil(list.length / 12)
  const mean = (part2: number[]) => [0, 1, 2].map((c) => part2.reduce((s, v) => s + body[v * 3 + c], 0) / part2.length)
  const inner = mean(list.slice(0, tenth))
  const tip = mean(list.slice(-tenth))
  const d = inner.map((v, c) => v - tip[c])
  const l = Math.hypot(...d)
  const along = d.map((v) => v / l)
  const f = [-along[2] * along[0], -along[2] * along[1], 1 - along[2] * along[2]]
  const fl = Math.hypot(...f)
  const front = f.map((v) => v / fl)
  const side = [along[1] * front[2] - along[2] * front[1], along[2] * front[0] - along[0] * front[2], along[0] * front[1] - along[1] * front[0]]
  return { along, front, side }
}

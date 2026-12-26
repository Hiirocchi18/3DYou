/**
 * Hair that covers an ear lies on its rim. The rim is a few millimetres thin, too thin for the grid of distances to the body, so hair
 * sank into the ear and the rim came through it as an oval of skin. Here the ears are kept as they look from the side, with the
 * hollow in them filled, and what runs over them is lifted onto that.
 */
import type { Scalp } from './scalp'
import { POINTS } from './strands'

/** Metres of a cell, the widest hollow that hair spans divided by two, and the room between rim and hair. */
const CELL = 0.0015
const HOLLOW = 0.009
const ROOM = 0.002
/** Room that a rim needs beside it, in metres. */
const AROUND = 0.003
/** Share of a lift that the next point of a strand goes along with. */
const ALONG = 0.8

interface Ear {
  side: 1 | -1
  low: number
  back: number
  rows: number
  columns: number
  /** Metres from the middle of the head to the outside of the ear, 0 beside it. */
  skin: Float32Array
  /** The same for hair that lies on it. */
  goal: Float32Array
}

export function earsOf({ triangles, ears }: Scalp, rest: ArrayLike<number>): Ear[] {
  const own: number[][] = [[], []]
  for (let t = 0; t < triangles.length; t += 3) if (ears[triangles[t]] && ears[triangles[t + 1]] && ears[triangles[t + 2]]) own[rest[triangles[t] * 3] > 0 ? 0 : 1].push(triangles[t], triangles[t + 1], triangles[t + 2])
  return own.filter((list) => list.length > 0).map((list, k): Ear => {
    const side = k || rest[list[0] * 3] < 0 ? -1 : 1
    let [low, high, back, front] = [Infinity, -Infinity, Infinity, -Infinity]
    for (const v of list) {
      low = Math.min(low, rest[v * 3 + 1])
      high = Math.max(high, rest[v * 3 + 1])
      back = Math.min(back, rest[v * 3 + 2])
      front = Math.max(front, rest[v * 3 + 2])
    }
    low -= HOLLOW + AROUND
    back -= HOLLOW + AROUND
    const [rows, columns] = [Math.ceil((high + HOLLOW + AROUND - low) / CELL) + 1, Math.ceil((front + HOLLOW + AROUND - back) / CELL) + 1]
    const skin = new Float32Array(rows * columns)
    for (let t = 0; t < list.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((i) => [(rest[list[t + i] * 3 + 2] - back) / CELL, (rest[list[t + i] * 3 + 1] - low) / CELL, Math.abs(rest[list[t + i] * 3])])
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
      if (Math.abs(area) < 1e-9) continue
      for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y <= Math.min(rows - 1, Math.max(a[1], b[1], c[1])); y++)
        for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(columns - 1, Math.max(a[0], b[0], c[0])); x++) {
          const u = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area
          const v = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area
          if (u < -0.01 || v < -0.01 || u + v > 1.01) continue
          skin[y * columns + x] = Math.max(skin[y * columns + x], u * a[2] + v * b[2] + (1 - u - v) * c[2])
        }
    }
    const filled = around(around(skin, rows, columns, HOLLOW, 1), rows, columns, HOLLOW, -1)
    return { side, low, back, rows, columns, skin, goal: around(filled.map((v, i) => Math.max(v, skin[i])), rows, columns, AROUND, 1) }
  })
}

/** Largest (1) or smallest (-1) value within `reach` metres. */
function around(from: Float32Array, rows: number, columns: number, reach: number, way: 1 | -1): Float32Array {
  const r = Math.round(reach / CELL)
  const out = from.slice()
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      let best = from[y * columns + x]
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue
          const [u, v] = [x + dx, y + dy]
          const value = u < 0 || v < 0 || u >= columns || v >= rows ? 0 : from[v * columns + u]
          if (value * way > best * way) best = value
        }
      out[y * columns + x] = best
    }
  return out
}

/** Lifts the strands (at rest) that run over an ear onto it. Those behind it stay there. */
export function overEars(positions: Float32Array, ears: readonly Ear[]): void {
  const lift = new Float32Array(POINTS)
  for (let o = 0; o < positions.length; o += POINTS * 3)
    for (const { side, low, back, rows, columns, skin, goal } of ears) {
      let any = false
      lift.fill(0)
      for (let i = 1; i < POINTS; i++) {
        const a = o + i * 3
        const [x, y] = [Math.round((positions[a + 2] - back) / CELL), Math.round((positions[a + 1] - low) / CELL)]
        if (x < 0 || y < 0 || x >= columns || y >= rows) continue
        const out = positions[a] * side
        const at = y * columns + x
        // behind the ear, or on the skin of the head beside it
        if (!skin[at] || out < skin[at] - ROOM) continue
        lift[i] = Math.max(0, goal[at] + ROOM - out)
        if (lift[i]) any = true
      }
      if (!any) continue
      for (let i = 2; i < POINTS; i++) lift[i] = Math.max(lift[i], lift[i - 1] * ALONG)
      for (let i = POINTS - 2; i > 0; i--) lift[i] = Math.max(lift[i], lift[i + 1] * ALONG)
      for (let i = 1; i < POINTS; i++) positions[o + i * 3] += side * lift[i]
    }
}

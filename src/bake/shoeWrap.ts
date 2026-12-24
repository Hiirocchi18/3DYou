/** Lays the upper of an open shoe on the foot: straps touch the skin, while closed shoes keep their own shape. */
import { closestOnTriangle, vertexNormals } from '@/core/mesh'
import { lerp, smoothstep } from '@/core/linalg'

/** Leather above the skin, a little more than clothes keep from it anyway. */
const ABOVE = 0.003
/** Share of the rows over which the leather comes in from the edge of the sole. */
const RISE = 0.16

/** Moves the points of a sheet that runs around the foot. `body` and the sheet are both at rest. */
export function wrap(sheet: Float32Array, columns: number, rows: number, body: ArrayLike<number>, faces: ArrayLike<number>): void {
  const W = columns + 1
  const [low, high] = [[0, 0, 0], [0, 0, 0]].map((_, end) => [0, 1, 2].map((k) => {
    let v = end ? -Infinity : Infinity
    for (let i = k; i < sheet.length; i += 3) v = end ? Math.max(v, sheet[i]) : Math.min(v, sheet[i])
    return v + (end ? 0.03 : -0.03)
  }))
  const place = new Map<number, number>()
  const own: number[] = []
  const mine: number[] = []
  const near = (v: number) => [0, 1, 2].every((k) => body[v * 3 + k] > low[k] && body[v * 3 + k] < high[k])
  for (let t = 0; t < faces.length; t += 3) {
    if (!near(faces[t]) || !near(faces[t + 1]) || !near(faces[t + 2])) continue
    for (let k = 0; k < 3; k++) {
      const v = faces[t + k]
      if (!place.has(v)) {
        place.set(v, own.length / 3)
        own.push(body[v * 3], body[v * 3 + 1], body[v * 3 + 2])
      }
      mine.push(place.get(v)!)
    }
  }
  if (!mine.length) return
  const p = Float32Array.from(own)
  const n = vertexNormals(p, mine)
  const at: number[][] = Array.from({ length: p.length / 3 }, () => [])
  mine.forEach((v, i) => at[v].push(i - (i % 3)))
  const bary = [0, 0, 0]
  for (let r = 1; r <= rows; r++)
    for (let c = 0; c <= columns; c++) {
      const o = (r * W + c) * 3
      const [x, y, z] = [sheet[o], sheet[o + 1], sheet[o + 2]]
      let [vertex, least] = [0, Infinity]
      for (let i = 0; i < p.length; i += 3) {
        const d = (p[i] - x) ** 2 + (p[i + 1] - y) ** 2 + (p[i + 2] - z) ** 2
        if (d < least) [vertex, least] = [i / 3, d]
      }
      least = Infinity
      const to = [x, y, z]
      for (const t of at[vertex]) {
        const [a, b, e] = [mine[t] * 3, mine[t + 1] * 3, mine[t + 2] * 3]
        const d = closestOnTriangle(x, y, z, p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[e], p[e + 1], p[e + 2], bary)
        if (d >= least) continue
        least = d
        for (let k = 0; k < 3; k++) to[k] = bary[0] * (p[a + k] + ABOVE * n[a + k]) + bary[1] * (p[b + k] + ABOVE * n[b + k]) + bary[2] * (p[e + k] + ABOVE * n[e + k])
      }
      const share = smoothstep(0, RISE, r / rows)
      for (let k = 0; k < 3; k++) sheet[o + k] = lerp(sheet[o + k], to[k], share)
    }
  // leather spans the gaps between toes
  for (let round = 0; round < 6; round++) {
    const before = sheet.slice()
    for (let r = 1; r <= rows; r++)
      for (let c = 0; c <= columns; c++) {
        const [left, right] = [c > 0 ? c - 1 : columns - 1, c < columns ? c + 1 : 1]
        for (let k = 0; k < 3; k++) {
          const get = (row: number, column: number) => before[(row * W + column) * 3 + k]
          const across = (get(r, left) + get(r, right)) / 2
          sheet[(r * W + c) * 3 + k] = 0.5 * get(r, c) + 0.5 * (r === rows ? across : (across + (get(r - 1, c) + get(r + 1, c)) / 2) / 2)
        }
      }
  }
}

/**
 * The surface of one garment around its edge. On the shell of all clothes the cloth drops to the skin, or to the garment below,
 * within one triangle, and this step zigzags along the mesh. Cut out of it, a neckline or a hem is as ragged as the mesh is
 * coarse. So every garment goes on beyond its edge at the height that it has beside it, and is cut out of that even sheet.
 */
import { edgesOfShell, normalsOf, type Shell } from '@/fit/shell'
import type { Look } from './look'
import { cellAt, type Unrolled } from './unroll'

/** Rings of points beyond the edge that get a new height. The cut needs those of the triangles that it crosses. */
const RINGS = 3
/** Rounds in which the new heights are evened out. */
const CALM = 3

/** The points of the shell where a garment lies, seen, made up or below another one. `covers` tells it for the cells of every roll. */
export function coveredBy({ count, partOf, triangles }: Shell, { corners }: Unrolled, looks: Look[], covers: Uint8Array[]): Uint8Array {
  const on = new Uint8Array(count)
  for (let i = 0; i < triangles.length; i++) {
    const part = partOf[(i / 3) | 0]
    if (covers[part][cellAt(looks[part].roll, corners[i * 2], corners[i * 2 + 1])]) on[triangles[i]] = 1
  }
  return on
}

/** `shape` with the garment that lies at the points `on` going on beyond its edge. */
export function sheetOf(shell: Shell, body: Float32Array, shape: Float32Array, on: Uint8Array): Float32Array {
  const { start, list } = edgesOfShell(shell, shape)
  const up = normalsOf(shell, body)
  const off = shape.map((x, i) => x - body[i])
  const known = Uint8Array.from(on)
  const moved: number[] = []
  /** Mean height of the neighbours that `counts` lets in. */
  const beside = (v: number, counts: (n: number) => boolean): [number, number, number] | null => {
    const sum: [number, number, number] = [0, 0, 0]
    let n = 0
    for (let e = start[v]; e < start[v + 1]; e++) {
      if (!counts(list[e])) continue
      for (let c = 0; c < 3; c++) sum[c] += off[list[e] * 3 + c]
      n++
    }
    return n ? [sum[0] / n, sum[1] / n, sum[2] / n] : null
  }
  const rim = Uint8Array.from(on, (yes, v) => {
    if (yes) for (let e = start[v]; e < start[v + 1]; e++) if (!on[list[e]]) return 1
    return 0
  })
  let front: number[] = []
  // the last points of the cloth may have dropped already: they lie no lower than the cloth beside them
  const lifted: [number, [number, number, number]][] = []
  for (let v = 0; v < rim.length; v++) {
    if (!rim[v]) continue
    front.push(v)
    const near = beside(v, (n) => on[n] > 0 && !rim[n])
    if (near && near.reduce((s, x, c) => s + (x - off[v * 3 + c]) * up[v * 3 + c], 0) > 0) lifted.push([v, near])
  }
  for (const [v, near] of lifted) off.set(near, v * 3)
  moved.push(...front)
  for (let ring = 0; ring < RINGS; ring++) {
    const next = new Map<number, [number, number, number]>()
    for (const v of front)
      for (let e = start[v]; e < start[v + 1]; e++) {
        const n = list[e]
        if (known[n] || next.has(n)) continue
        const near = beside(n, (m) => known[m] > 0)
        if (near) next.set(n, near)
      }
    front = [...next.keys()]
    for (const [v, near] of next) {
      off.set(near, v * 3)
      known[v] = 1
    }
    moved.push(...front)
  }
  for (let round = 0; round < CALM; round++) {
    const even = moved.map((v) => beside(v, (n) => known[n] > 0))
    moved.forEach((v, i) => {
      const near = even[i]
      if (near) for (let c = 0; c < 3; c++) off[v * 3 + c] += (near[c] - off[v * 3 + c]) / 2
    })
  }
  const out = shape.slice()
  for (const v of moved) for (let c = 0; c < 3; c++) out[v * 3 + c] = body[v * 3 + c] + off[v * 3 + c]
  return out
}

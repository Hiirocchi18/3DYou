/** The resting shape of the clothes: folds that run on around the back, sleeves that stay slim. */
import { smoothstep } from '@/core/linalg'
import { edgesOfShell, isArm, normalsOf } from '@/fit/shell'
import type { Back } from './back'
import type { ClothesBake } from './clothes'
import { blur } from './look'
import type { Fill } from './quilt'
import { cellAt } from './unroll'

/** Share of the folds of the visible side that the hidden one repeats, evened out: many steep ones look like dents. */
const FOREIGN = 0.4

/** Lets the folds run on around the back: what the photo does not show gets the relief of the places it copies. */
export function closed({ shell, unrolled, looks, outer }: ClothesBake, backs: Back[], fills: Fill[]): Float32Array {
  const edges = edgesOfShell(shell, outer)
  const smooth = taubin(outer, edges, 40)
  const normals = normalsOf(shell, smooth)
  const relief = Float32Array.from({ length: shell.count }, (_, v) => {
    let d = 0
    for (let c = 0; c < 3; c++) d += (outer[v * 3 + c] - smooth[v * 3 + c]) * normals[v * 3 + c]
    return Math.min(0.015, Math.max(-0.015, d))
  })
  const T = shell.triangles
  const maps = looks.map(({ roll }) =>
    roll.triangle.length
      ? Float32Array.from(roll.triangle, (t, i) => (t < 0 ? 0 : (1 - roll.b1[i] - roll.b2[i]) * relief[T[t * 3]] + roll.b1[i] * relief[T[t * 3 + 1]] + roll.b2[i] * relief[T[t * 3 + 2]]))
      : new Float32Array(0),
  )
  const seenMaps = looks.map((l) => blur(Float32Array.from(l.known), l.roll.columns, l.roll.rows, 2))
  const seen = new Float32Array(shell.count).fill(-1)
  let copied = new Float32Array(shell.count)
  for (let t = 0; t < shell.partOf.length; t++)
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k]
      if (seen[v] >= 0) continue
      const part = shell.partOf[t]
      const { roll } = looks[part]
      const i = cellAt(roll, unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1])
      seen[v] = smoothstep(0.3, 0.7, seenMaps[part][i])
      const fill = fills[part]
      if (fill.share[i] < 0 || backs[part].label[i] < 0) continue
      const from = fill.other[i] ? fill.other[i] - 1 : part
      const at = (c: number, r: number) => maps[from][r * looks[from].roll.columns + c]
      copied[v] = FOREIGN * (at(fill.c1[i], fill.r1[i]) * fill.share[i] + (fill.share[i] < 1 ? at(fill.c2[i], fill.r2[i]) * (1 - fill.share[i]) : 0))
    }
  for (let round = 0; round < 40; round++) {
    const next = copied.slice()
    for (let v = 0; v < shell.count; v++) {
      let sum = 0
      for (let e = edges.start[v]; e < edges.start[v + 1]; e++) sum += copied[edges.list[e]]
      next[v] = 0.5 * copied[v] + (0.5 * sum) / (edges.start[v + 1] - edges.start[v])
    }
    copied = next
  }
  return outer.map((x, i) => {
    const v = (i / 3) | 0
    const s = Math.max(0, seen[v])
    return x * s + (smooth[i] + normals[i] * copied[v]) * (1 - s)
  })
}

/** How far sleeves can stand off, in metres. */
const SLEEVE = 0.045

/** Cloth that hangs from a bent elbow in the photo must not turn into a sack when the arm is straight. */
export function slim({ shell, body, outer }: ClothesBake): Float32Array {
  const arm = new Uint8Array(shell.count)
  for (let t = 0; t < shell.partOf.length; t++) if (isArm(shell.partOf[t])) for (let k = 0; k < 3; k++) arm[shell.triangles[t * 3 + k]] = 1
  const out = outer.slice()
  for (let v = 0; v < shell.count; v++) {
    if (!arm[v]) continue
    const d = [0, 1, 2].map((c) => outer[v * 3 + c] - body[v * 3 + c])
    const l = Math.hypot(d[0], d[1], d[2])
    if (l < 1e-5) continue
    const k = (SLEEVE * Math.tanh(l / SLEEVE)) / l
    for (let c = 0; c < 3; c++) out[v * 3 + c] = body[v * 3 + c] + d[c] * k
  }
  return out
}

/** Smoothing that keeps the volume. */
function taubin(points: Float32Array, { start, list }: { start: ArrayLike<number>; list: ArrayLike<number> }, rounds: number): Float32Array {
  let now = points.slice()
  let next = points.slice()
  for (let round = 0; round < rounds * 2; round++) {
    const amount = round % 2 ? -0.62 : 0.6
    for (let v = 0; v < points.length / 3; v++) {
      const count = start[v + 1] - start[v]
      if (!count) continue
      let x = 0
      let y = 0
      let z = 0
      for (let e = start[v]; e < start[v + 1]; e++) {
        const o = list[e] * 3
        x += now[o]
        y += now[o + 1]
        z += now[o + 2]
      }
      next[v * 3] = now[v * 3] + amount * (x / count - now[v * 3])
      next[v * 3 + 1] = now[v * 3 + 1] + amount * (y / count - now[v * 3 + 1])
      next[v * 3 + 2] = now[v * 3 + 2] + amount * (z / count - now[v * 3 + 2])
    }
    ;[now, next] = [next, now]
  }
  return now
}


/** Trousers run smoothly from the hips into the legs, also where a bag, a hand or the edge of the photo hides the place. */
import { edgesOfShell, isLeg, TRUNK } from '@/fit/shell'
import type { ClothesBake } from './clothes'
import { cellAt } from './unroll'

/** The most that cloth may come away from the body per metre along it, and the rows of the legs that belong to the hips. */
const STEEP = 0.22
const ROWS = 45
/** What folds may add to that in metres, rounds of evening out before the slope is measured, and rounds in which it is limited. */
const FOLD = 0.003
const CALM = 2
const SPREAD = 60

/** Takes ledges off the trousers around the hips: what stands off more than its surroundings allow comes in. `lower` tells trousers per cell. */
export function withoutLedges({ shell, unrolled, looks, body }: Pick<ClothesBake, 'shell' | 'unrolled' | 'looks' | 'body'>, outer: Float32Array, lower: (part: number, cell: number) => boolean): Float32Array {
  const hips = new Uint8Array(shell.count)
  for (let t = 0; t < shell.partOf.length; t++) {
    const part = shell.partOf[t]
    if (part !== TRUNK && !isLeg(part)) continue
    const { roll } = looks[part]
    if (!roll.rows) continue
    for (let k = 0; k < 3; k++) {
      const [c, r] = [unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1]]
      if ((part === TRUNK || r < ROWS) && lower(part, cellAt(roll, c, r))) hips[shell.triangles[t * 3 + k]] = 1
    }
  }
  if (!hips.includes(1)) return outer
  const { start, list } = edgesOfShell(shell, body)
  const apart = (p: ArrayLike<number>, a: number, q: ArrayLike<number>, b: number) => Math.hypot(p[a * 3] - q[b * 3], p[a * 3 + 1] - q[b * 3 + 1], p[a * 3 + 2] - q[b * 3 + 2])
  const off = Float32Array.from(hips, (_, v) => apart(outer, v, body, v))
  let calm = off
  const relax = (rounds: number, step: (v: number, from: Float32Array) => number) => {
    for (let round = 0; round < rounds; round++) {
      const from = calm
      calm = Float32Array.from(from, (l, v) => (hips[v] ? step(v, from) : l))
    }
  }
  relax(CALM, (v, from) => {
    let [sum, n] = [from[v], 1]
    for (let e = start[v]; e < start[v + 1]; e++) if (hips[list[e]]) [sum, n] = [sum + from[list[e]], n + 1]
    return sum / n
  })
  relax(SPREAD, (v, from) => {
    let least = from[v]
    for (let e = start[v]; e < start[v + 1]; e++) if (hips[list[e]]) least = Math.min(least, from[list[e]] + STEEP * apart(body, v, body, list[e]))
    return least
  })
  const out = outer.slice()
  hips.forEach((hip, v) => {
    if (!hip || off[v] <= calm[v] + FOLD) return
    const keep = (calm[v] + FOLD) / off[v]
    for (let c = 0; c < 3; c++) out[v * 3 + c] = body[v * 3 + c] + (outer[v * 3 + c] - body[v * 3 + c]) * keep
  })
  return out
}

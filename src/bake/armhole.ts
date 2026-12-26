/**
 * The edge of a top where it runs over the seam between trunk and arm. Both are rolled out on their own, and on the
 * shoulder a cell of the one is far longer than one of the other, so an edge that crosses the seam comes out as a
 * staircase with thorns. Near the seam it is therefore told per point of the mesh and evened out over the surface itself.
 */
import { edgesOfShell, isArm, TRUNK } from '@/fit/shell'
import type { ClothesBake } from './clothes'
import type { Cut } from './cuts'
import { cellAt } from './unroll'

/** Rings of points beside the seam in which the evened edge counts less and less, and rounds of evening out. */
const RINGS = 9
const ROUNDS = 14
/** From how far inside to how far outside there has to be an edge at all. */
const CROSSES = [0.4, 0.6]

/** How far inside each point of the shell lies (a half on the edge), and how much that counts beside the picture's own edge. */
export interface Armhole {
  inside: Float32Array
  sure: Float32Array
}

export function armholes({ shell, unrolled, looks, body }: Pick<ClothesBake, 'shell' | 'unrolled' | 'looks' | 'body'>, cuts: Pick<Cut, 'mask'>[]): Armhole | null {
  const { count, triangles, partOf } = shell
  const sum = new Float32Array(count)
  const some = new Uint8Array(count)
  const on = new Uint8Array(count)
  for (let t = 0; t < partOf.length; t++) {
    const part = partOf[t]
    if (part !== TRUNK && !isArm(part)) continue
    const { mask } = cuts[part]
    if (mask.length < 2) continue
    for (let k = 0; k < 3; k++) {
      const v = triangles[t * 3 + k]
      sum[v] += mask[cellAt(looks[part].roll, unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1])]
      some[v]++
      on[v] |= part === TRUNK ? 1 : 2
    }
  }
  const { start, list } = edgesOfShell(shell, body)
  const ring = Uint8Array.from(on, (o) => (o === 3 ? 1 : 0))
  let front = Array.from(ring.keys()).filter((v) => ring[v])
  const zone = front.slice()
  for (let step = 2; step <= RINGS; step++) {
    const next: number[] = []
    for (const v of front)
      for (let e = start[v]; e < start[v + 1]; e++) {
        const o = list[e]
        if (ring[o] || !some[o]) continue
        ring[o] = step
        next.push(o)
      }
    zone.push(...next)
    front = next
  }
  let inside = sum.map((s, v) => (some[v] ? s / some[v] : 0))
  if (!zone.some((v) => inside[v] < CROSSES[0]) || !zone.some((v) => inside[v] > CROSSES[1])) return null
  for (let round = 0; round < ROUNDS; round++) {
    const next = inside.slice()
    for (const v of zone) {
      let [total, n] = [0, 0]
      for (let e = start[v]; e < start[v + 1]; e++) {
        if (!some[list[e]]) continue
        total += inside[list[e]]
        n++
      }
      if (n && ring[v] < RINGS) next[v] = (inside[v] + total / n) / 2
    }
    inside = next
  }
  return { inside, sure: Float32Array.from(ring, (r) => (r ? Math.min(1, (1.6 * (RINGS - r)) / RINGS) : 0)) }
}

/**
 * The edge of a top where it runs over the seam between trunk and arm. Both are rolled out on their own, and on the
 * shoulder a cell of the one is far longer than one of the other, so an edge that crosses the seam comes out as a
 * staircase with thorns. Near the seam it is therefore told per point of the mesh and evened out over the surface itself.
 */
import { ARM_L, ARM_R, edgesOfShell, isArm, TRUNK } from '@/fit/shell'
import type { ClothesBake } from './clothes'
import type { Cut } from './cuts'
import { RAMP } from './edge'
import { CELL, cellAt } from './unroll'

/** Rings of points beside the seam in which the evened edge counts less and less, and rounds of evening out. */
const RINGS = 9
const ROUNDS = 8
/** Metres on both sides of the edge over which it is told, as in the maps. */
const SOFT = RAMP * CELL

/** How far inside each point of the shell lies (a half on the edge), and how much that counts beside the picture's own edge. */
export interface Armhole {
  inside: Float32Array
  sure: Float32Array
}

export function armholes({ shell, unrolled, looks, body }: Pick<ClothesBake, 'shell' | 'unrolled' | 'looks' | 'body'>, cuts: Pick<Cut, 'mask'>[]): Armhole | null {
  const { count, triangles, partOf } = shell
  // the trunk and the arm beside a point tell on their own whether it is cloth
  const [trunk, arm] = [new Float32Array(count).fill(-1), new Float32Array(count).fill(-1)]
  for (let t = 0; t < partOf.length; t++) {
    const part = partOf[t]
    if (part !== TRUNK && !isArm(part)) continue
    const { mask } = cuts[part]
    if (mask.length < 2) continue
    for (let k = 0; k < 3; k++) {
      const v = triangles[t * 3 + k]
      const i = cellAt(looks[part].roll, unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1])
      const side = part === TRUNK ? trunk : arm
      side[v] = Math.max(side[v], mask[i])
    }
  }
  const { start, list } = edgesOfShell(shell, body)
  const some = (v: number) => trunk[v] >= 0 || arm[v] >= 0
  const ring = Uint8Array.from(trunk, (m, v) => (m >= 0 && arm[v] >= 0 ? 1 : 0))
  let front = Array.from(ring.keys()).filter((v) => ring[v])
  const zone = front.slice()
  for (let step = 2; step <= RINGS; step++) {
    const next: number[] = []
    for (const v of front)
      for (let e = start[v]; e < start[v + 1]; e++) {
        const o = list[e]
        if (ring[o] || !some(o)) continue
        ring[o] = step
        next.push(o)
      }
    zone.push(...next)
    front = next
  }
  // the edge as points in space, between two cells of a roll or on the seam itself, where cloth ends with the trunk
  const ends: number[] = []
  for (const part of [TRUNK, ARM_L, ARM_R]) {
    const { mask } = cuts[part]
    const { columns: W, rows: H, triangle, b1, b2 } = looks[part].roll
    if (mask.length < 2) continue
    const open = (i: number) => triangle[i] >= 0 && ring[triangles[triangle[i] * 3]] > 0
    const place = (i: number, k: number) => {
      const [a, b, c] = [0, 1, 2].map((n) => body[triangles[triangle[i] * 3 + n] * 3 + k])
      return a + (b - a) * b1[i] + (c - a) * b2[i]
    }
    for (let i = 0; i < W * H; i++) {
      if (!open(i)) continue
      for (const j of [i - (i % W) + ((i + 1) % W), i + W]) {
        if (j >= W * H || mask[i] >= 0.5 === mask[j] >= 0.5 || !open(j)) continue
        const t = (0.5 - mask[i]) / (mask[j] - mask[i])
        for (let k = 0; k < 3; k++) ends.push(place(i, k) * (1 - t) + place(j, k) * t)
      }
    }
  }
  const splits = (v: number) => ring[v] === 1 && trunk[v] >= 0.5 !== arm[v] >= 0.5
  for (const v of zone) if (splits(v)) ends.push(body[v * 3], body[v * 3 + 1], body[v * 3 + 2])
  if (!ends.length) return null
  let inside = new Float32Array(count)
  for (const v of zone) {
    let near = SOFT * SOFT
    for (let e = 0; e < ends.length; e += 3) near = Math.min(near, (ends[e] - body[v * 3]) ** 2 + (ends[e + 1] - body[v * 3 + 1]) ** 2 + (ends[e + 2] - body[v * 3 + 2]) ** 2)
    inside[v] = splits(v) ? 0.5 : 0.5 + ((Math.max(trunk[v], arm[v]) >= 0.5 ? 1 : -1) * Math.sqrt(near)) / (2 * SOFT)
  }
  // evened out along the edge only: with its neighbours across it a strap would get thinner with every round
  const ways = zone.map((v) => {
    const beside = Array.from(list.subarray(start[v], start[v + 1])).filter((o) => ring[o])
    return beside.map((o) => {
      const d = [0, 1, 2].map((k) => body[o * 3 + k] - body[v * 3 + k])
      const long = Math.hypot(...d) || 1
      return { o, x: d[0] / long, y: d[1] / long, z: d[2] / long, long }
    })
  })
  for (let round = 0; round < ROUNDS; round++) {
    const next = inside.slice()
    zone.forEach((v, n) => {
      if (ring[v] === RINGS) return
      let [x, y, z] = [0, 0, 0]
      for (const w of ways[n]) {
        const rise = (inside[w.o] - inside[v]) / w.long
        x += rise * w.x
        y += rise * w.y
        z += rise * w.z
      }
      const steep = Math.hypot(x, y, z) || 1
      let [total, all] = [0, 0]
      for (const w of ways[n]) {
        const along = 1 - ((x * w.x + y * w.y + z * w.z) / steep) ** 2
        total += inside[w.o] * along
        all += along
      }
      if (all > 0) next[v] = (inside[v] + total / all) / 2
    })
    inside = next
  }
  return { inside, sure: Float32Array.from(ring, (r) => (r ? Math.min(1, (1.6 * (RINGS - r)) / RINGS) : 0)) }
}

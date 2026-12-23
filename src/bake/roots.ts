/**
 * Where the hair of a person grows, for the skin below it. The photo shows how hair begins: fine, sparse, with skin
 * between it. No strands do that as well, so the first centimetre of it stays a picture on the skin, and strands take over
 * from there. The alpha of the skin map tells it to the material: 1 is skin, down to a half lies the hair of the picture,
 * and down to 0 the scalp under dense strands.
 */
import type { Strands } from '@/avatar/types'
import { SKIN_VERTS } from '@/body/BodyModel'
import { smoothstep } from '@/core/linalg'

/** Metres around a vertex in which roots are counted, and the share of the usual count from which on hair grows there. */
const REACH = 0.009
const FEW = 0.06

/** Metres behind the hairline that the picture reaches, and where the strands have taken over completely. */
export const RIM = 0.008
export const DEEP = 0.014

/** How many metres each skin vertex lies behind the hairline; 0 on bare skin. `rest` is the body at rest, like the strands. */
export function behindHairline(rest: Float32Array, hair: Strands | null): Float32Array {
  const out = new Float32Array(SKIN_VERTS)
  if (!hair?.count) return out
  const { count, points, positions } = hair
  const cells = new Map<number, number[]>()
  const cell = (x: number, y: number, z: number) => (Math.floor(x / REACH) + 512) * 1048576 + (Math.floor(y / REACH) + 64) * 1024 + Math.floor(z / REACH) + 512
  let low = Infinity
  for (let s = 0; s < count; s++) {
    const o = s * points * 3
    low = Math.min(low, positions[o + 1])
    const key = cell(positions[o], positions[o + 1], positions[o + 2])
    const list = cells.get(key)
    if (list) list.push(o)
    else cells.set(key, [o])
  }
  const head: number[] = []
  const around = new Float32Array(SKIN_VERTS)
  for (let v = 0; v < SKIN_VERTS; v++) {
    const [x, y, z] = [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]]
    if (y < low - 0.06) continue
    head.push(v)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++)
          for (const o of cells.get(cell(x + i * REACH, y + j * REACH, z + k * REACH)) ?? []) {
            const d = ((positions[o] - x) ** 2 + (positions[o + 1] - y) ** 2 + (positions[o + 2] - z) ** 2) / REACH ** 2
            if (d < 1) around[v] += (1 - d) ** 2
          }
  }
  const some = head.map((v) => around[v]).filter((v) => v > 0).sort((a, b) => a - b)
  if (!some.length) return out
  const least = some[Math.floor(some.length * 0.6)] * FEW
  const bare = head.filter((v) => around[v] < least)
  for (const v of head) {
    if (around[v] < least) continue
    let near = 1
    for (const b of bare) near = Math.min(near, (rest[b * 3] - rest[v * 3]) ** 2 + (rest[b * 3 + 1] - rest[v * 3 + 1]) ** 2 + (rest[b * 3 + 2] - rest[v * 3 + 2]) ** 2)
    out[v] = Math.min(0.05, Math.sqrt(near))
  }
  return out
}

/** 1 wherever hair grows at all, however sparse it is there. The hairline lies somewhere between two vertices. */
export const grows = (behind: number) => smoothstep(0, 0.0035, behind)
/** How much of the scalp dense strands cover. */
export const covers = (behind: number) => smoothstep(0.004, 0.02, behind)

/** Alpha of the skin map for hair in the picture and for the scalp under strands. */
export const coverOf = (drawn: number, dense: number) => 1 - 0.5 * drawn - 0.5 * dense

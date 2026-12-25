/** The upper edge of a collar is a line around the neck. Hair, a chin or the end of what the photo shows leave shards on it. */
import { TRUNK } from '@/fit/shell'
import type { Back } from './back'
import type { Look } from './look'

/** Columns to both sides that a rise of the edge has to be wide to belong to the collar: narrower ones are shards. */
const SHARD = 11
/** Rows from the top in which the edge is looked for. */
const NECK = 90
/** Steepest rise of a collar, in rows per column. The front of an open one is steeper. */
const EVEN = 3

/** The upper edge (first row per column, -1 for none) without its shards, evened out. */
export function collarLine(edge: ArrayLike<number>): Float32Array {
  const W = edge.length
  const wide = (values: ArrayLike<number>, pick: (a: number, b: number) => number) =>
    Float32Array.from(values, (v, c) => {
      if (edge[c] < 0) return -1
      let best = v
      for (let d = -SHARD; d <= SHARD; d++) {
        const o = (c + d + W) % W
        if (edge[o] >= 0) best = pick(best, values[o])
      }
      return best
    })
  // rows count downwards: first the lowest place nearby, then the highest of those
  const open = wide(wide(edge, Math.max), Math.min)
  return open.map((v, c) => {
    if (v < 0) return -1
    let [sum, n] = [0, 0]
    for (let d = -EVEN; d <= EVEN; d++) {
      const o = open[(c + d + W) % W]
      if (o < 0) continue
      sum += o
      n++
    }
    return Math.max(edge[c], sum / n)
  })
}

/** Cuts the shards off the upper edge of tops with sleeves. Changes both. */
export function evenCollar({ roll: { part, columns: W, rows: H }, known, firm }: Pick<Look, 'roll' | 'known' | 'firm'>, { label }: Pick<Back, 'label'>, tops: ReadonlySet<number>): void {
  if (part !== TRUNK || H <= NECK) return
  const edge = Int16Array.from({ length: W }, (_, c) => {
    for (let r = 0; r < NECK; r++) if (tops.has(label[r * W + c])) return r
    return -1
  })
  collarLine(edge).forEach((line, c) => {
    if (line < 0) return
    for (let r = edge[c]; r < line; r++) {
      const i = r * W + c
      if (!tops.has(label[i])) continue
      label[i] = -1
      known[i] = firm[i] = 0
    }
  })
}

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

/** Columns to both sides from which a collar goes on over a place that nobody sees. */
const GOES_ON = 30

/**
 * Hair hides a part of the collar. Where the edge would dip there between two higher parts, the seen one would stand beside the
 * neck like a spike. The edge without such dips: the row up to which each column has to be filled, or its own.
 */
export function withoutDips(edge: ArrayLike<number>, skin: (row: number, column: number) => boolean): Int16Array {
  const W = edge.length
  const highest = (c: number, step: number) => {
    let best = Infinity
    for (let d = 0; d <= GOES_ON; d++) {
      const e = edge[(c + d * step + W) % W]
      if (e >= 0) best = Math.min(best, e)
    }
    return best
  }
  return Int16Array.from({ length: W }, (_, c) => {
    if (edge[c] < 0) return -1
    const line = Math.max(highest(c, -1), highest(c, 1))
    for (let r = line; r < edge[c]; r++) if (skin(r, c)) return edge[c]
    return Math.min(line, edge[c])
  })
}

/** Cuts the shards off the upper edge of tops with sleeves, and fills dips that the photo does not show. Changes all of them. */
export function evenCollar({ roll: { part, columns: W, rows: H, triangle }, known, firm }: Pick<Look, 'roll' | 'known' | 'firm'>, { label, tone }: Pick<Back, 'label' | 'tone'>, tops: ReadonlySet<number>): void {
  if (part !== TRUNK || H <= NECK) return
  const edgeOf = () =>
    Int16Array.from({ length: W }, (_, c) => {
      for (let r = 0; r < NECK; r++) if (tops.has(label[r * W + c])) return r
      return -1
    })
  const edge = edgeOf()
  collarLine(edge).forEach((line, c) => {
    if (line < 0) return
    for (let r = edge[c]; r < line; r++) {
      const i = r * W + c
      if (!tops.has(label[i])) continue
      label[i] = -1
      known[i] = firm[i] = 0
    }
  })
  const calm = edgeOf()
  withoutDips(calm, (r, c) => known[r * W + c] > 0 && label[r * W + c] < 0).forEach((line, c) => {
    if (line < 0) return
    const from = calm[c] * W + c
    for (let r = line; r < calm[c]; r++) {
      const i = r * W + c
      if (triangle[i] < 0) continue
      label[i] = label[from]
      known[i] = firm[i] = 0
      for (let k = 0; k < 3; k++) tone[i * 3 + k] = tone[from * 3 + k]
    }
  })
}

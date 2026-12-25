/**
 * One height for the whole head. Where the outline of the photo shows how high short hair stands, strands are led through its
 * pixels and reach that height; elsewhere they grow from the scalp and, wound to curls or pulled together in locks, stay below
 * it. From the side that is a crest over the crown with a notch before and behind it. Here every part gets the height that the
 * lift map wants.
 */
import { percentile } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import type { PhotoHead } from './photoHead'
import { POINTS } from './strands'

/** Places on the head where heights are compared, and how far one reaches: its squared width as a chord of the unit sphere. */
const SPOTS = 360
const WIDTH = 0.018
/** Fewest strands that tell a height, and the share of them that ends below it. */
const ENOUGH = 14
const TALL = 0.88
/** Most that hair is lowered and raised. */
const RANGE = [0.75, 1.9] as const

/** Points spread evenly over a sphere. */
const spots = Array.from({ length: SPOTS }, (_, i): Vec3 => {
  const y = 1 - (2 * i + 1) / SPOTS
  const r = Math.sqrt(1 - y * y)
  return [Math.cos(i * 2.39996) * r, y, Math.sin(i * 2.39996) * r]
})

/** How much a point of long hair lies on top of the head: what hangs has no height over the skin that could be too low. */
const onTop = (q: Vec3, l: number) => smoothstep(0.3, 0.6, q[1] / l) * smoothstep(1.7, 1.45, l)

/** `hanging` hair is only changed where it lies on top of the head. */
export function evenHeight(positions: Float32Array, head: Pick<PhotoHead, 'place' | 'liftAt'>, field: Pick<BodyField, 'at' | 'away'>, hanging = false): void {
  const row = POINTS * 3
  const count = positions.length / row
  const [q, n]: Vec3[] = [[0, 0, 0], [0, 0, 0]]
  const heights: number[][] = spots.map(() => [])
  const nearest = (d: ArrayLike<number>, o: number): number => {
    let [best, most] = [0, -2]
    for (let k = 0; k < SPOTS; k++) {
      const near = d[o] * spots[k][0] + d[o + 1] * spots[k][1] + d[o + 2] * spots[k][2]
      if (near > most) [best, most] = [k, near]
    }
    return best
  }
  const toward = (o: number, out: Float32Array, at: number) => {
    const l = head.place(positions[o], positions[o + 1], positions[o + 2], q) || 1
    for (let c = 0; c < 3; c++) out[at + c] = q[c] / l
  }
  /** Direction of the root and of the end of each strand. */
  const ways = new Float32Array(count * 6)
  const top = new Float32Array(3)
  for (let s = 0; s < count; s++) {
    toward(s * row, ways, s * 6)
    toward(s * row + row - 3, ways, s * 6 + 3)
    let [high, at] = [0, s * row]
    for (let o = s * row; o < (s + 1) * row; o += 6) {
      if (hanging && onTop(q, head.place(positions[o], positions[o + 1], positions[o + 2], q)) < 0.5) continue
      const h = field.at(positions[o], positions[o + 1], positions[o + 2])
      if (h > high) [high, at] = [h, o]
    }
    if (!high) continue
    toward(at, top, 0)
    heights[nearest(top, 0)].push(high)
  }
  const ratios = heights.map((list, k) => (list.length < ENOUGH ? 0 : Math.log(clamp(head.liftAt(spots[k]) / Math.max(0.001, percentile(list, hanging ? 0.97 : TALL)), ...RANGE))))
  const factor = (o: number, ways: ArrayLike<number>): number => {
    let [sum, all] = [0, 1e-6]
    for (let k = 0; k < SPOTS; k++) {
      if (heights[k].length < ENOUGH) continue
      const far = 2 - 2 * (ways[o] * spots[k][0] + ways[o + 1] * spots[k][1] + ways[o + 2] * spots[k][2])
      if (far > WIDTH * 6) continue
      const w = Math.exp(-far / WIDTH)
      sum += w * ratios[k]
      all += w
    }
    return Math.exp(sum / all)
  }
  for (let s = 0; s < count; s++) {
    const [from, to] = hanging ? [1, 1] : [factor(s * 6, ways), factor(s * 6 + 3, ways)]
    for (let i = 1; i < POINTS; i++) {
      const o = s * row + i * 3
      const [x, y, z] = [positions[o], positions[o + 1], positions[o + 2]]
      const h = field.at(x, y, z)
      if (h <= 0) continue
      let scale = from + ((to - from) * i) / (POINTS - 1)
      if (hanging) {
        const on = onTop(q, head.place(x, y, z, q))
        if (!on) continue
        toward(o, top, 0)
        scale = 1 + (factor(0, top) - 1) * on
      }
      const more = h * (scale - 1)
      field.away(x, y, z, n)
      for (let c = 0; c < 3; c++) positions[o + c] += n[c] * more
    }
  }
}

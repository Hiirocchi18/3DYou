/**
 * Hair that a raised arm or a turned shoulder hides in the photo. In the pose of the photo it hangs behind them, but at rest the
 * same place may lie before the shoulder, where a few strands without any neighbours would cross arm and chest.
 */
import { samplePlane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { BodyField } from './field'
import type { Scene } from './fromPhoto'
import { POINTS } from './strands'

/** Metres above the base of the neck from which hair belongs to one side of the shoulders. */
const ABOVE = 0.04
/** Longest way over a shoulder. */
const WAY = 0.32

/** Takes such strands over the shoulder to the back. `posed` are the strands as in the photo, `rest` the same strands at rest. */
export function behindBody({ input, views, field: inPhoto }: Scene, posed: ArrayLike<number>, rest: Float32Array, field: BodyField): void {
  const { neck_01: neck } = input.model.joints(input.rest)
  const level = neck[1] + ABOVE
  const ridge = neck[2] - 0.01
  const px = [0, 0]
  /** True when a ray that goes on behind a point meets no body: then the hair does not lie before it. */
  const free = (a: number): boolean => {
    const d = Math.hypot(posed[a], posed[a + 1], posed[a + 2])
    for (let way = 0.01; way < 0.3; way += 0.01) {
      const k = 1 + way / d
      if (inPhoto.at(posed[a] * k, posed[a + 1] * k, posed[a + 2] * k) < 0.002) return false
    }
    return true
  }
  /** 1 where the photo shows hair before the body, -1 where it hangs behind the body, 0 where nobody knows. */
  const seen = (a: number): number => {
    for (const v of views) {
      const d = v.project(posed[a], posed[a + 1], posed[a + 2], px)
      if (!v.covers(px[0], px[1])) continue
      if (samplePlane(v.mask, px[0], px[1]) > 0.5) return free(a) ? -1 : 1
      const front = v.nearest(v.front, px[0], px[1])
      return front > 0 && d > front + 0.004 ? -1 : 0
    }
    return 0
  }
  const move = new Float32Array(POINTS)
  for (let o = 0; o < rest.length; o += POINTS * 3) {
    let hidden = 0
    let shown = 0
    for (let i = 2; i < POINTS; i++) {
      const a = o + i * 3
      if (rest[a + 1] > level || rest[a + 2] < ridge) continue
      const s = seen(a)
      if (s < 0) hidden++
      else if (s > 0) shown++
    }
    if (!hidden || shown > hidden) continue
    move.fill(0)
    for (let i = 2; i < POINTS; i++) {
      const a = o + i * 3
      const [x, y, z] = [rest[a], rest[a + 1], rest[a + 2]]
      const low = smoothstep(level + 0.04, level - 0.02, y)
      if (!low || z < ridge) continue
      let way = z - ridge
      while (way < WAY && field.at(x, y, z - way) < 0.006) way += 0.005
      if (way < WAY) move[i] = way * low
    }
    for (let round = 0; round < 6; round++) for (let i = 2; i < POINTS; i++) move[i] = (move[i - 1] + 2 * move[i] + move[Math.min(POINTS - 1, i + 1)]) / 4
    for (let i = 2; i < POINTS; i++) rest[o + i * 3 + 2] -= move[i]
  }
}

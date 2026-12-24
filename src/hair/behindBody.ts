/**
 * Hair that a raised arm or a turned shoulder hides in the photo. In the pose of the photo it hangs behind them, but at rest the
 * same place may lie before the shoulder, where a few strands without any neighbours would cross arm and chest.
 */
import { samplePlane } from '@/core/image'
import { BONE } from '@/body/skeleton'
import { smoothstep } from '@/core/linalg'
import { BodyField } from './field'
import type { Scene } from './fromPhoto'
import { closeLanes } from './lanes'
import { POINTS } from './strands'

/** Metres above the base of the neck from which hair belongs to one side of the shoulders. */
const ABOVE = 0.04
/** Longest way over a shoulder. */
const WAY = 0.32

/** For a point of strands in the pose of the photo: 1 where the photo shows hair before the body, -1 where it hangs behind the body, 0 where nobody knows. */
function sideOf({ views, field }: Pick<Scene, 'views' | 'field'>, posed: ArrayLike<number>): (a: number) => number {
  const px = [0, 0]
  /** True when a ray that goes on behind a point meets no body: then the hair does not lie before it. */
  const free = (a: number): boolean => {
    const d = Math.hypot(posed[a], posed[a + 1], posed[a + 2])
    for (let way = 0.01; way < 0.3; way += 0.01) {
      const k = 1 + way / d
      if (field.at(posed[a] * k, posed[a + 1] * k, posed[a + 2] * k) < 0.002) return false
    }
    return true
  }
  return (a) => {
    for (const v of views) {
      const d = v.project(posed[a], posed[a + 1], posed[a + 2], px)
      if (!v.covers(px[0], px[1])) continue
      if (samplePlane(v.mask, px[0], px[1]) > 0.5) return free(a) ? -1 : 1
      const front = v.nearest(v.front, px[0], px[1])
      return front > 0 && d > front + 0.004 ? -1 : 0
    }
    return 0
  }
}

/** Takes such strands over the shoulder to the back. `posed` are the strands as in the photo, `rest` the same strands at rest. */
export function behindBody({ input, views, field: inPhoto }: Scene, posed: ArrayLike<number>, rest: Float32Array, field: BodyField): void {
  const { neck_01: neck } = input.model.joints(input.rest)
  const level = neck[1] + ABOVE
  const ridge = neck[2] - 0.01
  const px = [0, 0]
  const seen = sideOf({ views, field: inPhoto }, posed)
  const visible = (a: number): boolean => {
    for (const v of views) {
      const d = v.project(posed[a], posed[a + 1], posed[a + 2], px)
      if (v.covers(px[0], px[1])) return samplePlane(v.mask, px[0], px[1]) > 0.5 && d < v.nearest(v.front, px[0], px[1]) + 0.03
    }
    return false
  }
  /** Backwards at rest is sideways where a person is turned. True where hair would show against the background of the photo. */
  const m = BONE.spine_03 * 16
  const shows = (a: number, way: number): boolean => {
    for (const v of views) {
      v.project(posed[a] - input.matrices[m + 8] * way, posed[a + 1] - input.matrices[m + 9] * way, posed[a + 2] - input.matrices[m + 10] * way, px)
      if (v.covers(px[0], px[1])) return samplePlane(v.mask, px[0], px[1]) < 0.5 && v.nearest(v.front, px[0], px[1]) <= 0
    }
    return false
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
      if (!low || z < ridge || visible(a)) continue
      let way = z - ridge
      while (way < WAY && field.at(x, y, z - way) < 0.006) way += 0.005
      if (way < WAY && !shows(a, way)) move[i] = way * low
    }
    for (let round = 0; round < 6; round++) for (let i = 2; i < POINTS; i++) move[i] = (move[i - 1] + 2 * move[i] + move[Math.min(POINTS - 1, i + 1)]) / 4
    for (let i = 2; i < POINTS; i++) rest[o + i * 3 + 2] -= move[i]
  }
}

/** Spreads the hair on the back where the photo does not show it. */
export function closeBack(scene: Scene, posed: ArrayLike<number>, rest: Float32Array): void {
  const { neck_01: neck } = scene.input.model.joints(scene.input.rest)
  const seen = sideOf(scene, posed)
  closeLanes(rest, neck[1] + ABOVE, neck[2] - 0.01, (a) => seen(a) <= 0)
}

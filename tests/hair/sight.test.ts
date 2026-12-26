import { describe, expect, it } from 'vitest'
import { BONE } from '@/body/skeleton'
import type { Vec3 } from '@/core/vec'
import { hairLevels, Sight } from '@/hair/skin'
import { bed, model } from './setup'

/** Skin matrices of somebody whose head has turned about the upright axis, while the back stands still. */
function turned(angle: number): Float32Array {
  const out = new Float32Array(56 * 16)
  for (let b = 0; b < 56; b++) for (let c = 0; c < 4; c++) out[b * 16 + c * 5] = 1
  const [s, c] = [Math.sin(angle), Math.cos(angle)]
  out.set([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0], BONE.head * 16)
  return out
}

describe('the way to the camera of a photo', () => {
  const levels = hairLevels(model, bed.rest)
  const sight = new Sight(levels, turned(Math.PI / 2), [0, 1.4, 5])

  it('is another one for hair that a turned head carries than for hair on the back', () => {
    const [near, low]: Vec3[] = [[0, 0, 0], [0, 0, 0]]
    sight.way(levels.head + 0.05, 0.3, near)
    sight.way(levels.back - 0.05, 0.3, low)
    // the head looks to its left, so the camera is on its right
    expect(near[0]).toBeLessThan(-0.95)
    expect(low[2]).toBeGreaterThan(0.95)
  })

  it('is a direction', () => {
    for (const y of [levels.head, levels.neck, levels.back]) expect(Math.hypot(...sight.way(y, 0.15, [0, 0, 0]))).toBeCloseTo(1, 5)
  })
})

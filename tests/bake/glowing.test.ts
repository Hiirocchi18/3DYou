import { describe, expect, it } from 'vitest'
import { glowing } from '@/bake/look'

const [W, H] = [100, 80]
const WHITE = [90, 0, 2]

/** White cloth on a part of a roll, with a warm spot from column `left` on. */
const run = (left: number, wide: number, tint = [80, 14, 12]) => {
  const spot = (i: number) => i % W >= left && i % W < left + wide && i >= 30 * W && i < 50 * W
  const known = Uint8Array.from({ length: W * H }, (_, i) => (i % W >= 20 && i % W < 80 ? 1 : 0))
  const lab = Float32Array.from({ length: W * H * 3 }, (_, o) => (spot((o / 3) | 0) ? tint : WHITE)[o % 3])
  const mine = Array.from(known.keys()).filter((i) => known[i])
  return glowing(mine, lab, WHITE, known, W).length
}

describe('the glow of an arm on white cloth', () => {
  it('is a warm spot that reaches the edge of what the photo shows', () => {
    expect(run(20, 15)).toBe(300)
  })

  it('is no print in the middle, no blue shade and not half of the cloth', () => {
    expect(run(45, 15)).toBe(0)
    expect(run(20, 15, [80, -6, -14])).toBe(0)
    expect(run(20, 59)).toBe(0)
  })
})

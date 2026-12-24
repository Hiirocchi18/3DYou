import { describe, expect, it } from 'vitest'
import { evenEdge, RAMP } from '@/bake/edge'

describe('the edge of a garment', () => {
  const [W, H] = [60, 50]
  const inside = (i: number) => (i / W | 0) + 0.3 * Math.sin(((i % W) / W) * 2 * Math.PI) - 20.4
  const mask = Float32Array.from({ length: W * H }, (_, i) => Math.min(1, Math.max(0, 0.5 + inside(i) / 3)))

  it('rises evenly by distance, also across the seam of the roll', () => {
    const out = evenEdge(mask, () => true, W, H)
    for (const c of [0, 13, W - 1])
      for (const r of [14, 18, 22, 27]) expect(out[r * W + c]).toBeCloseTo(0.5 + inside(r * W + c) / (2 * RAMP), 1)
    expect(out[45 * W]).toBe(1)
    expect(out[2 * W]).toBe(0)
  })

  it('stays what it is where nothing ends', () => {
    const full = new Float32Array(W * H).fill(1)
    expect(evenEdge(full, () => true, W, H)).toBe(full)
  })

  it('takes the end of a roll for no edge', () => {
    const out = evenEdge(mask, (i) => i >= 21 * W, W, H)
    expect(out[30 * W + 5]).toBe(1)
  })
})

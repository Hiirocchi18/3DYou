import { describe, expect, it } from 'vitest'
import { CUT, evenEdge, evenOnBody, RAMP } from '@/bake/edge'
import { blur } from '@/bake/look'

describe('the edge of a garment', () => {
  const [W, H] = [60, 50]
  const inside = (i: number) => (i / W | 0) + 0.3 * Math.sin(((i % W) / W) * 2 * Math.PI) - 20.4
  const mask = Float32Array.from({ length: W * H }, (_, i) => Math.min(1, Math.max(0, 0.5 + inside(i) / 3)))

  it('rises evenly by distance, also across the seam of the roll', () => {
    const out = evenEdge(mask, () => true, W, H)
    for (const c of [0, 13, W - 1])
      for (const r of [14, 18, 22, 27]) expect(out[r * W + c]).toBeCloseTo(CUT + inside(r * W + c) / (2 * RAMP), 1)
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

  it('is even on the body, where the roll is not', () => {
    const CELL = 0.002
    // every triangle of the roll is stretched a little differently: a straight line on the body is a zigzag on the roll
    const shift = (r: number) => 2.5 * (Math.abs(((r / 10) % 2) - 1) * 2 - 1)
    const x = Float32Array.from({ length: W * H }, (_, i) => ((i % W) + shift((i / W) | 0)) * CELL)
    const y = Float32Array.from({ length: W * H }, (_, i) => ((i / W) | 0) * CELL)
    const z = new Float32Array(W * H)
    // the rest of the limb is out of the picture
    const open = (i: number) => i % W > 2 && i % W < W - 3
    const cover = Uint8Array.from({ length: W * H }, (_, i) => (x[i] < 30.5 * CELL ? 1 : 0))
    /** How far the line at a half runs from the straight one, in cells, at worst. */
    const waves = (soft: ArrayLike<number>) => {
      let worst = 0
      for (let r = 8; r < H - 8; r++)
        for (let c = 5; c < W - 6; c++) {
          const [a, b] = [soft[r * W + c], soft[r * W + c + 1]]
          if (a >= 0.5 && b < 0.5) worst = Math.max(worst, Math.abs(c + (a - 0.5) / (a - b) + shift(r) - 30))
        }
      return worst
    }
    expect(waves(blur(Float32Array.from(cover), W, H, 4))).toBeGreaterThan(1.2)
    expect(waves(evenOnBody(cover, open, [x, y, z], W, H))).toBeLessThan(0.5)
  })
})

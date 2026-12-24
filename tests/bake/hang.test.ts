import { describe, expect, it } from 'vitest'
import { hollows } from '@/bake/hang'

const [W, H] = [200, 60]

/** A tube with two bulges at the back and a hollow between them. Column 0 is the middle of the back. */
function seat(): Float32Array {
  const at = new Float32Array(W * H * 3)
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const angle = ((c + 0.5) / W) * Math.PI * 2
      const aside = Math.min(angle, 2 * Math.PI - angle)
      const radius = 0.15 - 0.02 * Math.exp(-((aside / 0.12) ** 2))
      at.set([radius * Math.sin(angle), -r * 0.002, -radius * Math.cos(angle)], (r * W + c) * 3)
    }
  return at
}

describe('cloth over the seat', () => {
  it('spans the hollow and leaves the rest where it is', () => {
    const out = hollows(seat(), W, H, () => true)
    const row = (H - 2) * W
    expect(out[row]).toBeGreaterThan(0.012)
    expect(out[row + 50]).toBeLessThan(0.005)
    // the front and the upper back stay
    expect(out[row + 100]).toBe(0)
    expect(out[5 * W]).toBe(0)
  })

  it('does not touch trousers', () => {
    expect(Math.max(...hollows(seat(), W, H, () => false))).toBe(0)
  })
})

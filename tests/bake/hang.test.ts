import { describe, expect, it } from 'vitest'
import { falls, hiddenSides, hollows, spanOf } from '@/bake/hang'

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

describe('the back of a jacket', () => {
  /** A profile with shoulder blades, a hollow above the seat, the seat and the thighs below it. */
  const depth = (r: number) => 0.13 + 0.03 * Math.exp(-(((r - 60) / 30) ** 2)) + 0.05 * Math.exp(-(((r - 210) / 30) ** 2))
  const tall = 300
  const off = Float32Array.from({ length: W * tall }, (_, i) => depth((i / W) | 0))

  it('falls straight from the shoulder blades over the seat to the hem', () => {
    const out = falls(off, W, tall, () => 1)
    const at = (r: number) => depth(r) + out[r * W]
    expect(at(135)).toBeGreaterThan(depth(135) + 0.025)
    // no place lies further in than the line between its neighbours above and below
    for (let r = 90; r < 200; r += 10) expect(at(r)).toBeGreaterThan((at(r - 20) + at(r + 20)) / 2 - 0.002)
    expect(at(290)).toBeGreaterThan(depth(210) - 0.02)
    // the front stays as the photo shows it
    expect(out[135 * W + W / 2]).toBe(0)
  })

  it('spans less where the cloth does', () => {
    expect(falls(off, W, tall, () => 0.5)[135 * W]).toBeCloseTo(falls(off, W, tall, () => 1)[135 * W] / 2, 3)
  })

  it('has no waist where crossed arms hide it', () => {
    const aside = 135 * W + Math.floor(W * 0.27)
    expect(falls(off, W, tall, () => 1)[aside]).toBeLessThan(0.002)
    expect(falls(off, W, tall, () => 1, () => 1)[aside]).toBeGreaterThan(0.02)
    const known = new Uint8Array(W * H).fill(1, 0, W * H / 2)
    const hidden = hiddenSides({ roll: { columns: W, rows: H, triangle: new Int32Array(W * H) }, known } as never)
    expect(hidden(5, 0)).toBeLessThan(0.1)
    expect(hidden(55, 1)).toBeGreaterThan(0.9)
  })

  it('knows an open jacket by the shirt in it', () => {
    const roll = { columns: W, rows: H }
    const label = new Int8Array(W * H)
    const tone = (open: boolean) => Float32Array.from({ length: W * H * 3 }, (_, o) => (open && Math.abs((((o / 3) | 0) % W) - W / 2) < 18 ? 0.8 : 0.1))
    expect(spanOf([{ slot: 'top' }], [[0.1, 0.1, 0.1]], { roll }, { label, tone: tone(true) })[0]).toBe(1)
    expect(spanOf([{ slot: 'top' }], [[0.1, 0.1, 0.1]], { roll }, { label, tone: tone(false) })[0]).toBeLessThan(1)
    expect(spanOf([{ slot: 'bottom' }], [[0.1, 0.1, 0.1]], { roll }, { label, tone: tone(false) })[0]).toBe(0)
  })
})

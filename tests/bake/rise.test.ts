import { describe, expect, it } from 'vitest'
import { raiseStripes } from '@/bake/rise'

const [W, H] = [40, 30]
const half = (label: number) => ({
  look: { roll: { columns: W, rows: H, triangle: new Int32Array(W * H) }, known: new Uint8Array(W * H) },
  back: { label: new Int8Array(W * H).fill(label), tone: new Float32Array(W * H * 3).fill(0.02), painted: new Uint8Array(W * H) },
})
const seam = { leg: Uint8Array.from({ length: W }, (_, c) => (c < W / 2 ? 1 : 0)), column: Int32Array.from({ length: W }, (_, c) => c) }

describe('a stripe down the side of trousers', () => {
  it('begins at the waistband', () => {
    const [trunk, ...legs] = [half(1), half(1), half(1)]
    // the shirt ends in row 10
    trunk.back.label.fill(0, 0, 10 * W)
    for (let r = 4; r < H; r++) for (let c = 5; c < 10; c++) {
      legs[1].back.painted[r * W + c] = 1
      legs[1].back.tone.set([0.5, 0.02, 0.02], (r * W + c) * 3)
    }
    expect(raiseStripes(trunk as never, legs as never, seam, 1)).toBe(5 * 20)
    expect(trunk.back.tone[(15 * W + 7) * 3]).toBeCloseTo(0.5)
    expect(trunk.back.tone[(15 * W + 12) * 3]).toBeCloseTo(0.02)
    expect(trunk.back.tone[(5 * W + 7) * 3]).toBeCloseTo(0.02)
  })

  it('is not made up', () => {
    const [trunk, ...legs] = [half(1), half(1), half(1)]
    expect(raiseStripes(trunk as never, legs as never, seam, 1)).toBe(0)
  })
})

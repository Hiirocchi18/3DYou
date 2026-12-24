import { describe, expect, it } from 'vitest'
import { dropHem } from '@/bake/borders'
import type { Roll } from '@/bake/unroll'
import { LEG_L, LEG_R, TRUNK } from '@/fit/shell'

const rollOf = (part: number, columns: number, rows: number, high: number, low: number): Roll => ({ part, columns, rows, triangle: new Int32Array(columns * rows), b1: new Float32Array(1), b2: new Float32Array(1), near: new Int32Array(1), arc: new Float32Array(1), girth: new Float32Array(1), high, low })
const [JACKET, TROUSERS] = [0, 1]

describe('a jacket that reaches the legs', () => {
  const [W, H, L] = [120, 100, 60]
  const make = (corner: number) => {
    // seen in front; on the hidden side the last rows were taken for trousers
    const known = Uint8Array.from({ length: W * H }, (_, i) => (i % W > 30 && i % W < 90 ? 1 : 0))
    const label = Int8Array.from({ length: W * H }, (_, i) => (known[i] ? (i % W > 45 && i % W < 75 ? TROUSERS : JACKET) : i < 80 * W ? JACKET : TROUSERS))
    const trunk = { look: { roll: rollOf(TRUNK, W, H, 1, 0.8), known }, back: { label, tone: new Float32Array(W * H * 3).fill(0.4) } }
    const legs = [LEG_L, LEG_R].map((part) => {
      const seen = Uint8Array.from({ length: L * 100 }, (_, i) => (i % L < 30 ? 1 : 0))
      const at = Int8Array.from({ length: L * 100 }, (_, i) => (part === LEG_L && i % L < corner && i < 15 * L ? JACKET : TROUSERS))
      return { look: { roll: rollOf(part, L, 100, 0.8, 0.6), known: seen }, back: { label: at, tone: new Float32Array(L * 100 * 3) } }
    }) as [typeof trunk, typeof trunk]
    const seam = { leg: Uint8Array.from({ length: W }, (_, c) => (c < W / 2 ? 1 : 0)), column: Int32Array.from({ length: W }, (_, c) => (c < W / 2 ? 59 - c : c - 60)) }
    const dropped = dropHem(trunk, legs, seam, (a, b) => a === JACKET && b === TROUSERS, [[0.3, 0.2, 0.1], [0.02, 0.02, 0.02]])
    return { trunk, legs, dropped }
  }

  it('ends at one height all around', () => {
    const { trunk, legs, dropped } = make(5)
    expect([...dropped]).toEqual([JACKET])
    expect(trunk.back.label[95 * W + 5]).toBe(JACKET)
    // the trousers show between the legs
    expect(legs[1].back.label[8 * L + 45]).toBe(TROUSERS)
    for (const { back } of legs) expect([back.label[8 * L + 56], back.label[25 * L + 56]]).toEqual([JACKET, TROUSERS])
    // what the photo shows stays
    expect(trunk.back.label[95 * W + 60]).toBe(TROUSERS)
    expect(legs[1].back.label[8 * L + 10]).toBe(TROUSERS)
  })

  it('is no shirt that ends above them', () => {
    const { trunk, dropped } = make(0)
    expect(dropped.size).toBe(0)
    expect(trunk.back.label[95 * W + 5]).toBe(TROUSERS)
  })
})

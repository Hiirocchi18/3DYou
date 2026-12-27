import { describe, expect, it } from 'vitest'
import { clothsOf, compose } from '@/bake/quilt'
import type { Look } from '@/bake/look'

/** A black coat with a white scarf over its middle. The photo shows the middle of both, down to row 70. */
const [W, H] = [200, 120]
const scarf = (c: number) => c >= 80 && c < 120
const cells = W * H
const each = <T>(value: (c: number, r: number) => T) => Array.from({ length: cells }, (_, i) => value(i % W, Math.floor(i / W)))
const known = Uint8Array.from(each((c, r) => (c >= 40 && c < 160 && r < 70 ? 1 : 0)))
const tone = Float32Array.from(each((c) => (scarf(c) ? [0.7, 0.65, 0.6] : [0.01, 0.01, 0.012])).flat())
const label = new Int8Array(cells)
const look = {
  roll: { part: 0, columns: W, rows: H, triangle: new Int32Array(cells), arc: new Float32Array(cells), girth: new Float32Array(H).fill(W * 0.002) },
  known, mixed: new Uint8Array(cells), firm: known.slice(), label,
  // both have some weave
  lab: Float32Array.from(each((c, r) => [(scarf(c) ? 84 : 9) + 2 * ((c + r) % 2), 0, 0]).flat()),
  own: tone, soft: tone, around: new Float32Array(cells), along: new Float32Array(cells), hint: new Uint8Array(cells),
} as unknown as Look

describe('two cloths in one garment', () => {
  it('are each filled from themselves', () => {
    const fill = compose(look, { label, tone })
    let wrong = 0
    for (let i = 0; i < cells; i++) {
      expect(fill.share[i]).toBeGreaterThanOrEqual(0)
      const from = fill.share[i] >= 0.5 ? fill.c1[i] : fill.c2[i]
      if (scarf(i % W) !== scarf(from)) wrong++
    }
    expect(wrong).toBe(0)
  })

  it('are told apart by a jump in brightness, and one cloth with a shadow on it is none', () => {
    expect(clothsOf({ label, tone }, known, 0)).toHaveLength(2)
    const shaded = Float32Array.from(each((c) => (scarf(c) ? [0.3, 0.3, 0.3] : [0.2, 0.2, 0.2])).flat())
    expect(clothsOf({ label, tone: shaded }, known, 0)).toHaveLength(1)
  })
})

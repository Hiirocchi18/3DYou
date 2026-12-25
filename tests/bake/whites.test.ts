import { describe, expect, it } from 'vitest'
import { plainWhite } from '@/bake/whites'
import { linearToLab } from '@/core/image'

/** Cloth of one own colour in one light. */
const run = (own: number[], lit: number[]) => {
  const n = 900
  const three = (v: number[]) => Float32Array.from({ length: n * 3 }, (_, o) => v[o % 3])
  const look = { known: new Uint8Array(n).fill(1), label: new Int8Array(n), own: three(own), lit: three(lit), lab: three(linearToLab(own[0], own[1], own[2])) }
  plainWhite([look], 0)
  return look
}

describe('cloth that the photo shows as white', () => {
  it('is white, and looks the same in the light of the photo', () => {
    const { own, lit, lab } = run([0.9, 0.84, 0.72], [1, 1.1, 1.3])
    expect(Math.hypot(lab[1], lab[2])).toBeLessThan(3)
    expect(own[2] * lit[2]).toBeCloseTo(0.72 * 1.3, 3)
  })

  it('stays cream where the photo shows cream, and blue stays blue', () => {
    expect(run([0.9, 0.84, 0.72], [1, 1, 1]).own[2]).toBeCloseTo(0.72)
    expect(run([0.3, 0.5, 0.9], [2.5, 1.5, 1]).own[2]).toBeCloseTo(0.9)
  })
})

import { describe, expect, it } from 'vitest'
import { paleDye, plainWhite } from '@/bake/whites'
import { linearToLab } from '@/core/image'

/** Cloth of one own colour in one light. */
const run = (own: number[], lit: number[], change = plainWhite) => {
  const n = 900
  const three = (v: number[]) => Float32Array.from({ length: n * 3 }, (_, o) => v[o % 3])
  const look = { known: new Uint8Array(n).fill(1), label: new Int8Array(n), own: three(own), lit: three(lit), lab: three(linearToLab(own[0], own[1], own[2])) }
  change([look], 0)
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

describe('light cloth with a dye', () => {
  const colour = (own: number[], lit: number[]) => linearToLab(...([0, 1, 2].map((k) => run(own, lit, paleDye).own[k]) as [number, number, number]))

  it('is as blue as in the photo, not mint green', () => {
    const [own, lit] = [[0.38, 0.62, 0.58], [1.06, 1, 1.12]]
    const [, a, b] = colour(own, lit)
    const [, c, d] = linearToLab(own[0] * lit[0], own[1] * lit[1], own[2] * lit[2])
    expect(Math.hypot(a - c, b - d)).toBeLessThan(2)
  })

  it('is not icy blue where the photo shows rose', () => {
    const [, a, b] = colour([0.6, 0.68, 0.75], [1.25, 0.86, 0.66])
    expect(a).toBeGreaterThan(1)
    expect(b).toBeGreaterThan(1)
  })

  it('is not mint where the photo shows cream', () => {
    const [, a, b] = colour([0.363, 0.489, 0.471], [1.256, 0.971, 0.728])
    expect(b).toBeGreaterThan(5)
    expect(a).toBeGreaterThan(-5)
    // butter in a warm light is a paler butter, as before
    const own = [0.62, 0.58, 0.44]
    expect(run(own, [1.12, 1, 0.8], paleDye).own[2]).toBeCloseTo(own[2], 2)
  })

  it('keeps what a warm lamp hides, and dark cloth is left alone', () => {
    expect(run([0.4, 0.55, 0.75], [1.5, 1, 0.7], paleDye).own[2]).toBeCloseTo(0.75)
    expect(run([0.05, 0.1, 0.09], [1.06, 1, 1.12], paleDye).own[1]).toBeCloseTo(0.1)
  })
})

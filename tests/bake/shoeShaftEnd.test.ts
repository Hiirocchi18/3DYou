import { describe, expect, it } from 'vitest'
import { huesOf, shaftIn, sockFrom } from '@/bake/shoeCollar'

const LEATHER = [-4.4, -4.5, -4.5]
const TIGHTS = [-2.4, -3.1, -2.8]
/** Two legs in boots of which the network knows the lower 15 cm, with the colours of the photo. */
const legs = (ends: number[], leg = TIGHTS) =>
  ends.flatMap((end, foot) => Array.from({ length: 125 }, (_, i) => {
    const y = 0.05 + i * 0.002
    // folds and stitches
    const other = i % 9 === 4
    return { y, foot, vote: y < 0.15 ? 1 : -1, color: (y < end) !== other ? LEATHER : leg }
  }))

describe('the end of a shaft', () => {
  it('is where the colour changes, on the longer of the two', () => {
    const found = shaftIn(legs([0.19, 0.22]), 0.15)
    expect(found!.top).toBeGreaterThan(0.21)
    expect(found!.top).toBeLessThan(0.23)
    expect(found!.ends.get(0)).toBeLessThan(0.2)
    expect(found!.leg[0]).toBeCloseTo(Math.exp(TIGHTS[0]), 2)
  })

  it('stays where the network saw it when the colours agree or are alike', () => {
    expect(shaftIn(legs([0.15, 0.15]), 0.15)).toBeUndefined()
    expect(shaftIn(legs([0.2, 0.2], [-4, -4.2, -4.2]), 0.15)).toBeUndefined()
  })
})

describe('a sock above a low shoe', () => {
  const BROWN = [-1.6, -2.2, -2.9]
  const BRICKS = [[-0.7, -2.5, -2.2], [-3, -3.4, -2.4], [-1.8, -1.2, -1.1], [-0.6, -1, -3]]
  /** What the network takes for one shoe up to 16 cm. */
  const shoe = (from: number, above: (i: number) => number[], below = BROWN) =>
    Array.from({ length: 160 }, (_, i) => ({ y: 0.001 * i, vote: 1, color: 0.001 * i < from ? below : above(i) }))

  it('is found by its hues, whatever the network says', () => {
    const seen = shoe(0.08, (i) => BRICKS[(i >> 2) % 4])
    expect(sockFrom(seen, huesOf(seen, -Infinity)!)!.from).toBeCloseTo(0.08, 2)
  })

  it('is not made of the leather of a boot, nor of black leather in the light of red trousers', () => {
    const boot = shoe(0.2, () => BROWN)
    expect(sockFrom(boot, huesOf(boot, -Infinity)!)).toBeNull()
    const black = shoe(0.08, () => [-4.2, -5.2, -5.1], [-4.6, -4.6, -4.5])
    expect(sockFrom(black, huesOf(black, -Infinity)!)).not.toBeNull()
    expect(sockFrom(black, huesOf(black, -3.5)!)).toBeNull()
  })
})

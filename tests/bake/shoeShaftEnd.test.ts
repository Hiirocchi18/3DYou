import { describe, expect, it } from 'vitest'
import { shaftIn } from '@/bake/shoeCollar'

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

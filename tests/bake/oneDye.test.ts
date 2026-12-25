import { describe, expect, it } from 'vitest'
import { oneDye, twoCloths } from '@/bake/oneDye'
import { LEG_L, LEG_R } from '@/fit/shell'

const [W, H] = [60, 300]
const leg = (part: number, colour: number[]) => {
  const cells = W * H
  return {
    roll: { part, columns: W, rows: H, high: 0.8, low: 0.2 },
    known: new Uint8Array(cells).fill(1),
    label: new Int8Array(cells),
    hint: new Uint8Array(cells),
    own: Float32Array.from({ length: cells * 3 }, (_, o) => colour[o % 3]),
    lit: new Float32Array(cells * 3).fill(1),
    lab: new Float32Array(cells * 3),
  }
}
const log = (c: number[]) => c.map(Math.log) as [number, number, number]

describe('the legs of trousers', () => {
  it('get one colour, and the photo stays what it was', () => {
    const [grey, blue] = [leg(LEG_L, [0.03, 0.035, 0.045]), leg(LEG_R, [0.05, 0.13, 0.3])]
    oneDye([grey, blue] as never, 0)
    const at = 150 * W * 3 + 90
    for (let k = 0; k < 3; k++) expect(Math.abs(Math.log(grey.own[at + k] / blue.own[at + k]))).toBeLessThan(0.15)
    // the one in the light tells the dye
    expect(blue.own[at + 2]).toBeGreaterThan(0.17)
    expect(grey.own[at + 2] * grey.lit[at + 2]).toBeCloseTo(0.045, 4)
    expect(blue.own[at + 2] * blue.lit[at + 2]).toBeCloseTo(0.3, 4)
  })

  it('keep two colours that somebody chose', () => {
    expect(twoCloths(log([0.4, 0.02, 0.02]), log([0.02, 0.05, 0.4]))).toBe(true)
    expect(twoCloths(log([0.03, 0.035, 0.045]), log([0.05, 0.13, 0.3]))).toBe(false)
  })
})

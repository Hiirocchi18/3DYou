import { describe, expect, it } from 'vitest'
import { linearToLab } from '@/core/image'
import { oneDye, oneDyeSleeves, twoCloths } from '@/bake/oneDye'
import { ARM_L, LEG_L, LEG_R, TRUNK } from '@/fit/shell'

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

  it('leave worn denim pale instead of tinting it', () => {
    const [dull, blue] = [leg(LEG_L, [0.04, 0.08, 0.14]), leg(LEG_R, [0.05, 0.13, 0.3])]
    for (const part of [dull, blue]) for (let i = 0; i < W * H; i++) part.lab.set(linearToLab(part.own[i * 3], part.own[i * 3 + 1], part.own[i * 3 + 2]), i * 3)
    const worn = 80 * W + 30
    for (let i = worn - 10; i < worn + 10; i++) {
      dull.own.set([0.42, 0.44, 0.46], i * 3)
      dull.lab.set(linearToLab(0.42, 0.44, 0.46), i * 3)
    }
    oneDye([dull, blue] as never, 0)
    const [r, , b] = dull.own.subarray(worn * 3, worn * 3 + 3)
    expect(b / r).toBeLessThan(1.25)
  })

  it('keep two colours that somebody chose', () => {
    expect(twoCloths(log([0.4, 0.02, 0.02]), log([0.02, 0.05, 0.4]))).toBe(true)
    expect(twoCloths(log([0.03, 0.035, 0.045]), log([0.05, 0.13, 0.3]))).toBe(false)
  })
})

describe.each([['in the blue shade', [0.045, 0.045, 0.055], true], ['of black leather', [0.006, 0.006, 0.007], false], ['of red cloth', [0.12, 0.02, 0.02], false]])('a sleeve %s on a brown coat', (_, colour, light) => {
  it(light ? 'is brown as well' : 'keeps its colour', () => {
    const [trunk, arm] = [leg(TRUNK, [0.055, 0.045, 0.04]), leg(ARM_L, colour)]
    for (const part of [trunk, arm]) for (let i = 0; i < W * H; i++) part.lab.set(linearToLab(part.own[i * 3], part.own[i * 3 + 1], part.own[i * 3 + 2]), i * 3)
    oneDyeSleeves([trunk, arm] as never, 0)
    const at = 150 * W * 3 + 90
    if (light) expect(arm.own[at + 2]).toBeLessThan(arm.own[at])
    else expect(arm.own[at]).toBeCloseTo(colour[0], 4)
    expect(arm.own[at + 2] * arm.lit[at + 2]).toBeCloseTo(colour[2], 4)
  })
})

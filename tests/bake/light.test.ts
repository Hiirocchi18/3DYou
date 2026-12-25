import { describe, expect, it } from 'vitest'
import { balance, clothedDepth, depthOf, type MeasuredLight } from '@/bake/light'
import { labToLinear, linearToLab } from '@/core/image'

/** What `measureLight` says when skin of this lightness and clothes of these colours stand in white light that is `strong` times as bright as usual. */
const measured = (skin: number, cloths: [number, number, number][], strong = 1): MeasuredLight => ({
  light: Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? 3.545 : 0)),
  albedo: [labToLinear(skin, 13, 17), ...cloths].map((c) => c.map((v) => v * strong) as [number, number, number]),
  exposure: 1,
})
const lightness = ({ albedo }: MeasuredLight) => linearToLab(...albedo[0])[0]

describe('how dark skin is', () => {
  it('follows from the clothes when they would be brighter than white', () => {
    // a pale pink top beside dark skin, whose redness speaks for lighter skin
    const seen = measured(41, [[0.78, 0.6, 0.57], [0.3, 0.35, 0.45]])
    expect(lightness(balance(seen, clothedDepth(seen, 52, [3000, 2000, 800])))).toBeCloseTo(42, 0)
  })

  it('stays what it is beside clothes that are possible', () => {
    const seen = measured(41, [[0.3, 0.05, 0.05], [0.2, 0.24, 0.3]])
    expect(clothedDepth(seen, 52, [3000, 2000, 800])).toBe(52)
  })

  it('does not change for a glint or a button', () => {
    const seen = measured(60, [[0.4, 0.4, 0.4], [2, 2, 2]])
    expect(clothedDepth(seen, 60, [3000, 5000, 50])).toBe(60)
    expect(clothedDepth(seen, 60, [3000, 5000, 150])).toBe(60)
  })

  it('is told by its redness when the photo is dark', () => {
    // light skin in the shade: a fifth of the usual light, but no redder
    const shaded = Array.from({ length: 60 }, () => labToLinear(70, 11, 15).map((v) => v / 5)).flat()
    const dark = linearToLab(...(shaded.slice(0, 3) as [number, number, number]))[0]
    expect(dark).toBeLessThan(35)
    expect(depthOf(shaded, dark)).toBeGreaterThan(55)
  })
})

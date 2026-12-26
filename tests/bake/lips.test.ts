import { describe, expect, it } from 'vitest'
import { lipTone } from '@/bake/seen'
import { luminance } from '@/core/image'
import type { Vec3 } from '@/core/vec'

const FAIR: Vec3 = [0.58, 0.35, 0.22]
const light = ([r, g, b]: Vec3) => luminance(r, g, b)

describe('the own colour of lips', () => {
  it('stays what it is for bare lips and for dark red lipstick', () => {
    for (const lips of [[0.42, 0.14, 0.13], [0.1, 0.005, 0.02], [0.19, 0.045, 0.038]] as Vec3[]) {
      const tone = lipTone(lips, FAIR)!
      tone.forEach((v, k) => expect(v / lips[k]).toBeGreaterThan(0.95))
      expect(light(tone) / light(lips)).toBeLessThan(1.25)
    }
  })

  it('does not take the shade of a moustache for lipstick', () => {
    const tone = lipTone([0.045, 0.017, 0.026], FAIR)!
    expect(light(tone) / light(FAIR)).toBeGreaterThan(0.17)
    // and not its blue either
    expect(tone[0] / tone[2]).toBeGreaterThan(2)
  })

  it('gives lips in deep shade their red back, but leaves pale ones in the light alone', () => {
    // below a moustache, in the light of a cloudy sky
    const shaded = lipTone([0.121, 0.06, 0.062], [0.62, 0.41, 0.29])!
    expect(shaded[0] / shaded[1]).toBeGreaterThan(2.4)
    expect(light(shaded) / light([0.62, 0.41, 0.29])).toBeCloseTo(Math.exp(-0.9), 1)
    const pale = [0.33, 0.165, 0.12] as Vec3
    lipTone(pale, FAIR)!.forEach((v, k) => expect(v).toBeCloseTo(pale[k], 6))
  })

  it('knows a mask', () => {
    expect(lipTone([0.2, 0.35, 0.5], FAIR)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { balance } from '@/bake/light'
import { byteToLinear, linearToLab } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import { SKIN_TONES } from '@/scan/tones'

const colour = (hex: string) => [1, 3, 5].map((i) => byteToLinear(parseInt(hex.slice(i, i + 2), 16))) as Vec3

describe('the skin tones to choose from', () => {
  it('look as light as they say', () => {
    for (const { hex, lightness } of SKIN_TONES) expect(linearToLab(...colour(hex))[0]).toBeCloseTo(lightness, 0)
  })

  it('go from light to deep in even steps, each with a name of its own', () => {
    const steps = SKIN_TONES.slice(1).map((t, i) => SKIN_TONES[i].lightness - t.lightness)
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(5)
    expect(Math.max(...steps)).toBeLessThanOrEqual(8)
    expect(new Set(SKIN_TONES.map((t) => t.name)).size).toBe(SKIN_TONES.length)
  })

  it('are colours that the skin of an avatar can have', () => {
    for (const { hex, lightness } of SKIN_TONES) {
      const own = colour(hex)
      const { albedo } = balance({ light: new Float32Array(27).fill(1), albedo: [own], exposure: 1 }, lightness)
      own.forEach((v, c) => expect(albedo[0][c]).toBeCloseTo(v, 2))
    }
  })
})

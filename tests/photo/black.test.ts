import { describe, expect, it } from 'vitest'
import { linearToSrgb, luminance, type Rgba } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import { blackOf } from '@/photo/black'

/** A photo of things of every brightness down to `least`, below a light that lies over all of it. */
function photo(veil: Vec3, least = 0, clear = false): Rgba {
  const [width, height] = [480, 360]
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      // patches of twenty pixels
      const n = Math.floor(x / 20) + Math.floor(y / 20) * 24
      const level = least + (n / 432) ** 2 * 0.7
      const o = (y * width + x) * 4
      ;[1, 0.8, 0.6].forEach((k, c) => (data[o + c] = 255 * linearToSrgb(level * k + veil[c]) + (((x * 7 + y * 13) % 5) - 2)))
      data[o + 3] = 255
      if (clear && n % 9 === 0) data.fill(0, o, o + 4)
    }
  return { width, height, data }
}

describe('the black of a photo', () => {
  it('is nothing where the photo has one', () => {
    expect(luminance(...blackOf(photo([0, 0, 0])))).toBeLessThan(0.001)
  })

  it('is the light that a film look lays over it, with its colour', () => {
    const veil: Vec3 = [0.0194, 0.0075, 0.0043]
    blackOf(photo(veil)).forEach((v, c) => expect(Math.abs(v / veil[c] - 0.92)).toBeLessThan(0.12))
  })

  it('is never as bright as dark things are', () => {
    expect(luminance(...blackOf(photo([0, 0, 0], 0.06)))).toBeLessThan(0.0151)
  })

  it('is not read from what is cut out', () => {
    const veil: Vec3 = [0.02, 0.02, 0.02]
    expect(luminance(...blackOf(photo(veil, 0, true)))).toBeGreaterThan(0.012)
    expect(blackOf({ width: 4, height: 4, data: new Uint8ClampedArray(64) })).toEqual([0, 0, 0])
  })
})

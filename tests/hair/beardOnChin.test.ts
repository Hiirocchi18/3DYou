import { describe, expect, it } from 'vitest'
import { beardOnChin, type Look } from '@/hair/photoBeard'

const CHEEKS: Look = { light: 0.38, vivid: 45 }
/** A chin whose darkest quarter is `light` times as bright as the cheeks and `vivid` times as colourful for that. The rest is bare. */
const chin = (light: number, vivid: number, count = 80): Look[] =>
  Array.from({ length: count }, (_, i) => (i % 4 ? { light: CHEEKS.light * (0.8 + 0.002 * i), vivid: CHEEKS.vivid } : { light: CHEEKS.light * light, vivid: CHEEKS.vivid * vivid }))

describe('a beard that grows on the chin alone', () => {
  it('is found when a part of the chin is dark and has lost its colour', () => {
    // black on a bright photo, auburn, black in the shade, light brown
    for (const [light, vivid] of [[0.24, 0.34], [0.1, 0.99], [0.37, -0.15], [0.08, 0.3]]) expect(beardOnChin(chin(light, vivid), CHEEKS)).toBeGreaterThan(0.9)
  })

  it('is not made of shade, which makes skin more colourful', () => {
    for (const [light, vivid] of [[0.47, 1.23], [0.45, 1.22], [0.55, 1.19], [0.58, 0.98], [0.5, 0.89], [0.5, 1.14], [0.54, 0.82]]) expect(beardOnChin(chin(light, vivid), CHEEKS)).toBeLessThan(0.1)
  })

  it('needs more than a few places', () => {
    expect(beardOnChin(chin(0.1, 0.3, 10), CHEEKS)).toBe(0)
  })
})

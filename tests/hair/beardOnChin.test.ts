import { describe, expect, it } from 'vitest'
import { beardAlongJaw, beardOnChin, type Look } from '@/hair/photoBeard'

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

describe('a beard along the edge of the jaw', () => {
  it('is dark and colourless on both halves of the jaw and below the chin', () => {
    expect(beardAlongJaw([chin(0.27, 0.38, 32), chin(0.16, 0.54, 18)], chin(0.14, 0.34), CHEEKS)).toBeGreaterThan(0.9)
  })

  it('is not made of the shade below the chin, nor of hair or a hand beside one cheek', () => {
    // shade of the chin, a dark collar behind it, red hair along one cheek, all of them on real people without a beard
    for (const [right, left, below] of [[[0.6, 1.58], [0.06, 1.96], [0.09, 2.11]], [[0.12, 1.18], [0.9, 1], [0.07, 0.5]], [[0.75, 0.8], [0.29, 0.93], [0.36, 0.85]], [[0.4, 0.75], [0.6, 0.91], [0.38, 0.82]]])
      expect(beardAlongJaw([chin(right[0], right[1], 30), chin(left[0], left[1], 17)], chin(below[0], below[1]), CHEEKS)).toBeLessThan(0.1)
  })

  it('is not told from a half that hardly shows', () => {
    expect(beardAlongJaw([chin(0.1, 0.3, 8), []], chin(0.1, 0.3), CHEEKS)).toBe(0)
  })
})

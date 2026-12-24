import { describe, expect, it } from 'vitest'
import { keepMarks } from '@/bake/marks'
import type { Roll } from '@/bake/unroll'
import { linearToLab } from '@/core/image'
import { TRUNK } from '@/fit/shell'

const [W, H] = [200, 160]
const roll: Roll = { part: TRUNK, columns: W, rows: H, triangle: new Int32Array(W * H), b1: new Float32Array(1), b2: new Float32Array(1), near: new Int32Array(1), arc: new Float32Array(1), girth: new Float32Array(1), high: 1, low: 0 }
const [TWEED, BLUE] = [[0.3, 0.2, 0.1], [0.02, 0.06, 0.2]]

/** Tweed with a square of blue, all of which another step then takes for tweed in blue light. */
const run = (left: number) => {
  const square = (i: number) => i % W >= left && i % W < left + 18 && i >= 60 * W && i < 78 * W
  const colour = (i: number) => (square(i) ? BLUE : TWEED)
  const own = Float32Array.from({ length: W * H * 3 }, (_, o) => colour((o / 3) | 0)[o % 3])
  const lab = new Float32Array(W * H * 3)
  const look = { roll, known: Uint8Array.from({ length: W * H }, (_, i) => (i % W > 40 && i % W < 160 ? 1 : 0)), label: new Int8Array(W * H), own, lit: new Float32Array(W * H * 3).fill(1), lab }
  const restore = keepMarks(look, 0)
  for (let o = 0; o < own.length; o++) {
    const photo = own[o]
    own[o] = 0.8 * TWEED[o % 3]
    look.lit[o] = photo / own[o]
  }
  restore()
  const at = (69 * W + left + 9) * 3
  return { own, lit: look.lit, lab, at }
}

describe('marks on a garment', () => {
  it('keep their colour and take the light of the cloth around them', () => {
    const { own, lit, lab, at } = run(90)
    for (let k = 0; k < 3; k++) {
      expect(own[at + k]).toBeCloseTo(0.8 * BLUE[k], 2)
      expect(own[at + k] * lit[at + k]).toBeCloseTo(BLUE[k], 4)
      expect(lab[at + k]).toBeCloseTo(linearToLab(own[at], own[at + 1], own[at + 2])[k], 3)
      // the cloth itself stays as it was made
      expect(own[(20 * W + 100) * 3 + k]).toBeCloseTo(0.8 * TWEED[k], 5)
    }
  })

  it('are none at the edge of what the photo shows, where the background mixes in', () => {
    const { own, at } = run(41)
    expect(own[at + 2]).toBeCloseTo(0.8 * TWEED[2], 5)
  })
})

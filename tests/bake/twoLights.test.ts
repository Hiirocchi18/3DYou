import { describe, expect, it } from 'vitest'
import { oneCoat } from '@/bake/twoLights'
import type { Look } from '@/bake/look'
import { TRUNK } from '@/fit/shell'

const [W, H] = [100, 60]

/** A coat with one colour left and another right of the middle, or above and below it. */
function coat(one: number[], two: number[], across = false): Look {
  const n = W * H
  const first = (i: number) => (across ? i / W < H / 2 : i % W < W / 2 - 5)
  return {
    roll: { part: TRUNK, columns: W, rows: H },
    known: new Uint8Array(n).fill(1),
    label: new Int8Array(n),
    hint: new Uint8Array(n),
    own: Float32Array.from({ length: n * 3 }, (_, o) => (first(Math.floor(o / 3)) ? one : two)[o % 3]),
    lit: new Float32Array(n * 3).fill(1),
    lab: new Float32Array(n * 3),
  } as unknown as Look
}
const [salmon, pink, blue] = [[0.6, 0.33, 0.22], [0.36, 0.26, 0.25], [0.1, 0.16, 0.45]]

describe('a coat between two lights', () => {
  it('has one colour, and the photo stays what it is', () => {
    const look = coat(salmon, pink)
    expect(oneCoat([look], 0)).toBe(true)
    const cell = (30 * W + 15) * 3
    for (let k = 0; k < 3; k++) {
      expect(look.own[cell + k]).toBeCloseTo(pink[k], 2)
      expect(look.own[cell + k] * look.lit[cell + k]).toBeCloseTo(salmon[k], 3)
    }
  })
  it('is not a jumper of two halves above each other, nor one of two dyes', () => {
    expect(oneCoat([coat(salmon, pink, true)], 0)).toBe(false)
    expect(oneCoat([coat(salmon, blue)], 0)).toBe(false)
  })
})

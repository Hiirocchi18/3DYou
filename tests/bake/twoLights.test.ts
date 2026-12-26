import { describe, expect, it } from 'vitest'
import { oneCoat } from '@/bake/twoLights'
import type { Look } from '@/bake/look'
import { ARM_L, ARM_R, TRUNK } from '@/fit/shell'

const W = 100

/** A coat with one colour left and another right of the middle, or above and below it. */
function coat(one: number[], two: number[], across = false, part = TRUNK, H = 60): Look {
  const n = W * H
  const first = (i: number) => (across ? i / W < H / 2 : i % W < W / 2 - 5)
  return {
    roll: { part, columns: W, rows: H },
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
  it('has one sleeve in the lamp, not two sleeves of their own', () => {
    const sleeve = (part: number, colour: number[]) => coat(colour, colour, false, part, 6)
    const lamp = sleeve(ARM_R, salmon)
    expect(oneCoat([coat(pink, pink), sleeve(ARM_L, pink), lamp], 0)).toBe(true)
    for (let k = 0; k < 3; k++) expect(lamp.own[900 + k]).toBeCloseTo(pink[k], 2)
    expect(oneCoat([coat(pink, pink), sleeve(ARM_L, salmon), sleeve(ARM_R, salmon)], 0)).toBe(false)
    // nor when the photo shows only the middle of the front
    const front = coat(pink, pink)
    front.known.forEach((_, i) => (front.known[i] = i % W > 25 && i % W < 75 ? 1 : 0))
    expect(oneCoat([front, sleeve(ARM_L, salmon), sleeve(ARM_R, salmon)], 0)).toBe(false)
  })
})

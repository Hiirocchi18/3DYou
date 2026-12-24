import { describe, expect, it } from 'vitest'
import { sortBorder, withoutWatches } from '@/bake/borders'
import { apart } from '@/bake/back'
import { aroundNeck, withoutScarf } from '@/bake/scarf'
import type { Roll } from '@/bake/unroll'
import { linearToLab } from '@/core/image'
import { ARM_L, LEG_L, TRUNK } from '@/fit/shell'

const rollOf = (part: number, columns: number, rows: number): Roll => ({ part, columns, rows, triangle: new Int32Array(columns * rows), b1: new Float32Array(1), b2: new Float32Array(1), near: new Int32Array(1), arc: new Float32Array(1), girth: new Float32Array(1), high: 1, low: 0 })
const [WHITE, GREEN] = [[0.8, 0.8, 0.78], [0.02, 0.08, 0.04]]
const painted = (cells: number, colour: (i: number) => number[]) => {
  const own = Float32Array.from({ length: cells * 3 }, (_, o) => colour((o / 3) | 0)[o % 3])
  return { own, lab: Float32Array.from({ length: cells * 3 }, (_, o) => linearToLab(...(colour((o / 3) | 0) as [number, number, number]))[o % 3]) }
}

describe('a scarf', () => {
  const [W, H] = [200, 160]
  const run = (throat: number[]) => {
    const roll = rollOf(TRUNK, W, H)
    for (let r = 50; r < 90; r++) for (const c of [45, 46, 155]) roll.triangle[r * W + c] = -1
    const front = (i: number) => i % W > 60 && i % W < 140
    const known = Uint8Array.from({ length: W * H }, (_, i) => (front(i) ? 1 : 0))
    const tone = Float32Array.from({ length: W * H * 3 }, (_, o) => WHITE[o % 3])
    const mask = aroundNeck({ roll, known, ...painted(W * H, (i) => (i < 60 * W ? throat : WHITE)) }, new Int8Array(W * H), tone, [WHITE])
    return { mask, nape: tone[(10 * W + 10) * 3], back: tone[(80 * W + 10) * 3] }
  }
  it('goes on around the neck, and the jumper below it stays what it is', () => {
    const { mask, nape, back } = run(GREEN)
    expect(mask).not.toBeNull()
    expect(nape).toBeCloseTo(GREEN[0], 2)
    expect(back).toBeCloseTo(WHITE[0], 2)
  })
  it('is not seen in a high collar', () => {
    expect(run(WHITE).mask).toBeNull()
  })
})

describe('what is worn on a wrist', () => {
  const [W, H] = [60, 200]
  const run = (from: number, to: number, sleeve: number) => {
    const label = Int8Array.from({ length: W * H }, (_, i) => ((i / W | 0) < sleeve || ((i / W | 0) >= from && (i / W | 0) < to) ? 0 : -1))
    withoutWatches({ roll: rollOf(ARM_L, W, H), known: new Uint8Array(W * H).fill(1), label })
    return [label[5 * W], label[(from + 2) * W]]
  }
  it('is no sleeve when the arm above is bare', () => {
    expect(run(150, 165, 40)).toEqual([0, -1])
  })
  it('stays when it is a long glove or the sleeve itself', () => {
    expect(run(120, 195, 40)).toEqual([0, 0])
    expect(run(150, 165, 150)).toEqual([0, 0])
  })
})

describe('the border between two garments', () => {
  it('follows their colours', () => {
    const [W, H] = [60, 100]
    const known = new Uint8Array(W * H).fill(1)
    // the jumper reaches down to row 60, but was only found down to row 50 on one side
    const label = Int8Array.from({ length: W * H }, (_, i) => ((i / W | 0) < (i % W < 20 ? 50 : 60) ? 0 : 1))
    const look = { roll: rollOf(LEG_L, W, H), known, label, ...painted(W * H, (i) => ((i / W | 0) < 60 ? WHITE : GREEN)) }
    sortBorder([look], 2)
    expect([label[55 * W + 5], label[65 * W + 5]]).toEqual([0, 1])
  })
})

describe('a scarf that hangs aslant over a coat', () => {
  const side = (from: number, to: number) => Array.from({ length: 200 }, (_, r) => ({ label: 0, near: r >= from && r < to ? WHITE : GREEN, wide: r >= from && r < to ? WHITE : GREEN }))

  it('does not run around the back', () => {
    const sides = [side(10, 100), side(40, 180)]
    withoutScarf(sides, [GREEN], apart)
    expect(sides.flat().every((e) => e.wide === GREEN && e.near === GREEN)).toBe(true)
  })

  it('is not mistaken for a band of a jumper, which lies level', () => {
    const sides = [side(40, 80), side(46, 84)]
    withoutScarf(sides, [GREEN], apart)
    expect(sides[0][60].wide).toBe(WHITE)
  })
})

import { describe, expect, it } from 'vitest'
import { levelHem, rename, withoutIslands, withoutThings } from '@/bake/borders'
import type { Look } from '@/bake/look'
import { drawStripes } from '@/bake/stripe'
import type { Roll } from '@/bake/unroll'
import { linearToLab } from '@/core/image'
import { LEG_L, TRUNK } from '@/fit/shell'

const rollOf = (part: number, columns: number, rows: number): Roll => ({ part, columns, rows, triangle: new Int32Array(columns * rows), b1: new Float32Array(1), b2: new Float32Array(1), near: new Int32Array(1), arc: new Float32Array(1), girth: new Float32Array(1), high: 1, low: 0 })

describe('pieces of a garment', () => {
  const W = 100
  const H = 120
  /** A top above crossed arms, and below them trousers with an area that looks like the top. */
  const below = (from: number, to: number) => {
    const at = (i: number) => ({ c: i % W, r: (i / W) | 0 })
    const known = Uint8Array.from({ length: W * H }, (_, i) => (at(i).r < 50 || at(i).r >= 80 ? 1 : 0))
    const label = Int8Array.from({ length: W * H }, (_, i) => (at(i).r < 50 || (at(i).r < 110 && at(i).c >= from && at(i).c < to) ? 0 : 1))
    rename({ roll: rollOf(TRUNK, W, H), known, label })
    return label[90 * W + from + 2]
  }
  it('that crossed arms cut off stay what they are, highlights go to the trousers', () => {
    expect(below(10, 60)).toBe(0)
    expect(below(30, 36)).toBe(1)
  })
})

describe('bare skin on the trunk', () => {
  const [W, H] = [120, 150]
  /** A short top, trousers from row 83 on, and skin between the two in the columns given; the photo shows columns 20 to 90. */
  const bare = (from: number, to: number, trousers = 1) => {
    const at = (i: number) => ({ c: i % W, r: (i / W) | 0 })
    const known = Uint8Array.from({ length: W * H }, (_, i) => (at(i).c >= 20 && at(i).c < 90 ? 1 : 0))
    const label = Int8Array.from({ length: W * H }, (_, i) => (at(i).r >= 68 && at(i).r < 83 && at(i).c >= from && at(i).c < to ? -1 : at(i).r < 76 ? 0 : trousers))
    const firm = known.slice()
    withoutIslands({ roll: rollOf(TRUNK, W, H), known, firm, label })
    return known[75 * W + ((from + to) >> 1)]
  }
  it('is a waist where it goes along the border of two garments, and otherwise a finger', () => {
    expect(bare(24, 88)).toBe(1)
    expect(bare(50, 90)).toBe(1)
    expect(bare(40, 56)).toBe(0)
    // a hand that lies on a dress
    expect(bare(30, 80, 0)).toBe(0)
  })
})

describe('something dark at the side of pale trousers', () => {
  const [W, H] = [100, 120]
  const run = (left: number, light: number) => {
    const cells = Array.from({ length: W * H }, (_, i) => i)
    const known = Uint8Array.from(cells, (i) => (i % W >= 20 && i % W < 80 ? 1 : 0))
    const spot = (i: number) => i % W >= left && i % W < left + 10 && i >= 20 * W && i < 50 * W
    const three = (of: (i: number) => number) => Float32Array.from(cells.flatMap((i) => [of(i), of(i), of(i)]))
    withoutThings({ roll: rollOf(LEG_L, W, H), known, firm: known.slice(), label: new Int8Array(W * H).fill(1), hint: new Uint8Array(W * H), own: three(() => 0.8), lit: three((i) => (spot(i) ? light : 1)), drawn: three(() => 3) }, 1)
    return known[35 * W + left + 5]
  }
  it('is no part of them, a shadow and a pocket in the middle are', () => {
    expect(run(70, 0.35)).toBe(0)
    expect(run(70, 0.6)).toBe(1)
    expect(run(45, 0.15)).toBe(1)
  })
})

describe('the hem at the end of the trunk', () => {
  const run = (over: boolean) => {
    const W = 60
    const trunk = { look: { roll: rollOf(TRUNK, W, 80), known: new Uint8Array(W * 80) }, back: { label: new Int8Array(W * 80), tone: new Float32Array(W * 80 * 3) } }
    const leg = () => ({ look: { roll: rollOf(LEG_L, W, 80), known: new Uint8Array(W * 80) }, back: { label: new Int8Array(W * 80).fill(1), tone: new Float32Array(W * 80 * 3) } })
    levelHem(trunk, [leg(), leg()], { leg: new Uint8Array(W), column: Int32Array.from({ length: W }, (_, c) => c) }, () => over)
    return trunk.back.label
  }
  it('stays above the ragged border to the legs, but only over what lies below it', () => {
    expect(run(true)[79 * 60 + 5]).toBe(1)
    expect(run(true)[60 * 60 + 5]).toBe(0)
    expect(run(false)[79 * 60 + 5]).toBe(0)
  })
})

describe('stripes', () => {
  /** Black trousers with a blue edge that begins at once or comes slowly. */
  const painted = (soft: number) => {
    const [W, H] = [120, 120]
    const cells = W * H
    const looks = [0, 1, 2, 3, 4].map((part) => {
      const own = new Float32Array(cells * 3)
      const lab = new Float32Array(cells * 3)
      for (let i = 0; i < cells; i++) {
        const blue = part === LEG_L ? Math.min(1, Math.max(0, ((i % W) - 78) / soft)) : 0
        own.set([0.01, 0.01 + 0.04 * blue, 0.012 + 0.25 * blue], i * 3)
        lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
      }
      const known = Uint8Array.from({ length: cells }, (_, i) => (i % W > 30 && i % W < 90 ? 1 : 0))
      return { roll: rollOf(part, W, H), known, firm: known.slice(), label: new Int8Array(cells), own, lab } as unknown as Look
    })
    drawStripes(looks, 1)
    return Boolean(looks[LEG_L].paint)
  }
  it('are sewn on, while the sky only tints an edge', () => {
    expect(painted(0.5)).toBe(true)
    expect(painted(14)).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import type { Look } from '@/bake/look'
import { emptyFill } from '@/bake/quilt'
import { evenRim, ringsFrom, softenRim } from '@/bake/rim'
import { LEG_L } from '@/fit/shell'

const [W, H] = [120, 60]
const cells = W * H
const known = (c: number) => c >= 30 && c < 90

function leg(colour: (c: number) => number[]): Look {
  const own = new Float32Array(cells * 3)
  for (let i = 0; i < cells; i++) own.set(colour(i % W), i * 3)
  return {
    roll: { part: LEG_L, columns: W, rows: H, triangle: new Int32Array(cells) },
    known: Uint8Array.from({ length: cells }, (_, i) => (known(i % W) ? 1 : 0)),
    label: new Int8Array(cells).fill(0),
    own,
    lit: new Float32Array(cells * 3).fill(1),
    lab: new Float32Array(cells * 3),
  } as unknown as Look
}

describe('the rim of what the photo shows', () => {
  it('counts steps around the limb', () => {
    const marked = new Uint8Array(cells)
    marked[10 * W] = 1
    const { steps, from } = ringsFrom(marked, () => true, W, H, 5)
    expect(steps[10 * W + W - 2]).toBe(2)
    expect(from[10 * W + W - 2]).toBe(10 * W)
    expect(from[10 * W + 7]).toBe(-1)
  })

  it('takes its shade as light, and the photo stays what it was', () => {
    const shade = (c: number) => (c < 34 ? 0.4 : 1)
    const look = leg((c) => [0.3 * shade(c), 0.36 * shade(c), 0.42 * shade(c)])
    const before = look.own.slice()
    evenRim(look, 0)
    const i = 30 * W + 31
    expect(look.own[i * 3]).toBeGreaterThan(0.24)
    for (let k = 0; k < 3; k++) expect(look.own[i * 3 + k] * look.lit[i * 3 + k]).toBeCloseTo(before[i * 3 + k], 4)
    expect(look.own[(30 * W + 60) * 3]).toBeCloseTo(0.3, 5)
  })

  it('leaves white stripes at the side of a leg alone', () => {
    const look = leg((c) => (c < 38 ? [0.85, 0.85, 0.85] : [0.03, 0.03, 0.04]))
    evenRim(look, 0)
    expect(look.own[(30 * W + 32) * 3]).toBeCloseTo(0.85, 3)
  })

  it('leaves a grey shirt grey that goes over slowly into a black jacket', () => {
    const look = leg((c) => [0, 0, 0].map(() => 0.4 * Math.exp(-3.8 * Math.min(1, Math.max(0, (c - 33) / 37)))))
    evenRim(look, 0)
    expect(look.own[(30 * W + 34) * 3]).toBeCloseTo(0.4 * Math.exp(-3.8 / 37), 3)
  })

  it.each([['into the same cloth', 0.3, true], ['but not from a white scarf into a black coat', 0.004, false]])('fades from the visible side %s', (_, coat, soft) => {
    const look = leg(() => [0.3, 0.3, 0.3])
    const fill = emptyFill(cells)
    for (let i = 0; i < cells; i++) {
      fill.share[i] = 1
      fill.r1[i] = (i / W) | 0
      fill.c1[i] = known(i % W) ? i % W : 60
    }
    softenRim(look, look.label, fill, Float32Array.from({ length: cells * 3 }, (_, o) => (known(((o / 3) | 0) % W) ? 0.3 : coat)))
    const shares = [30, 32, 34, 40].map((c) => fill.share[20 * W + c])
    if (!soft) return expect(shares).toEqual([1, 1, 1, 1])
    expect(shares[0]).toBeLessThan(0.2)
    expect(shares[1]).toBeGreaterThan(shares[0])
    expect(shares[2]).toBeGreaterThan(shares[1])
    expect(shares[3]).toBe(1)
    expect(fill.c2[20 * W + 31]).toBe(62)
  })
})

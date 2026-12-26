import { describe, expect, it } from 'vitest'
import { sheer, withoutPeeps, withoutShirt } from '@/bake/back'
import { goesDown } from '@/bake/goesDown'

const MAROON = [0.05, 0.01, 0.015]
const BEIGE = [0.75, 0.6, 0.5]
const HALF = BEIGE.map((v, k) => (v + MAROON[k]) / 2)

describe('an open jacket over a blouse', () => {
  it('has no pale bands on its back where little of its sides shows', () => {
    const ends = Array.from({ length: 80 }, (_, r) => ({ label: 0, near: MAROON, wide: r > 30 && r < 38 ? HALF : MAROON }))
    withoutShirt(ends, ends.map(() => ({ label: 0, wide: BEIGE })))
    ends.forEach((end) => expect(end.wide).toEqual(MAROON))
  })

  const [W, H] = [60, 60]
  const patch = (colour: number[], rim = 0) => {
    const at = (i: number) => Math.abs((i % W) - 30) < 5 && Math.abs(Math.floor(i / W) - 30) < 5
    const look = {
      roll: { columns: W, rows: H, triangle: new Int32Array(W * H) },
      // nothing is certain right around the patch
      known: Uint8Array.from({ length: W * H }, (_, i) => (at(i) || Math.max(Math.abs((i % W) - 30), Math.abs(Math.floor(i / W) - 30)) > 4 + rim ? 1 : 0)),
      firm: new Uint8Array(W * H).fill(1),
      own: Float32Array.from({ length: W * H * 3 }, (_, o) => (at((o / 3) | 0) ? colour : BEIGE)[o % 3]),
    }
    const back = { label: Int8Array.from({ length: W * H }, (_, i) => (at(i) ? -1 : 0)), tone: new Float32Array(W * H * 3) }
    withoutPeeps(look as never, back, [MAROON])
    return { look, back, middle: 30 * W + 30 }
  }
  it('stays as it is where the blouse is so sheer that it looks like skin', () => {
    const { look, back, middle } = patch(BEIGE.map((v) => v * 0.9))
    expect(back.label[middle]).toBe(0)
    expect(look.known[middle]).toBe(1)
  })
  it('stays as it is also where its edge is uncertain', () => {
    const { look, back, middle } = patch(BEIGE.map((v) => v * 0.9), 3)
    expect(back.label[middle]).toBe(0)
    expect(look.known[middle]).toBe(1)
    expect(back.tone[middle * 3]).toBeCloseTo(BEIGE[0])
  })
  it('keeps a part of the blouse that the networks take for skin, but not a hand', () => {
    const run = (colour: number[]) => {
      const { look, middle } = patch(colour, 2)
      const seen = { ...look, label: Int8Array.from({ length: W * H }, (_, i) => (Math.abs((i % W) - 30) < 5 && Math.abs(Math.floor(i / W) - 30) < 5 ? -1 : 0)) }
      seen.known[middle] = 0
      sheer(seen as never)
      return [seen.label[middle], seen.known[middle]]
    }
    expect(run(BEIGE.map((v) => v * 0.9))).toEqual([0, 1])
    expect(run([0.25, 0.1, 0.05])).toEqual([-1, 0])
  })
  it('gets the colour of the blouse, not of the jacket, where a forearm left its skin', () => {
    const { look, back, middle } = patch([0.25, 0.1, 0.05])
    expect(look.known[middle]).toBe(0)
    expect(back.tone[middle * 3]).toBeCloseTo(BEIGE[0])
  })
})

describe('a photo that ends at the belly', () => {
  const [W, H] = [120, 90]
  const run = (shirt: number[]) => {
    const colour = (c: number) => (Math.abs(c - 60) < 12 ? shirt : MAROON)
    const known = Uint8Array.from({ length: W * H }, (_, i) => (Math.abs((i % W) - 60) < 24 && i < 60 * W ? 1 : 0))
    const tone = Float32Array.from({ length: W * H * 3 }, (_, o) => (known[(o / 3) | 0] ? colour(((o / 3) | 0) % W) : MAROON)[o % 3])
    const changed = goesDown({ roll: { columns: W, rows: H }, known }, Int8Array.from({ length: W * H }, (_, i) => (i < 80 * W ? 0 : -1)), tone)
    return { changed, at: (c: number, r: number) => tone[(r * W + c) * 3] }
  }
  it('lets the shirt in an open jacket go on down to its hem', () => {
    const { at } = run(BEIGE)
    expect(at(60, 75)).toBeCloseTo(BEIGE[0])
    expect(at(80, 75)).toBeCloseTo(MAROON[0])
    expect(at(60, 85)).toBeCloseTo(MAROON[0])
  })
  it('leaves one cloth alone', () => expect(run(MAROON).changed).toBe(0))
})

import { describe, expect, it } from 'vitest'
import { dotsOf, withoutStrap } from '@/bake/dots'
import { TRUNK } from '@/fit/shell'

const [W, H] = [160, 120]
const look = (light: (c: number, r: number) => number) => ({
  roll: { part: TRUNK, columns: W, rows: H },
  known: new Uint8Array(W * H).fill(1),
  label: new Int8Array(W * H),
  lab: Float32Array.from({ length: W * H * 3 }, (_, o) => (o % 3 ? 0 : light(((o / 3) | 0) % W, Math.floor(o / 3 / W)))),
})

describe('a pattern of spots', () => {
  it('is found on a pale jumper', () => {
    const dots = dotsOf([look((c, r) => ((c % 16) - 8) ** 2 + ((r % 16) - 8) ** 2 < 10 ? 15 : 75)] as never, 0)
    expect(dots?.[0]?.[24 * W + 24]).toBe(1)
    expect(dots?.[0]?.[16 * W + 16]).toBe(0)
  })

  it('is no fold, no stripe and no single badge', () => {
    expect(dotsOf([look((c) => (c % 16 < 4 ? 15 : 75))] as never, 0)).toBeNull()
    expect(dotsOf([look((c, r) => (Math.hypot(c - 80, r - 60) < 6 ? 15 : 75))] as never, 0)).toBeNull()
  })

  it('goes on below the strap of a bag, and not below the dark line of a belt', () => {
    const cloth = { ...look((c, r) => ((c >= 70 && c < 78 && r < 70) || (r >= 100 && r < 104) || ((c % 16) - 8) ** 2 + ((r % 16) - 8) ** 2 < 10 ? 15 : 75)), firm: new Uint8Array(W * H).fill(1) }
    const dots = dotsOf([cloth] as never, 0)
    withoutStrap(cloth as never, 0, dots![0]!)
    expect(cloth.known[40 * W + 74]).toBe(0)
    expect(cloth.known[102 * W + 20]).toBe(1)
    expect(cloth.known[24 * W + 24]).toBe(1)
  })

  it('leaves a plaid whole: squares of another colour are no straps', () => {
    // red squares on brown, with a bright spot where the lines cross
    const spot = (c: number, r: number) => c % 16 < 3 && r % 16 < 3
    const red = (c: number, r: number) => ((c >> 3) & 1) === 1 && ((r >> 3) & 1) === 1
    const cloth = { ...look((c, r) => (spot(c, r) ? 80 : red(c, r) ? 34 : 25)), firm: new Uint8Array(W * H).fill(1) }
    for (let i = 0; i < W * H; i++) if (red(i % W, (i / W) | 0)) cloth.lab.set([45, 25], i * 3 + 1)
    const dots = dotsOf([cloth] as never, 0)
    expect(dots).not.toBeNull()
    withoutStrap(cloth as never, 0, dots![0]!)
    expect(cloth.known.every((k) => k === 1)).toBe(true)
  })
})

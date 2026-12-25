import { describe, expect, it } from 'vitest'
import { dotsOf } from '@/bake/dots'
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
})

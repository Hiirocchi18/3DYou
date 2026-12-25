import { describe, expect, it } from 'vitest'
import { moveAt, trimOf } from '@/bake/shoeTrim'

const COLUMNS = 16
/** A tube of rings, 40 pixels wide around x = 100, from the height 0 to 0.2 m, at 5 pixels per centimetre. */
const rings = Array.from({ length: 21 }, (_, r) => Array.from({ length: COLUMNS + 1 }, (_, c) => [100 + 20 * Math.cos((c / COLUMNS) * 2 * Math.PI), 200 - r * 5, 1]).flat()).flat()
const heights = Array.from({ length: 21 }, (_, r) => Array<number>(COLUMNS + 1).fill(r * 0.01)).flat()

describe('the shaft in the photo', () => {
  it('is followed when it stands beside the mesh', () => {
    const rows = trimOf(rings, heights, COLUMNS, (x) => x >= 72 && x < 116)
    expect(moveAt(rows, 80, 120, 0.16)).toBeCloseTo(-9, 0)
    expect(moveAt(rows, 120, 120, 0.16)).toBeCloseTo(-5, 0)
    expect(moveAt(rows, 80, 180, 0.04)).toBe(0)
  })

  it('is as wide as the mesh where another leg goes on beside it', () => {
    const rows = trimOf(rings, heights, COLUMNS, (x) => x >= 76)
    expect(moveAt(rows, 80, 120, 0.16)).toBeCloseTo(moveAt(rows, 120, 120, 0.16), 5)
  })
})

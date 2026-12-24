import { describe, expect, it } from 'vitest'
import type { Strands } from '@/avatar/types'
import { coarse, FINE, firstStrands, POINTS, refine } from '@/hair/strands'

const count = 3
const straight = (): Strands => ({
  count,
  points: POINTS,
  positions: Float32Array.from({ length: count * POINTS * 3 }, (_, i) => (i % 3 === 1 ? -(Math.floor(i / 3) % POINTS) * 0.01 : Math.floor(i / 3 / POINTS))),
  colors: Uint8Array.from({ length: count * POINTS * 3 }, (_, i) => i % 200),
  radii: new Float32Array(count).fill(0.0001),
  roots: new Uint16Array(count * 3),
})

describe('colours halfway between the points of a strand', () => {
  it('lie on the strand and are taken out again', () => {
    const hair = straight()
    const fine = refine(hair, new Uint8Array(hair.colors.length).fill(222))
    expect(fine.points).toBe(FINE)
    expect(fine.colors.length).toBe(fine.positions.length)
    // halfway down the first pieces of the second strand, on a curve that is a little shorter at the root
    expect(fine.positions[(FINE + 1) * 3 + 1]).toBeCloseTo(-0.0044, 3)
    expect(fine.positions[(FINE + 3) * 3 + 1]).toBeCloseTo(-0.015, 5)
    expect(fine.colors[(FINE + 1) * 3]).toBe(222)
    const back = coarse(fine)
    expect(back.strands.positions).toEqual(hair.positions)
    expect(back.strands.colors).toEqual(hair.colors)
    expect(back.fine).toBe(fine.colors)
    // the worker finds the plan of hair it knows by the strands themselves
    expect(coarse(fine).strands).toBe(back.strands)
    expect(coarse(firstStrands(fine, 0.67)).strands.count).toBe(2)
  })

  it('are left out where a source has none', () => {
    const hair = straight()
    expect(coarse(hair)).toEqual({ strands: hair, fine: null })
    expect(() => coarse({ ...hair, points: 30 })).toThrow()
  })
})

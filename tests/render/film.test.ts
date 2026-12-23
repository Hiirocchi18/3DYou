import { expect, it } from 'vitest'
import { halton } from '@/render/film'

it('spreads the exposures of one picture evenly', () => {
  expect([1, 2, 3, 4].map((i) => halton(i, 2))).toEqual([0.5, 0.25, 0.75, 0.125])
  expect(halton(1, 3)).toBeCloseTo(1 / 3)
  expect(halton(4, 3)).toBeCloseTo(4 / 9)
  for (const base of [2, 3]) {
    const values = Array.from({ length: 24 }, (_, i) => halton(i + 1, base))
    expect(new Set(values).size).toBe(24)
    expect(values.reduce((s, v) => s + v, 0) / 24).toBeCloseTo(0.5, 1)
  }
})

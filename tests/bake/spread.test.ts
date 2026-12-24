import { describe, expect, it } from 'vitest'
import { relax } from '@/bake/spread'

describe('light that spreads over cloth', () => {
  const n = 30
  // a strip of points, each beside the next
  const start = new Uint32Array(n + 1)
  const list: number[] = []
  for (let v = 0; v < n; v++) {
    for (const u of [v - 1, v + 1]) if (u >= 0 && u < n) list.push(u)
    start[v + 1] = list.length
  }

  it('leads from one known place to the next, and to the usual light far away', () => {
    const given = new Float32Array(n * 3)
    const weight = new Float32Array(n)
    given.fill(1, 0, 3)
    given.fill(0.4, 18, 21)
    weight[0] = weight[6] = 1
    const values = given.slice()
    relax(values, given, weight, { start, list }, [0, 0, 0])
    const at = (v: number) => values[v * 3]
    expect(at(0)).toBeGreaterThan(0.9)
    for (let v = 1; v < 6; v++) expect(at(v)).toBeLessThan(at(v - 1))
    expect(at(3)).toBeGreaterThan(0.45)
    expect(at(6)).toBeCloseTo(0.4, 1)
    expect(at(n - 1)).toBeLessThan(0.1)
  })
})

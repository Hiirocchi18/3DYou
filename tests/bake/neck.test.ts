import { describe, expect, it } from 'vitest'
import { collarLine } from '@/bake/neck'

describe('collarLine', () => {
  const W = 200
  it('cuts off a shard and keeps the collar', () => {
    const edge = Float32Array.from({ length: W }, (_, c) => (c > 60 && c < 68 ? 5 : c > 100 && c < 150 ? 20 : 30))
    const line = collarLine(edge)
    expect(line[64]).toBeGreaterThan(28)
    expect(line[125]).toBeCloseTo(20)
    expect(line[10]).toBeCloseTo(30)
  })

  it('leaves columns without cloth alone', () => {
    expect(collarLine(new Float32Array(W).fill(-1))[7]).toBe(-1)
  })
})

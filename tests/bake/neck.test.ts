import { describe, expect, it } from 'vitest'
import { collarLine, withoutDips } from '@/bake/neck'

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

describe('withoutDips', () => {
  const W = 200
  const edge = Float32Array.from({ length: W }, (_, c) => (c >= 90 && c < 110 ? 45 : 20))

  it('lets a collar go on where hair hides it', () => {
    const line = withoutDips(edge, () => false)
    expect(line[100]).toBe(20)
    expect(line[10]).toBe(20)
  })

  it('leaves an open neck open', () => {
    expect(withoutDips(edge, (r, c) => c === 100 && r === 30)[100]).toBe(45)
    // wider than what hair hides
    const wide = Float32Array.from({ length: W }, (_, c) => (c >= 60 && c < 140 ? 45 : 20))
    expect(withoutDips(wide, () => false)[100]).toBe(45)
  })
})

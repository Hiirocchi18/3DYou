import { describe, expect, it } from 'vitest'
import type { Roll } from '@/bake/unroll'
import { collarLine, overShoulders, quietEdge, withoutDips, withoutDarkGaps } from '@/bake/neck'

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

describe('overShoulders', () => {
  it('keeps the opening of the front away from the armholes', () => {
    const line = overShoulders(Int16Array.from({ length: 200 }, (_, c) => (c >= 40 && c < 60 ? 50 : -1)))
    expect(line[50]).toBeLessThan(40)
    expect(line[70]).toBeGreaterThan(line[60])
    expect(line[70] - line[60]).toBeLessThan(15)
    expect(line[150]).toBe(Infinity)
  })
})

describe('withoutDarkGaps', () => {
  it('forgets the colour of light cloth between dark hair, not the cloth, and leaves a print', () => {
    const [W, H] = [80, 100]
    const known = Uint8Array.from({ length: W * H }, (_, i) => (i % W < 52 || (i % W < 60 && Math.floor(i / W) >= 20 && Math.floor(i / W) < 30) ? 1 : 0))
    const dark = (i: number) => (i % W >= 52 && i % W < 60 && Math.floor(i / W) >= 20 && Math.floor(i / W) < 30) || (i % W >= 20 && i % W < 28 && Math.floor(i / W) >= 50 && Math.floor(i / W) < 58)
    const own = Float32Array.from({ length: W * H * 3 }, (_, k) => (dark(Math.floor(k / 3)) ? 0.01 : 0.8))
    const label = new Int8Array(W * H)
    const tone = own.slice()
    withoutDarkGaps({ roll: { columns: W, rows: H } as Roll, known, firm: known.slice(), own }, { label, tone }, new Set([0]))
    const at = (c: number, r: number) => r * W + c
    expect(known[at(55, 25)]).toBe(0)
    expect(label[at(55, 25)]).toBe(0)
    expect(tone[at(55, 25) * 3]).toBeCloseTo(0.8)
    expect(known[at(24, 54)]).toBe(1)
    expect(known[at(30, 25)]).toBe(1)
  })
})

describe('quietEdge', () => {
  it('evens what nobody sees and leaves the rest', () => {
    const edge = Int16Array.from({ length: 100 }, (_, c) => (c < 40 ? 30 : c % 6 < 3 ? 20 : 26))
    const line = quietEdge(edge, (c) => c < 40)
    expect(line[39]).toBe(30)
    expect(Math.abs(line[70] - line[73])).toBeLessThan(1)
    expect(line[41]).toBeGreaterThan(line[70])
  })
})

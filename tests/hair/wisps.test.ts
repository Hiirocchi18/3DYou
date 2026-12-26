import { describe, expect, it } from 'vitest'
import { POINTS } from '@/hair/strands'
import { dropWisps } from '@/hair/wisps'

/** Strands that hang down from a height of 1.6 m, each at its own place. */
function hang(places: [number, number][], bend = 0): Float32Array {
  const out = new Float32Array(places.length * POINTS * 3)
  places.forEach(([x, z], s) => {
    for (let i = 0; i < POINTS; i++) {
      const t = i / (POINTS - 1)
      out.set([x + (s === places.length - 1 ? bend * Math.max(0, t - 0.6) : 0), 1.6 - 0.3 * t, z], (s * POINTS + i) * 3)
    }
  })
  return out
}
const lock = Array.from({ length: 60 }, (_, i): [number, number] => [0.05 + (i % 8) * 0.0015, 0.1 + Math.floor(i / 8) * 0.0015])

describe('single hairs over the throat', () => {
  it('go, and locks stay', () => {
    const positions = hang([...lock, [0, 0.12]])
    const all = [...lock, 0].map((_, s) => s)
    const kept = dropWisps(positions, all, 1.5, 0)
    expect(kept).toEqual(all.slice(0, 60))
  })
  it('end where they leave a lock', () => {
    const positions = hang([...lock, [0.055, 0.105]], 0.4)
    expect(dropWisps(positions, [...lock, 0].map((_, s) => s), 1.55, 0)).toHaveLength(61)
    expect(positions[(61 * POINTS - 1) * 3]).toBeLessThan(0.08)
  })
  it('are left alone behind the shoulders and above the chin', () => {
    const positions = hang([[0, -0.1], [0, 0.1]])
    expect(dropWisps(positions, [0], 1.5, 0)).toEqual([0])
    expect(dropWisps(positions, [1], 1.2, 0)).toEqual([1])
  })
  it('go at the temple without touching what hangs over the throat', () => {
    // alone from the start, and one that leaves its lock only below the ear
    const positions = hang([...lock, [0, 0.12], [0.055, 0.105]], 0.4)
    const all = [...lock, 0, 0].map((_, s) => s)
    const end = positions.slice((62 * POINTS - 1) * 3)
    expect(dropWisps(positions, all, 1.58, 0, 1.45)).toEqual(all.filter((s) => s !== 60))
    expect([...positions.subarray((62 * POINTS - 1) * 3)]).toEqual([...end])
  })
})

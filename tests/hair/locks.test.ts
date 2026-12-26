import { describe, expect, it } from 'vitest'
import { pointed } from '@/hair/locks'
import { spike, SPIKE } from '@/hair/regrow'
import { POINTS } from '@/hair/strands'

/** Straight strands side by side in locks of twenty. */
function rows(count: number, length: number, up: number): { positions: Float32Array; lock: Int32Array } {
  const positions = new Float32Array(count * POINTS * 3)
  for (let s = 0; s < count; s++)
    for (let i = 0; i < POINTS; i++) positions.set([0.001 * (s % 20) + 0.05 * Math.floor(s / 20), (up * length * i) / (POINTS - 1), 0], (s * POINTS + i) * 3)
  return { positions, lock: Int32Array.from({ length: count }, (_, s) => Math.floor(s / 20)) }
}

describe('ends of locks', () => {
  it('run out into a point in long hair', () => {
    const { positions, lock } = rows(20, 0.4, -1)
    pointed(positions, lock, Float32Array.from(lock, (_, s) => Math.abs(s - 9.5) / 9.5))
    const wide = (i: number) => {
      const x = Array.from({ length: 20 }, (_, s) => positions[(s * POINTS + i) * 3])
      return Math.max(...x) - Math.min(...x)
    }
    expect(wide(8)).toBeCloseTo(0.019, 3)
    expect(wide(POINTS - 1)).toBeLessThan(0.012)
  })
  it('have heights of their own in short coily hair', () => {
    const { positions, lock } = rows(200, 0.02, 1)
    // skin at the height 0
    spike(positions, lock, { at: (_, y) => y, away: (_x, _y, _z, n) => Object.assign(n, [0, 1, 0]) })
    const tall = Array.from({ length: 200 }, (_, s) => positions[(s * POINTS + POINTS - 1) * 3 + 1])
    expect(Math.max(...tall)).toBeLessThanOrEqual(0.02 + SPIKE + 1e-5)
    expect(Math.max(...tall) - Math.min(...tall)).toBeGreaterThan(SPIKE)
    expect(tall[0]).toBeCloseTo(tall[19], 5)
  })
})

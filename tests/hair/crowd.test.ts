import { describe, expect, it } from 'vitest'
import { leastCrowded } from '@/hair/finish'
import { hash } from '@/hair/scalp'
import { POINTS } from '@/hair/strands'

/** Straight hairs that hang down, `dense` of them in one centimetre and `thin` in another one. */
function hang(dense: number, thin: number): Float32Array {
  const out = new Float32Array((dense + thin) * POINTS * 3)
  for (let s = 0; s < dense + thin; s++)
    for (let i = 0; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      out[o] = (s < dense ? 0 : 0.1) + 0.01 * hash(s)
      out[o + 1] = -0.01 * i
      out[o + 2] = 0.01 * hash(s + 9999)
    }
  return out
}

describe('strands that make room for others', () => {
  it('leave where hair is crowded, not where it is thin', () => {
    const stay = leastCrowded(hang(1800, 200), 2000, [], 1400)
    expect(Math.abs(stay.length - 1400)).toBeLessThan(80)
    expect(stay.filter((s) => s >= 1800).length).toBeGreaterThan(190)
  })

  it('all stay when there is room', () => {
    expect(leastCrowded(hang(30, 10), 40, [], 40)).toHaveLength(40)
  })
})

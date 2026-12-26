import { describe, expect, it } from 'vitest'
import { shoulderOf } from '@/bake/shoulder'

describe('the shoulder of a jacket', () => {
  const [W, H] = [200, 160]
  // the opening of the neck reaches the upper end, the armholes do not
  const hole = (c: number, r: number) => (Math.abs(c - 100) < 25 && r < 20) || (Math.abs(Math.abs(c - 100) - 50) < 12 && r >= 30 && r < 70)
  const shoulder = shoulderOf({ columns: W, rows: H, triangle: Int32Array.from({ length: W * H }, (_, i) => (hole(i % W, Math.floor(i / W)) ? -1 : 0)) })
  it('is the cloth beside the upper part of an armhole', () => {
    expect(shoulder[40 * W + 80]).toBe(1)
    expect(shoulder[24 * W + 50]).toBe(1)
  })
  it('ends above the armpit, below which the arm hides the trunk', () => {
    expect(shoulder[68 * W + 80]).toBe(0)
    expect(shoulder[90 * W + 50]).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import { frayOf, threadAt } from '@/bake/fray'
import type { Look } from '@/bake/look'
import type { Roll } from '@/bake/unroll'
import { LEG_L } from '@/fit/shell'

const [W, H] = [60, 90]
const CLOTH = [35, -5, -30]
const SKIN = [30, 14, 16]

/** A trouser leg seen from the front, with bare skin in the rows from `top` to `end`. */
function leg(top: number, end: number) {
  const roll = { part: LEG_L, columns: W, rows: H } as Roll
  const cells = Array.from({ length: W * H }, (_, i) => ({ c: i % W, r: (i / W) | 0 }))
  const bare = ({ c, r }: { c: number; r: number }) => c > 22 && c < 38 && r >= top && r < end
  const known = Uint8Array.from(cells, ({ c }) => (c > 10 && c < 50 ? 1 : 0))
  const label = Int8Array.from(cells, (at) => (bare(at) ? -1 : 0))
  const lab = Float32Array.from(cells.flatMap((at) => (bare(at) ? SKIN : CLOTH)))
  return { look: { roll, known, label, lab } as unknown as Look, label }
}

describe('torn cloth', () => {
  it('is a hole that the garment closes above and below', () => {
    const { look, label } = leg(30, 50)
    const fray = frayOf(look, label, 0)!
    expect(fray.zone[40 * W + 30]).toBe(1)
    expect(fray.zone[25 * W + 30]).toBe(1)
    expect(fray.zone[5 * W + 30]).toBe(0)
  })
  it('is not the end of a pair of shorts', () => {
    const { look, label } = leg(50, H)
    expect(frayOf(look, label, 0)).toBeNull()
  })
  it('shows white threads and blue cloth, and lets skin through', () => {
    const { look, label } = leg(30, 50)
    const fray = frayOf(look, label, 0)!
    expect(threadAt(fray, 85, 0, 2)).toBeGreaterThan(0.95)
    expect(threadAt(fray, CLOTH[0], CLOTH[1], CLOTH[2])).toBeGreaterThan(0.95)
    expect(threadAt(fray, SKIN[0], SKIN[1], SKIN[2])).toBeLessThan(0.05)
  })
})

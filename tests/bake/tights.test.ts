import { describe, expect, it } from 'vitest'
import { withoutHem } from '@/bake/tights'
import { LEG_L, TRUNK } from '@/fit/shell'

const [W, H] = [60, 100]
const COAT = [9, 0, 0]
const WINE = [30, 22, 6]
const roll = (part: number, label: number, colour: (c: number, r: number) => number[]) => ({
  roll: { part, columns: W, rows: H },
  known: new Uint8Array(W * H).fill(1),
  firm: new Uint8Array(W * H).fill(1),
  label: new Int8Array(W * H).fill(label),
  lab: Float32Array.from({ length: W * H * 3 }, (_, o) => colour(((o / 3) | 0) % W, Math.floor(o / 3 / W))[o % 3]),
})

describe('the coat in front of a leg in tights', () => {
  it.each([['at the upper end is no part of them', 0, 0], ['further down is a patch of them', 50, 1]])('%s', (_, from, stays) => {
    const leg = roll(LEG_L, 1, (c, r) => (c > 25 && r >= from && r < from + 20 ? COAT : WINE))
    withoutHem([roll(TRUNK, 0, () => COAT), leg] as never, 1, [0])
    expect(leg.known[(from + 10) * W + 45]).toBe(stays)
    expect(leg.known[(from + 10) * W + 5]).toBe(1)
  })
})

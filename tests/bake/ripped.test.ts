import { describe, expect, it } from 'vitest'
import { openHoles } from '@/bake/ripped'
import { ARM_L, LEG_L } from '@/fit/shell'

const [W, H] = [100, 120]
const SKIN = [20, 8, 9]
const DENIM = [35, -4, -20]

/** A leg in jeans with a dark place at the knee, and an arm of skin. */
const run = (tint: number[], below = true) => {
  const place = (i: number) => i % W >= 35 && i % W < 60 && i >= 50 * W && i < 70 * W
  const front = (i: number) => i % W > 20 && i % W < 80 && (below || i < 70 * W)
  const cells = Array.from({ length: W * H }, (_, i) => i)
  const roll = (part: number) => ({ part, columns: W, rows: H }) as never
  const leg = { roll: roll(LEG_L), known: Uint8Array.from(cells, (i) => (front(i) && !place(i) ? 1 : 0)), firm: new Uint8Array(W * H), label: Int8Array.from(cells, (i) => (front(i) && !place(i) ? 1 : -1)), lab: Float32Array.from(cells.flatMap((i) => (place(i) ? tint : DENIM))), dim: Uint8Array.from(cells, (i) => (place(i) ? 1 : 0)) }
  const arm = { roll: roll(ARM_L), known: new Uint8Array(W * H).fill(1), firm: new Uint8Array(W * H), label: new Int8Array(W * H).fill(-1), lab: Float32Array.from(cells.flatMap(() => SKIN)) }
  openHoles([leg, arm], 1)
  return leg.known[60 * W + 45]
}

describe('holes in ripped trousers', () => {
  it('show skin, however dark it is', () => {
    expect(run([12, 6, 7])).toBe(1)
  })

  it('are not what is blue or has no cloth below', () => {
    expect(run([12, -4, -15])).toBe(0)
    expect(run([12, 6, 7], false)).toBe(0)
  })
})

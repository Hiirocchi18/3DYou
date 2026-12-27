import { describe, expect, it } from 'vitest'
import { hiddenLeg, onBothLegs, withoutGround } from '@/bake/ground'
import { LEG_L, LEG_R } from '@/fit/shell'

const [W, H] = [60, 120]
const BLUE = [35, 0, -30]
const YELLOW = [75, 8, 55]

/** A leg seen between columns 10 and 50. */
const leg = (part: number, colour: (c: number, r: number) => number[]) => ({
  roll: { part, columns: W, rows: H },
  known: Uint8Array.from({ length: W * H }, (_, i) => (i % W >= 10 && i % W < 50 ? 1 : 0)),
  firm: new Uint8Array(W * H),
  label: new Int8Array(W * H),
  lab: Float32Array.from({ length: W * H * 3 }, (_, o) => colour(((o / 3) | 0) % W, Math.floor(o / 3 / W))[o % 3]),
})
const plain = () => BLUE
const run = (left: typeof plain | ((c: number, r: number) => number[]), right = left) => {
  const legs = [leg(LEG_L, left), leg(LEG_R, right)]
  return { gone: withoutGround(legs as never, 0), legs }
}

describe('the ground beside a leg', () => {
  it('is no cloth', () => {
    const { gone, legs } = run((c, r) => (c >= 44 && r > 80 && r < 110 ? YELLOW : BLUE), plain)
    expect(gone).toBeGreaterThan(29 * 6)
    expect(legs[0].known[95 * W + 47]).toBe(0)
    expect(legs[0].known[95 * W + 30]).toBe(1)
  })

  it('is not seen in side stripes or in a patch on the cloth', () => {
    expect(run((c) => (c >= 46 ? YELLOW : BLUE)).gone).toBe(0)
    expect(run((c, r) => (Math.hypot(c - 30, r - 60) < 6 ? YELLOW : BLUE), plain).gone).toBe(0)
  })
})

describe('scraps of a leg behind the other one', () => {
  const pair = (shade: number[]) => {
    const legs = [leg(LEG_L, (c) => (c < 20 ? shade : BLUE)), leg(LEG_R, plain)]
    legs[0].known.forEach((_, i) => (legs[0].known[i] = i % W >= 15 && i % W < 25 && i / W > 40 && i / W < 80 ? 1 : 0))
    return legs
  }

  it('make no pattern', () => {
    const legs = pair([4, 0, -5])
    expect(hiddenLeg(legs as never, 0)).toBe(true)
    expect(legs[0].known.includes(1)).toBe(false)
    expect(legs.map((l) => !!(l as { behind?: boolean }).behind)).toEqual([true, false])
    expect(legs[1].known.includes(1)).toBe(true)
  })

  it('are missing altogether, or are taken for skin: the leg still wears the trousers', () => {
    const legs = pair([33, 1, -28])
    legs[0].known.fill(0)
    legs[0].known.fill(1, 0, 300)
    legs[0].label.fill(-1)
    expect(hiddenLeg(legs as never, 0)).toBe(true)
  })

  it('are looked for in trousers below an open coat as well, and not in a skirt', () => {
    expect(onBothLegs('bottom', { coat: true })).toBe(true)
    expect(onBothLegs('bottom', {})).toBe(false)
    expect(onBothLegs('top', { coat: true })).toBe(false)
  })

  it('stay where they show the same cloth', () => {
    expect(hiddenLeg(pair([33, 1, -28]) as never, 0)).toBe(false)
  })
})

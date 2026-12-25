import { describe, expect, it } from 'vitest'
import { cornersBack } from '@/bake/beside'

const [W, H] = [120, 100]

/** A striped shirt above blue trousers. An arm hides a slanted strip, and the corner of the shirt behind it is named trousers. */
function trunk(blue: number[]) {
  const n = W * H
  const shirt = (i: number) => i / W < 80
  const corner = (i: number) => shirt(i) && i / W > 60 && i % W > 80
  const colour = (i: number) => (shirt(i) ? (Math.floor(i / W / 3) % 2 ? [0.45, 0.04, 0.03] : [0.06, 0.02, 0.02]) : blue)
  return {
    roll: { columns: W, rows: H },
    known: Uint8Array.from({ length: n }, (_, i) => (i % W > 70 && i % W <= 80 && i / W > 55 ? 0 : 1)),
    label: Int8Array.from({ length: n }, (_, i) => (shirt(i) && !corner(i) ? 0 : 1)),
    mixed: new Uint8Array(n),
    own: Float32Array.from({ length: n * 3 }, (_, o) => colour((o / 3) | 0)[o % 3]),
  }
}

describe('a corner that an arm cuts off', () => {
  it('goes back to the shirt, stripes and all', () => {
    const look = trunk([0.03, 0.1, 0.25])
    expect(cornersBack([look] as never, 0, 1)).toBeGreaterThan(500)
    expect(look.label[70 * W + 100]).toBe(0)
    expect(look.label[95 * W + 100]).toBe(1)
  })

  it('stays where the colours do not tell', () => {
    expect(cornersBack([trunk([0.2, 0.03, 0.025])] as never, 0, 1)).toBe(0)
  })
})

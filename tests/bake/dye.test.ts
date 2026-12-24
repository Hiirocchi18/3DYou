import { describe, expect, it } from 'vitest'
import { settleCloth } from '@/bake/dye'
import type { Look } from '@/bake/look'
import type { Roll } from '@/bake/unroll'
import { linearToLab } from '@/core/image'
import { TRUNK } from '@/fit/shell'

describe.each([['with a corner in the shade', true], ['bleached all over', false]])('a jacket over a white shirt, one flap %s', (_, corner) => {
  const [W, H] = [200, 200]
  const tan = [0.25, 0.17, 0.09]
  const white = [0.7, 0.67, 0.6]
  // the lamp makes the flap as pale as the shirt, and only a corner of it stays in the shade
  const flap = (c: number, r: number) => r > 120 && c < 60
  const shade = (c: number, r: number) => corner && flap(c, r) && Math.abs(c - 45) < 7 && Math.abs(r - 150) < 9
  const at = (c: number, r: number) => (flap(c, r) && !shade(c, r) ? [0.62, 0.55, 0.5] : c > 80 && c < 120 ? white : tan)
  const known = Uint8Array.from({ length: W * H }, (_, i) => (i % W > 20 && i % W < 180 && ((i / W) | 0) % 200 > 5 && !(((i / W) | 0) > 95 && ((i / W) | 0) <= 120) && !(((i / W) | 0) > 120 && i % W >= 60 && i % W < 80) ? 1 : 0))
  const own = Float32Array.from({ length: W * H * 3 }, (_, o) => at(((o / 3) | 0) % W, ((o / 3 / W) | 0))[o % 3])
  const lab = new Float32Array(W * H * 3)
  for (let i = 0; i < W * H; i++) lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
  const roll: Roll = { part: TRUNK, columns: W, rows: H, triangle: new Int32Array(W * H), b1: new Float32Array(1), b2: new Float32Array(1), near: new Int32Array(1), arc: new Float32Array(1), girth: new Float32Array(1), high: 1, low: 0 }
  const look = { roll, known, label: new Int8Array(W * H), mixed: new Uint8Array(W * H), own, lab, lit: new Float32Array(W * H * 3).fill(1) } as unknown as Look
  settleCloth([look], 0)
  const red = (c: number, r: number) => look.own[(r * W + c) * 3]

  it('keeps its colour where a lamp shines on it', () => {
    expect(red(30, 170)).toBeLessThan(0.4)
    expect(look.lit[(170 * W + 30) * 3]).toBeGreaterThan(1.5)
  })
  it('leaves the shirt white', () => expect(red(100, 50)).toBeGreaterThan(0.6))
})

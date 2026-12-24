import { describe, expect, it } from 'vitest'
import { HAIR_EXPORTS } from '@/hair/exports'
import type { HairKind } from '@/hair/kind'
import { regrow } from '@/hair/regrow'
import { rooted, buried, bed, model, scalp, styleStrands } from './setup'

const straight = await styleStrands('bob')

/** Mean turn between neighbouring pieces of a strand, in radians. */
function turning({ positions, points, count }: { positions: Float32Array; points: number; count: number }): number {
  let sum = 0
  let all = 0
  for (let s = 0; s < count; s += 7)
    for (let i = 2; i < points; i++) {
      const o = (s * points + i) * 3
      const a = [0, 1, 2].map((c) => positions[o - 3 + c] - positions[o - 6 + c])
      const b = [0, 1, 2].map((c) => positions[o + c] - positions[o - 3 + c])
      const l = Math.hypot(...a) * Math.hypot(...b)
      if (l < 1e-12) continue
      sum += Math.acos(Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / l))
      all++
    }
  return sum / all
}

describe('kinds of hair', () => {
  it.each<HairKind>(['straight', 'wavy', 'curly', 'coily', 'braids', 'locs'])('grows a scan again as %s hair', (kind) => {
    const before = straight.positions.slice()
    const made = regrow(model, straight, scalp.average, kind)
    expect(made.count).toBeGreaterThan(5000)
    expect(made.count).toBeLessThanOrEqual(48000)
    expect(made.positions.every(Number.isFinite)).toBe(true)
    expect(made.radii.every((r) => r > 0)).toBe(true)
    expect(made.colors.length).toBe(made.positions.length)
    expect(buried(made.positions, bed.field, 0.006)).toBeLessThan(0.03)
    if (kind !== 'braids' && kind !== 'locs') expect(rooted(made, bed.field)).toBeGreaterThan(0.9)
    // the scan itself stays as it was
    expect(straight.positions).toEqual(before)
  })

  it('winds curls and coils more than straight hair', () => {
    const turns = (['straight', 'curly', 'coily'] as const).map((kind) => turning(regrow(model, straight, scalp.average, kind)))
    expect(turns[1]).toBeGreaterThan(turns[0] * 1.5)
    expect(turns[2]).toBeGreaterThan(turns[0] * 1.5)
  })

  it('gives the same hair every time', () => {
    expect(regrow(model, straight, scalp.average, 'braids').positions).toEqual(regrow(model, straight, scalp.average, 'braids').positions)
  })
})

describe('hair as a file', () => {
  it('writes curves that a script can read', async () => {
    const text = await (await HAIR_EXPORTS.find(({ id }) => id === 'json')!.run(straight)).text()
    expect(Object.keys(JSON.parse(text) as object).length).toBeGreaterThan(1)
  })
})

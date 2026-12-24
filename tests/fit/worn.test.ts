import { describe, expect, it } from 'vitest'
import { plane } from '@/core/image'
import { withoutBackground } from '@/fit/worn'
import type { ClassMap } from '@/photo/types'

describe('what the classes say about a person', () => {
  const [w, h] = [20, 10]
  const at = (value: (i: number) => number) => ({ ...plane(w, h), data: Float32Array.from({ length: w * h }, (_, i) => value(i)) })
  const classes: ClassMap = {
    background: at((i) => (i % w < 10 ? 0.8 : 1)),
    hair: at(() => 0),
    bodySkin: at((i) => (i % w < 10 ? 0.04 : 0)),
    faceSkin: at(() => 0),
    clothes: at((i) => (i % w < 5 ? 0.16 : i % w < 10 ? 0.02 : 0)),
    other: at(() => 0),
  }
  const mask = at((i) => (i % w < 12 ? 1 : 0))
  const inside = Uint8Array.from({ length: w * h }, (_, i) => (i % w < 11 ? 1 : 0))
  const out = withoutBackground(classes, mask, inside)

  it('does not take leggings on a grey road for the road', () => {
    expect(out.clothes.data[3]).toBeCloseTo(0.8, 3)
    expect(out.background.data[3]).toBe(0)
  })

  it('goes on where the classes say nothing, but only within the person', () => {
    expect(out.clothes.data[8]).toBeCloseTo(0.8, 3)
    expect(out.clothes.data[15]).toBe(0)
    expect(out.background.data[15]).toBe(1)
  })
})

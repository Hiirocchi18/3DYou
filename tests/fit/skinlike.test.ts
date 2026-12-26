import { describe, expect, it } from 'vitest'
import { plane, rgba } from '@/core/image'
import type { ClassMap } from '@/photo/types'
import { skinlikeCloth } from '@/fit/skinlike'

/** A coat 40 pixels wide on a road. Between the rows 30 and 50 the network takes it for skin, below it is not sure. */
function scene(patch: [number, number, number]) {
  const size = 100
  const image = rgba(size, size)
  const names = ['hair', 'bodySkin', 'faceSkin', 'clothes', 'other', 'background'] as const
  const classes = Object.fromEntries(names.map((name) => [name, plane(size, size)])) as Record<(typeof names)[number], ReturnType<typeof plane>>
  const mask = plane(size, size)
  const place = new Uint8Array(size * size).fill(1)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const inside = x >= 30 && x < 70 && y >= 10 && y < 90
      const bare = y >= 30 && y < 50
      image.data.set(inside ? (bare ? [...patch, 255] : [226, 160 - y * 0.2, 140 - y * 0.2, 255]) : [60, 60, 70, 255], i * 4)
      if (!inside) continue
      mask.data[i] = 1
      classes.bodySkin.data[i] = bare ? 0.95 : y >= 50 ? 0.4 : 0
      classes.clothes.data[i] = 1 - classes.bodySkin.data[i]
    }
  return { size, input: { view: { size, image, classes: classes as unknown as ClassMap }, mask, place, scale: 100 } }
}

describe('cloth in the colour of skin', () => {
  it('goes on where nothing in the picture ends it', () => {
    const { size, input } = scene([226, 152, 132])
    const { bodySkin, clothes } = skinlikeCloth(input)
    expect(bodySkin.data[40 * size + 50]).toBe(0)
    expect(clothes.data[40 * size + 50]).toBeCloseTo(1)
  })

  it('leaves a bare waist, which ends at an edge', () => {
    const { input } = scene([150, 95, 70])
    expect(skinlikeCloth(input)).toBe(input.view.classes)
  })

  it('leaves what goes on beyond the trunk', () => {
    const { size, input } = scene([226, 152, 132])
    for (let i = 0; i < size * 50; i++) if (i < size * 40) input.place[i] = 0
    expect(skinlikeCloth(input)).toBe(input.view.classes)
  })
})

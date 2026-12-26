import { describe, expect, it } from 'vitest'
import { plane, rgba } from '@/core/image'
import { leatherIn } from '@/photo/leather'
import type { ClassMap, PosePoint } from '@/photo/types'

const SIZE = 400
/** Pixels per metre: the person is 200 pixels tall in the picture of the legs. */
const PPM = 400

const SKIN = [170, 125, 100]
const TAN = [190, 95, 45]

/** One leg from the knee down with a foot to the right. `on` gives the colour of the foot, null where no skin is seen. */
function leg(on: (x: number, y: number) => number[] | null) {
  const image = rgba(SIZE, SIZE)
  const classes = Object.fromEntries(['background', 'hair', 'bodySkin', 'faceSkin', 'clothes', 'other'].map((name) => [name, plane(SIZE, SIZE)])) as unknown as ClassMap
  const matte = plane(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x
      const shin = Math.abs(x - 100) < 18 && y > 180 && y < 320
      const foot = y >= 310 && y < 350 && x > 80 && x < 200
      if (!shin && !foot) continue
      const color = foot ? on(x, y) : SKIN
      image.data.set([...(color ?? [90, 90, 90]), 255], i * 4)
      matte.data[i] = 1
      classes[color ? 'bodySkin' : 'clothes'].data[i] = 1
    }
  const pose: PosePoint[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, world: [0, 0, 0], visibility: 0 }))
  const mark = (i: number, x: number, y: number) => (pose[i] = { x, y, world: [0, 0, 0], visibility: 1 })
  mark(25, 100, 180)
  mark(27, 100, 305)
  mark(29, 92, 340)
  mark(31, 190, 340)
  return { image, matte, classes, mended: leatherIn({ crop: { cx: SIZE / 2, cy: SIZE / 2, half: SIZE / 2 }, size: SIZE, image, matte, classes }, pose, PPM) }
}

describe('leather that was taken for skin', () => {
  it('is a shoe when it is far more orange than the ankle above it', () => {
    // with a white shine on the toe cap
    const { mended } = leg((x, y) => (Math.hypot(x - 180, y - 330) < 5 ? [240, 235, 230] : TAN))
    const at = (x: number, y: number) => mended!.clothes.data[y * SIZE + x]
    expect(at(150, 335)).toBeGreaterThan(0.95)
    expect(at(180, 330)).toBeGreaterThan(0.95)
    // the ankle stays bare
    expect(at(100, 260)).toBe(0)
    expect(mended!.bodySkin.data[260 * SIZE + 100]).toBe(1)
  })
  it('leaves the skin between tan straps', () => {
    const { mended } = leg((x) => (x % 40 < 16 ? TAN : SKIN))
    if (!mended) return
    expect(mended.bodySkin.data[335 * SIZE + 150]).toBeGreaterThan(0.9)
  })
  it('changes nothing about bare feet and shoes that were seen', () => {
    expect(leg(() => SKIN).mended).toBeNull()
    // in the shade of a trouser leg
    expect(leg(() => SKIN.map((v) => v * 0.6)).mended).toBeNull()
    expect(leg(() => null).mended).toBeNull()
  })
})

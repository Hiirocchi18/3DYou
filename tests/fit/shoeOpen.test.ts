import { describe, expect, it } from 'vitest'
import { withStraps } from '@/fit/shoeOpen'
import { linearToSrgb, plane, rgba } from '@/core/image'
import type { PosePoint, View } from '@/photo/types'

const SIZE = 200
/** Pixels per metre. */
const METRE = 400
const SKIN = [0.27, 0.13, 0.06]
const LEATHER = [0.1, 0.03, 0.015]

/** Two feet that point down in the picture, at x = 60 and x = 140: ankle at y = 60, toes at y = 120. `strap` tells where leather lies. */
function scene(strap: (y: number, x: number) => number[] | null) {
  const image = rgba(SIZE, SIZE)
  const [matte, bodySkin] = [plane(SIZE, SIZE), plane(SIZE, SIZE)]
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const at = y * SIZE + x
      const foot = [60, 140].some((m) => Math.abs(x - m) < 16) && y > 40 && y < 135
      const color = foot ? (strap(y, x) ?? SKIN) : [0.4, 0.4, 0.4]
      color.forEach((v, k) => (image.data[at * 4 + k] = Math.round(255 * linearToSrgb(v))))
      if (foot) matte.data[at] = bodySkin.data[at] = 1
    }
  const classes = { background: plane(SIZE, SIZE), hair: plane(SIZE, SIZE), bodySkin, faceSkin: plane(SIZE, SIZE), clothes: plane(SIZE, SIZE), other: plane(SIZE, SIZE) }
  const view: View = { crop: { cx: SIZE / 2, cy: SIZE / 2, half: SIZE / 2 }, size: SIZE, image, matte, classes, normals: { width: SIZE, height: SIZE, data: new Float32Array(SIZE * SIZE * 3) } }
  const mark = (x: number, y: number, visibility = 0.9): PosePoint => ({ x, y, world: [0, 0, 0], visibility })
  const pose = Array.from({ length: 33 }, () => mark(0, 0, 0))
  ;[140, 60].forEach((x, k) => {
    pose[27 + k] = mark(x, 60)
    pose[31 + k] = mark(x, 120)
  })
  return withStraps(view, pose, METRE)
}

describe('sandals that look like bare feet', () => {
  it('finds a strap across both feet, and leaves the toes bare', () => {
    const view = scene((y) => (y > 95 && y < 112 ? LEATHER : null))
    expect(view?.classes.other.data[104 * SIZE + 60]).toBe(1)
    expect(view?.classes.bodySkin.data[104 * SIZE + 140]).toBe(0)
    expect(view?.classes.bodySkin.data[125 * SIZE + 60]).toBe(1)
    expect(view?.classes.bodySkin.data[75 * SIZE + 60]).toBe(1)
  })

  it('leaves bare feet bare, also in a slow shadow, below a dark hem and when one of them wears a band', () => {
    expect(scene(() => null)).toBeNull()
    expect(scene((y) => SKIN.map((v) => v * (1 - 0.8 * Math.exp(-(((y - 90) / 22) ** 2)))))).toBeNull()
    expect(scene((y) => (y < 60 ? LEATHER : null))).toBeNull()
    expect(scene((y, x) => (x < 100 && y > 95 && y < 112 ? LEATHER : null))).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { findGloves, withHands } from '@/bake/gloveFind'
import { CLOTH, OTHER, SKIN, type Shot } from '@/bake/shot'
import { linearToSrgb, plane, rgba } from '@/core/image'
import type { PosePoint, Reading, View } from '@/photo/types'

const SIZE = 700
const METRE = 1000
type Paint = (x: number, y: number) => { color: number[]; kind: number }
const FACE = [0.5, 0.32, 0.24]
const WALL = [0.7, 0.68, 0.6]
const COAT = [0.012, 0.012, 0.014]

/** A person of whom only the face and two hands matter: the left hand lies at (200, 350), the right one at (500, 350), both hang down. */
function scene(paint: Paint) {
  const image = rgba(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      paint(x, y).color.forEach((v, c) => (image.data[(y * SIZE + x) * 4 + c] = Math.round(255 * linearToSrgb(v))))
      image.data[(y * SIZE + x) * 4 + 3] = 255
    }
  const mark = (x: number, y: number): PosePoint => ({ x, y, world: [0, 0, 0], visibility: 0.9 })
  const pose = Array.from({ length: 33 }, () => mark(0, 0))
  ;[200, 500].forEach((x, k) => {
    pose[15 + k] = mark(x, 280)
    pose[17 + k] = mark(x - 20, 350)
    pose[19 + k] = mark(x + 20, 350)
  })
  const face = rgba(64, 64)
  for (let i = 0; i < face.data.length; i++) face.data[i] = i % 4 === 3 ? 255 : Math.round(255 * linearToSrgb(FACE[i % 4]))
  const classes = { background: plane(64, 64), hair: plane(64, 64), bodySkin: plane(64, 64), faceSkin: plane(64, 64, 1), clothes: plane(64, 64), other: plane(64, 64) }
  const head: View = { crop: { cx: 0, cy: 0, half: 32 }, size: 64, image: face, matte: plane(64, 64, 1), classes, normals: { width: 64, height: 64, data: new Float32Array(64 * 64 * 3) } }
  const reading: Pick<Reading, 'pose' | 'hands' | 'head' | 'detail'> = { pose, hands: { l: null, r: null }, head, detail: { x: 0, y: 0, scale: 1, image } }
  const material = (x: number, y: number, out: Float32Array) => {
    out.fill(0)
    const { kind } = paint(Math.floor(x), Math.floor(y))
    if (kind >= 0) out[kind] = 1
    return 1
  }
  return { reading, shot: { image, material } as unknown as Shot, metre: METRE }
}
const isHand = (x: number, y: number, at: number) => Math.abs(x - at) < 40 && y > 290 && y < 430
const isSleeve = (x: number, y: number, at: number) => Math.abs(x - at) < 45 && y <= 290

const dressed = (hand: (at: number) => { color: number[]; kind: number }): Paint => (x, y) => {
  for (const at of [200, 500]) {
    if (isHand(x, y, at)) return hand(at)
    if (isSleeve(x, y, at)) return { color: COAT, kind: CLOTH }
  }
  return { color: WALL, kind: -1 }
}

describe('gloves in the photo', () => {
  it('finds two brown gloves, and black ones in black sleeves', () => {
    for (const color of [[0.06, 0.022, 0.016], COAT]) {
      const found = findGloves(scene(dressed(() => ({ color, kind: CLOTH }))))
      expect(found?.seen.map(({ side }) => side)).toEqual(['l', 'r'])
      expect(found!.at(200, 380)).toBe(1)
      expect(found!.at(200, 200)).toBe(0)
      expect(found!.at(350, 380)).toBe(0)
    }
  })

  it('leaves bare hands bare, also when the other one is dark', () => {
    expect(findGloves(scene(dressed(() => ({ color: FACE, kind: SKIN }))))).toBeNull()
    expect(findGloves(scene(dressed((at) => (at === 200 ? { color: FACE, kind: SKIN } : { color: COAT, kind: CLOTH }))))).toBeNull()
  })

  it('takes no pocket and no bag for a glove', () => {
    const coat: Paint = (x, y) => (x > 80 && x < 620 && y > 100 ? { color: COAT, kind: CLOTH } : { color: WALL, kind: -1 })
    expect(findGloves(scene(coat))).toBeNull()
    expect(findGloves(scene(dressed(() => ({ color: [0.1, 0.04, 0.02], kind: OTHER }))))).toBeNull()
  })

  it('gives the pixels of a glove to the hand', () => {
    const { reading } = scene(dressed(() => ({ color: COAT, kind: CLOTH })))
    const view: View = { ...reading.head, classes: { ...reading.head.classes, clothes: plane(64, 64, 0.9), bodySkin: plane(64, 64, 0.1), other: plane(64, 64) } }
    const out = withHands(view, reading.detail, { seen: [], at: (x) => (x < 0 ? 1 : 0) })
    expect(out.classes.bodySkin.data[0]).toBeCloseTo(1)
    expect(out.classes.clothes.data[0]).toBe(0)
    expect(out.classes.clothes.data[63]).toBeCloseTo(0.9)
  })
})

import { describe, expect, it } from 'vitest'
import { plane, rgba } from '@/core/image'
import { findHat, hatAsHair, hatCover, withRoom } from '@/photo/hat'
import type { FaceResult, PosePoint, View } from '@/photo/types'

const SIZE = 256
/** Eyes at the middle of the picture, mouth 34 pixels below them. */
const pose = Array.from({ length: 33 }, (_, i): PosePoint => ({ x: i === 2 ? 142 : i === 5 ? 114 : 128, y: i === 9 || i === 10 ? 162 : 128, world: [0, 0, 0], visibility: 1 }))

type Kind = 'background' | 'hair' | 'faceSkin' | 'clothes' | 'other'
/** A head whose pixels above `line` are what the caller says; `person` may add more to the outline. */
function head(above: Kind, line: number, extra: (x: number, y: number) => Kind | null = () => null): View {
  const names = ['background', 'hair', 'bodySkin', 'faceSkin', 'clothes', 'other'] as const
  const classes = Object.fromEntries(names.map((n) => [n, plane(SIZE, SIZE)])) as unknown as View['classes']
  const matte = plane(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x
      const own = extra(x, y)
      const inside = Math.hypot((x - 128) / 42, (y - 130) / 60) < 1
      const kind = own ?? (inside ? (y < line ? above : 'faceSkin') : y > 205 ? 'clothes' : 'background')
      classes[kind].data[i] = 1
      matte.data[i] = own || inside || y > 205 ? 1 : 0
    }
  return { crop: { cx: 128, cy: 128, half: 128 }, size: SIZE, image: rgba(SIZE, SIZE), matte, classes, normals: { width: SIZE, height: SIZE, data: new Float32Array(SIZE * SIZE * 3) } }
}

describe('hats in the photo', () => {
  it('finds a cap whatever the network calls it', () => {
    for (const kind of ['background', 'other', 'clothes'] as const) {
      const hat = findHat(head(kind, 108), null, pose)
      expect(hat, kind).not.toBeNull()
      expect(hat!.mask.data[85 * SIZE + 128]).toBeGreaterThan(0.95)
      expect(hat!.mask.data[125 * SIZE + 128]).toBeLessThan(0.05)
    }
  })

  it('finds nothing on people with hair, without hair, and in a hood', () => {
    expect(findHat(head('hair', 100), null, pose)).toBeNull()
    expect(findHat(head('faceSkin', 0), null, pose)).toBeNull()
    const hood = head('clothes', 108, (x, y) => (Math.hypot((x - 128) / 66, (y - 140) / 82) < 1 && Math.hypot((x - 128) / 34, (y - 140) / 48) > 1 ? 'clothes' : null))
    expect(findHat(hood, null, pose)).toBeNull()
  })

  it('gives the hat to the hair and covers its pixels', () => {
    const view = head('other', 108)
    const hat = findHat(view, null, pose)!
    const changed = hatAsHair(view, hat)
    expect(changed.classes.hair.data[85 * SIZE + 128]).toBeGreaterThan(0.95)
    expect(changed.classes.other.data[85 * SIZE + 128]).toBeLessThan(0.05)
    const cover = hatCover(hat, { x: 0, y: 0, scale: 2 })
    expect(cover(256, 170)).toBeGreaterThan(0.95)
    expect(cover(256, 280)).toBe(0)
  })

  it('finds a beanie that is pulled up to the hairline, and none on a head with thin doubt around it', () => {
    // the network is only sure of a narrow arch: hair or nothing above it
    const arch = (depth: number) => head('faceSkin', 0, (x, y) => (Math.hypot((x - 128) / 42, (y - 130) / 60) < 1 && Math.hypot((x - 128) / (42 - depth), (y - 130) / (60 - depth)) > 1 && y < 150 ? 'other' : null))
    expect(findHat(arch(16), null, pose)).not.toBeNull()
    expect(findHat(arch(3), null, pose)).toBeNull()
  })

  it('makes room for high hats and leaves the square around every other head as it is', () => {
    const body = { cx: 500, cy: 500, half: 500 }
    const matte = (top: number) => ({ width: 100, height: 100, data: Float32Array.from({ length: 10000 }, (_, i) => (i / 100 >= top / 10 && Math.abs((i % 100) - 50) < 12 ? 1 : 0)) })
    const square = { cx: 500, cy: 300, half: 100 }
    expect(withRoom(square, matte(220), body)).toBe(square)
    const wide = withRoom(square, matte(150), body)
    expect(wide.cy - wide.half).toBeLessThan(150)
    expect(wide.half).toBeLessThan(180)
    expect(withRoom(square, matte(0), body).half).toBeCloseTo(190)
  })

  it('does not take the wall in front of somebody who looks aside for a hat', () => {
    // the forehead is at the left edge of the head, the ears are near its middle
    const points = new Float32Array(478 * 3)
    for (const [id, x, y] of [[10, 95, 92], [152, 104, 182], [168, 88, 124], [234, 136, 128], [454, 146, 130]]) points.set([x, y, 0], id * 3)
    const face = { points } as FaceResult
    const aside = (above: Kind) => head(above, 96, (x, y) => (above === 'hair' && x > 134 && Math.hypot((x - 128) / 42, (y - 130) / 60) < 1 && y < 150 ? 'hair' : null))
    expect(findHat(aside('hair'), face, pose)).toBeNull()
    expect(findHat(aside('faceSkin'), face, pose)).toBeNull()
    expect(findHat(aside('other'), face, pose)).not.toBeNull()
  })

  it('knows that something is worn on a head whose outline or pose is wrong', () => {
    // a head that seems to lie on its side, with a dark cap that the network calls background
    const lying = pose.map((p, i) => (i === 9 || i === 10 ? { ...p, x: 162, y: 128 } : { ...p, x: 128 }))
    const hat = findHat(head('background', 116), null, lying)
    expect(hat?.rough).toBe(true)
    expect(hat!.mask.data[85 * SIZE + 128]).toBeGreaterThan(0.9)
    expect(findHat(head('hair', 116), null, lying)).toBeNull()
  })
})

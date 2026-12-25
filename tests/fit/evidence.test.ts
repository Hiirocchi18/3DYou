import { expect, it } from 'vitest'
import { plane } from '@/core/image'
import type { PhotoCamera } from '@/core/raster'
import { photoIn, pullInside, signedDistance } from '@/fit/evidence'
import type { Edges } from '@/fit/edges'
import { Planes } from '@/fit/register'

// the view is a square of 200 pixels that reaches 50 pixels below a photo of 200 x 150
const SIZE = 200
const photo = { width: 200, height: 150 }
const view = { size: SIZE, crop: { cx: 100, cy: 100, half: 100 } }
const camera: PhotoCamera = { width: SIZE, height: SIZE, focal: 200, cx: 100, cy: 100 }

/** A person 60 pixels wide, whose legs the photo cuts off. */
const person = plane(SIZE, SIZE)
person.data.forEach((_, i) => (person.data[i] = Math.abs((i % SIZE) - 100) < 30 && Math.floor(i / SIZE) < photo.height ? 1 : 0))
/** The point two metres away that appears at a pixel. */
const seenAt = (x: number, y: number) => [((x - camera.cx) * 2) / camera.focal, (-(y - camera.cy) * 2) / camera.focal, -2]

it('knows which part of a view shows the photo', () => {
  expect(photoIn(view, photo)).toEqual([0, 0, 200, 150])
  expect(photoIn({ size: 100, crop: { cx: 60, cy: 50, half: 100 } }, photo)).toEqual([20, 25, 120, 100])
})

it('pulls skin back to the outline, but not what hangs below the edge of the photo', () => {
  const points = Float32Array.from([seenAt(150, 80), seenAt(100, 80), seenAt(100, 180), seenAt(60, 170)].flat())
  const planes = new Planes()
  const edges = { area: new Float64Array(4).fill(1) } as unknown as Edges
  expect(pullInside(planes, signedDistance(person), camera, points, edges, photoIn(view, photo), 1)).toBe(1)
  expect(planes.ids[0]).toBe(0)
})

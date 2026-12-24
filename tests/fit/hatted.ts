/** A made-up head, an ellipsoid, and photos of it in a drawn hat. */
import { plane, type Plane } from '@/core/image'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import type { HatHead, HatSight } from '@/fit/hat'

export const RADII: Vec3 = [0.076, 0.112, 0.096]
export const MIDDLE: Vec3 = [0, 1.6, 0.01]
export const CAMERA: PhotoCamera = { width: 400, height: 400, focal: 1500, cx: 200, cy: 220 }
/** From the resting head to a camera two metres in front of it. */
export const MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -MIDDLE[1], -2, 1]

/** Closed rings of points from the bottom to the top, as a mesh. */
export function rings(count: number, at: (a: number, t: number) => Vec3, around = 64): { points: Float32Array; triangles: number[] } {
  const points: number[] = []
  const triangles: number[] = []
  for (let j = 0; j <= count; j++) for (let i = 0; i <= around; i++) points.push(...at((i / around) * 2 * Math.PI, j / count))
  const w = around + 1
  for (let j = 0; j < count; j++) for (let i = 0; i < around; i++) triangles.push(j * w + i, j * w + i + 1, (j + 1) * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i)
  return { points: Float32Array.from(points), triangles }
}

/** A point `more` metres above the ellipsoid, seen from its middle. */
export const above = (a: number, e: number, more: number): Vec3 => {
  const d = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]
  const r = 1 / Math.hypot(d[0] / RADII[0], d[1] / RADII[1], d[2] / RADII[2]) + more
  return [MIDDLE[0] + d[0] * r, MIDDLE[1] + d[1] * r, MIDDLE[2] + d[2] * r]
}

export function madeUpHead(): HatHead {
  const { points, triangles } = rings(40, (a, t) => above(a, (t - 0.5) * Math.PI * 0.999, 0))
  return { rest: points, triangles, middle: MIDDLE }
}

/** What the camera sees of a hat on that head. */
export function photoOf(hat: { points: Float32Array; triangles: number[] }[]): HatSight {
  const camera = CAMERA
  const shot = (p: Float32Array) => projectPoints(camera, p.map((v, i) => (i % 3 === 0 ? v : i % 3 === 1 ? v - MIDDLE[1] : v - 2)))
  const head = madeUpHead()
  const skin = renderDepth(shot(Float32Array.from(head.rest)), head.triangles, camera.width, camera.height).inverse
  const mask: Plane = plane(camera.width, camera.height)
  const person: Plane = plane(camera.width, camera.height)
  for (const { points, triangles } of hat) {
    const cloth = renderDepth(shot(points), triangles, camera.width, camera.height).inverse
    for (let i = 0; i < mask.data.length; i++) if (cloth.data[i] > skin.data[i]) mask.data[i] = 1
  }
  for (let i = 0; i < mask.data.length; i++) person.data[i] = skin.data[i] > 0 || mask.data[i] ? 1 : 0
  return { mask, person, camera, matrix: MATRIX }
}

export const beanie = () => rings(30, (a, t) => above(a, (0.12 + 0.1 * Math.cos(a)) * (1 - t) + (Math.PI / 2) * t, 0.012 + 0.012 * t))

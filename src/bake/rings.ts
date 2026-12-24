/** Rings of face landmarks around the parts of a face, and how to fill them. */
import type { Plane } from '@/core/image'
import { rasterTriangles } from '@/core/raster'

/** Landmark ring around the whole face, a little inside its border. */
export const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]

/** Landmark rings around the brows: along the upper border from the temple to the nose, and back along the lower one. */
export const BROWS = [
  [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
]

/** Landmark ring around the lips. */
export const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
export const NOSTRILS = [
  [166, 79, 239, 238, 20, 99, 75, 59],
  [392, 309, 459, 458, 250, 328, 305, 289],
]

/** Fills a ring that is `k` times as large, as a fan around its middle. */
export function fan(ring: number[][], k: number, out: Plane): void {
  const middle = [0, 1].map((c) => ring.reduce((sum, p) => sum + p[c], 0) / ring.length)
  const points = [...ring.flatMap((p) => [0, 1].map((c) => middle[c] + (p[c] - middle[c]) * k)), ...middle]
  const triangles = ring.flatMap((_, i) => [ring.length, i, (i + 1) % ring.length])
  rasterTriangles(points, 2, triangles, out.width, out.height, (i) => (out.data[i] = 1))
}

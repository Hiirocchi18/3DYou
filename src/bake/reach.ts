/**
 * How much of the photo's light gets to skin that the photo does not show: under the chin, inside a collar, behind the
 * ears. Skin that it does show holds this shade in its colour already.
 */
import { vertexNormals } from '@/core/mesh'
import { rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'

const DIRECTIONS = 60
/** Pixels of the pictures in which it is looked up what stands in the light. */
const SIZE = 448
/** Metres: how far a surface has to stand out to throw a shadow, which hides the coarseness of those pictures. */
const SLACK = 0.007
/** So many points of strands behind one pixel stop the light, when only every third point is looked at. */
const DENSE = 2
/** Light that bounces between skin and cloth brightens what lies in the shade. */
const BOUNCE = 0.42

/** Constants of the nine spherical harmonics, in the order of the light. */
const Y = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274]

/** Brightness that comes from a direction. */
function radiance(light: ArrayLike<number>, [x, y, z]: Vec3): number {
  const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y]
  let sum = 0
  for (let i = 0; i < 9; i++) sum += (0.2126 * light[i * 3] + 0.7152 * light[i * 3 + 1] + 0.0722 * light[i * 3 + 2]) * basis[i] * Y[i]
  return Math.max(0, sum)
}

export interface ReachInput {
  /** The skin first and then everything that can stand in its light, in the space of the light. */
  points: Float32Array
  triangles: ArrayLike<number>
  /** Vertices that belong to the skin, and its own triangles. */
  count: number
  skin: ArrayLike<number>
  /** Points along the strands of the hair, in the same space. */
  hair: Float32Array | null
  light: ArrayLike<number>
}

/** Share of the light, 0 to 1, for every vertex of the skin. */
export function reachOfLight({ points, triangles, count, skin, hair, light }: ReachInput): Float32Array {
  const normals = vertexNormals(points.subarray(0, count * 3), skin)
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < points.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], points[i])
    hi[i % 3] = Math.max(hi[i % 3], points[i])
  }
  const middle = lo.map((v, c) => (v + hi[c]) / 2)
  const scale = SIZE / Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
  const got = new Float64Array(count)
  const all = new Float64Array(count)
  const flat = new Float32Array(points.length)
  const near = new Float32Array(SIZE * SIZE)
  const strands = new Uint8Array(SIZE * SIZE)
  const tips = new Float32Array(SIZE * SIZE)
  for (let i = 0; i < DIRECTIONS; i++) {
    const y = 1 - (2 * i + 1) / DIRECTIONS
    const r = Math.sqrt(1 - y * y)
    const d: Vec3 = [r * Math.cos(i * 2.39996), y, r * Math.sin(i * 2.39996)]
    const bright = radiance(light, d)
    if (bright <= 0) continue
    // a picture from far away in this direction; the third number grows towards the light
    const l = Math.hypot(d[0], d[2]) || 1
    const u = [d[2] / l, 0, -d[0] / l]
    const v = [d[1] * u[2], d[2] * u[0] - d[0] * u[2], -d[1] * u[0]]
    for (let p = 0; p < points.length; p += 3) {
      const [px, py, pz] = [points[p] - middle[0], points[p + 1] - middle[1], points[p + 2] - middle[2]]
      flat[p] = SIZE / 2 + (px * u[0] + pz * u[2]) * scale
      flat[p + 1] = SIZE / 2 + (px * v[0] + py * v[1] + pz * v[2]) * scale
      flat[p + 2] = px * d[0] + py * d[1] + pz * d[2]
    }
    near.fill(-9)
    rasterTriangles(flat, 3, triangles, SIZE, SIZE, (pixel, t, b0, b1, b2) => {
      const depth = b0 * flat[triangles[t * 3] * 3 + 2] + b1 * flat[triangles[t * 3 + 1] * 3 + 2] + b2 * flat[triangles[t * 3 + 2] * 3 + 2]
      if (depth > near[pixel]) near[pixel] = depth
    })
    if (hair) {
      strands.fill(0)
      tips.fill(-9)
      for (let p = 0; p < hair.length; p += 9) {
        const [px, py, pz] = [hair[p] - middle[0], hair[p + 1] - middle[1], hair[p + 2] - middle[2]]
        const x = (SIZE / 2 + (px * u[0] + pz * u[2]) * scale) | 0
        const q = (SIZE / 2 + (px * v[0] + py * v[1] + pz * v[2]) * scale) | 0
        if (x < 0 || q < 0 || x >= SIZE || q >= SIZE) continue
        const pixel = q * SIZE + x
        const depth = px * d[0] + py * d[1] + pz * d[2]
        if (strands[pixel] < 255) strands[pixel]++
        if (depth > tips[pixel]) tips[pixel] = depth
      }
    }
    for (let p = 0; p < count; p++) {
      const facing = normals[p * 3] * d[0] + normals[p * 3 + 1] * d[1] + normals[p * 3 + 2] * d[2]
      if (facing <= 0.02) continue
      const w = facing * bright
      all[p] += w
      // the four pixels around, for soft edges
      const own = flat[p * 3 + 2] + SLACK
      const x = Math.min(SIZE - 2, Math.max(0, flat[p * 3] - 0.5))
      const q = Math.min(SIZE - 2, Math.max(0, flat[p * 3 + 1] - 0.5))
      const [x0, y0] = [x | 0, q | 0]
      let open = 0
      for (let j = 0; j < 2; j++)
        for (let k = 0; k < 2; k++) {
          const pixel = (y0 + j) * SIZE + x0 + k
          if (near[pixel] > own || (hair && strands[pixel] >= DENSE && tips[pixel] > own)) continue
          open += (k ? x - x0 : 1 - x + x0) * (j ? q - y0 : 1 - q + y0)
        }
      got[p] += w * open
    }
  }
  return Float32Array.from(got, (g, p) => {
    const share = all[p] > 0 ? g / all[p] : 0
    return share / (1 - BOUNCE * (1 - share))
  })
}

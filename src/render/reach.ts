/**
 * How much of the light around an avatar gets to each place of its skin and clothes: less under the chin, inside a
 * collar, below hair, where an arm rests on the body.
 */
import { vertexNormals } from '@/core/mesh'
import { rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'

/** Pictures from so many directions, of so many pixels, tell what stands in the light: at rest, and while something moves. */
const FINE = { directions: 60, size: 448 }
const QUICK = { directions: 26, size: 224 }
/** Metres: how far a surface has to stand out to throw a shadow, which hides the coarseness of those pictures. */
const SLACK = 0.007
/** Light that bounces between skin and cloth brightens what lies in the shade. */
const BOUNCE = 0.42

/** Constants of the nine spherical harmonics, in the order of the light. */
const Y = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274]
/** Nine numbers were measured on what the photo shows and say little about the light behind it: they count less by band. */
const TRUST = [1, 0.75, 0.75, 0.75, 0.4, 0.4, 0.4, 0.4, 0.4]
/** Light that comes from everywhere, as a share of the mean. */
const FLOOR = 0.28

/** Brightness that comes from a direction. */
function radiance(light: ArrayLike<number>, [x, y, z]: Vec3): number {
  const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y]
  let sum = 0
  let mean = 0
  for (let i = 0; i < 9; i++) {
    const bright = (0.2126 * light[i * 3] + 0.7152 * light[i * 3 + 1] + 0.0722 * light[i * 3 + 2]) * basis[i] * Y[i] * TRUST[i]
    if (i === 0) mean = bright
    sum += bright
  }
  return Math.max(FLOOR * mean, sum)
}

/** Points along the strands of the hair, each of which stands for `area` square metres of shade. */
export interface Tresses {
  points: Float32Array
  area: number
}

export interface ReachInput {
  /** Everything that can stand in the light. */
  points: Float32Array
  triangles: ArrayLike<number>
  hair: Tresses | null
  /** Nine coefficients x RGB. */
  light: ArrayLike<number>
  /** Radians by which the points are turned around the upright axis before the light falls on them. */
  turn?: number
  quick?: boolean
}

/** Share of the light, 0 to 1, for every point. */
export function reachOfLight({ points, triangles, hair, light, turn = 0, quick = false }: ReachInput): Float32Array {
  const { directions, size } = quick ? QUICK : FINE
  const count = points.length / 3
  const normals = vertexNormals(points, triangles)
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < points.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], points[i])
    hi[i % 3] = Math.max(hi[i % 3], points[i])
  }
  const middle = lo.map((v, c) => (v + hi[c]) / 2)
  const scale = size / Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
  /** Layers of hair that one point lays over the pixel it falls on. */
  const layer = hair ? hair.area * scale * scale : 0
  const got = new Float64Array(count)
  const all = new Float64Array(count)
  const flat = new Float32Array(points.length)
  const near = new Float32Array(size * size)
  const layers = new Float32Array(size * size)
  const tips = new Float32Array(size * size)
  for (let i = 0; i < directions; i++) {
    const y = 1 - (2 * i + 1) / directions
    const r = Math.sqrt(1 - y * y)
    const d: Vec3 = [r * Math.cos(i * 2.39996), y, r * Math.sin(i * 2.39996)]
    const bright = radiance(light, [d[0] * Math.cos(turn) + d[2] * Math.sin(turn), y, d[2] * Math.cos(turn) - d[0] * Math.sin(turn)])
    if (bright <= 0) continue
    // a picture from far away in this direction; the third number grows towards the light
    const l = Math.hypot(d[0], d[2]) || 1
    const ux = d[2] / l
    const uz = -d[0] / l
    const vx = d[1] * uz
    const vy = d[2] * ux - d[0] * uz
    const vz = -d[1] * ux
    for (let p = 0; p < points.length; p += 3) {
      const px = points[p] - middle[0]
      const py = points[p + 1] - middle[1]
      const pz = points[p + 2] - middle[2]
      flat[p] = size / 2 + (px * ux + pz * uz) * scale
      flat[p + 1] = size / 2 + (px * vx + py * vy + pz * vz) * scale
      flat[p + 2] = px * d[0] + py * d[1] + pz * d[2]
    }
    near.fill(-9)
    rasterTriangles(flat, 3, triangles, size, size, (pixel, t, b0, b1, b2) => {
      const depth = b0 * flat[triangles[t * 3] * 3 + 2] + b1 * flat[triangles[t * 3 + 1] * 3 + 2] + b2 * flat[triangles[t * 3 + 2] * 3 + 2]
      if (depth > near[pixel]) near[pixel] = depth
    })
    if (hair) {
      const { points: h } = hair
      layers.fill(0)
      tips.fill(-9)
      for (let p = 0; p < h.length; p += 3) {
        const px = h[p] - middle[0]
        const py = h[p + 1] - middle[1]
        const pz = h[p + 2] - middle[2]
        const x = (size / 2 + (px * ux + pz * uz) * scale) | 0
        const q = (size / 2 + (px * vx + py * vy + pz * vz) * scale) | 0
        if (x < 0 || q < 0 || x >= size || q >= size) continue
        const pixel = q * size + x
        const depth = px * d[0] + py * d[1] + pz * d[2]
        // hair behind the head does not count
        if (depth < near[pixel]) continue
        layers[pixel] += layer
        if (depth > tips[pixel]) tips[pixel] = depth
      }
    }
    for (let p = 0; p < count; p++) {
      const facing = normals[p * 3] * d[0] + normals[p * 3 + 1] * d[1] + normals[p * 3 + 2] * d[2]
      if (facing <= 0.02) continue
      const w = facing * bright
      all[p] += w
      // a surface seen at an angle changes its distance within a pixel
      const own = flat[p * 3 + 2] + SLACK + Math.min(4, Math.sqrt(1 - Math.min(1, facing * facing)) / facing) / scale
      // the four pixels around, for soft edges
      const x = Math.min(size - 2, Math.max(0, flat[p * 3] - 0.5))
      const q = Math.min(size - 2, Math.max(0, flat[p * 3 + 1] - 0.5))
      const x0 = x | 0
      const y0 = q | 0
      let open = 0
      for (let j = 0; j < 2; j++)
        for (let k = 0; k < 2; k++) {
          const pixel = (y0 + j) * size + x0 + k
          if (near[pixel] > own) continue
          const part = (k ? x - x0 : 1 - x + x0) * (j ? q - y0 : 1 - q + y0)
          open += hair && tips[pixel] > own ? part * Math.exp(-layers[pixel]) : part
        }
      got[p] += w * open
    }
  }
  return Float32Array.from(got, (g, p) => {
    const share = all[p] > 0 ? g / all[p] : 0
    return share / (1 - BOUNCE * (1 - share))
  })
}

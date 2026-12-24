/**
 * Things in a hand: a strap, a grip, a phone. The networks tell them from skin only roughly, and what is left of them would
 * be painted on the fingers. A hand has one colour, and its own shadows make that redder, never neutral. So what is much
 * darker than the rest of this hand without its red, or greener than it, is something else.
 */
import { components, luminance, morph, plane, type Component, type Plane } from '@/core/image'
import { clamp } from '@/core/linalg'
import { projectPoints, rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import type { Cover } from '@/photo/covers'
import { least, shade } from './light'
import { hueOf } from './shadows'
import { SKIN, type Shot } from './shot'
import { average, EPS } from './texels'

/** Width of a cell in metres, and how many of them beside the hand of the model still belong to the one in the photo. */
const CELL = 0.0014
const BESIDE = 5
/** Fewer cells tell nothing about the colour of a hand, and fewer foreign ones side by side are only noise. */
const FEW = 40
const NOISE = 4
/** Metres from the tip of a finger to the middle of its nail at most, and cells of the largest nail: dark varnish stays. */
const NAIL = 0.013
const NAILS = 90

/** Whether skin of a hand can look like this, all against the middle of that hand: `level` in log units, `warm` and `rosy` as in shadows.ts. */
export const foreign = (level: number, warm: number, rosy: number) => (level < -1.2 && warm < -0.12) || (level < -1.9 && warm < 0.05) || rosy < -0.1 - 0.05 * clamp(level, 0, 1)

export interface Hand {
  /** Among the points of the skin. */
  triangles: ArrayLike<number>
  /** Where the photo shows the tips of the fingers, in pixels of the detail image. */
  tips: [x: number, y: number][]
}

/** How much of a pixel of the detail image something in a hand covers. */
export function heldIn(shot: Shot, light: ArrayLike<number>, tone: Vec3, points: Float32Array, hands: Hand[]): Cover | null {
  const { camera, image } = shot
  const weakest = least(light)
  const share = new Float32Array(4)
  const normal = new Float64Array(3)
  const [rgb, lit] = [new Float32Array(3), new Float32Array(3)]
  const usual = Math.log(luminance(...tone) + EPS)
  const found: { x: number; y: number; step: number; mask: Plane }[] = []
  const flat = projectPoints(camera, points)
  for (const { triangles, tips } of hands) {
    if (!triangles.length) continue
    let [x0, y0, x1, y1, depth] = [Infinity, Infinity, -Infinity, -Infinity, 0]
    for (let i = 0; i < triangles.length; i++) {
      const [x, y] = [flat[triangles[i] * 3], flat[triangles[i] * 3 + 1]]
      ;[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)]
      depth -= points[triangles[i] * 3 + 2] / triangles.length
    }
    const step = Math.max(1, (CELL * camera.focal) / depth)
    ;[x0, y0] = [Math.max(0, Math.floor(x0 - BESIDE * step)), Math.max(0, Math.floor(y0 - BESIDE * step))]
    const [w, h] = [Math.ceil((Math.min(image.width, x1 + BESIDE * step) - x0) / step), Math.ceil((Math.min(image.height, y1 + BESIDE * step) - y0) / step)]
    if (!(w > 2 && h > 2)) continue

    const own = plane(w, h)
    rasterTriangles(Float32Array.from(flat, (v, i) => (i % 3 === 0 ? (v - x0) / step : i % 3 === 1 ? (v - y0) / step : v)), 3, triangles, w, h, (i) => (own.data[i] = 1))
    const near = morph(own, BESIDE)
    const cells: { at: number; look: number[] }[] = []
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const at = y * w + x
        const [px, py] = [x0 + (x + 0.5) * step, y0 + (y + 0.5) * step]
        share.fill(0)
        if (!near.data[at] || px >= image.width || py >= image.height || shot.material(px, py, share) < 0.3 || share[SKIN] < 0.5 || !shot.normal(px, py, normal)) continue
        average(image, px, py, step, rgb)
        shade(light, normal[0], normal[1], normal[2], lit)
        for (let c = 0; c < 3; c++) rgb[c] /= Math.max(weakest, lit[c])
        cells.push({ at, look: [Math.log(luminance(rgb[0], rgb[1], rgb[2]) + EPS) - usual, ...hueOf(rgb)] })
      }
    if (cells.length < FEW) continue
    const middle = [0, 1, 2].map((c) => cells.map(({ look }) => look[c]).sort((a, b) => a - b)[cells.length >> 1])
    const things = plane(w, h)
    for (const { at, look } of cells) if (foreign(look[0] - middle[0], look[1] - middle[1], look[2] - middle[2])) things.data[at] = 1
    const { labels, list } = components(things)
    const reach = (NAIL * camera.focal) / depth
    const isNail = ({ area, minX, minY, maxX, maxY }: Component) => area < NAILS && tips.some(([x, y]) => Math.hypot(x0 + ((minX + maxX + 1) / 2) * step - x, y0 + ((minY + maxY + 1) / 2) * step - y) < reach)
    const large = new Set(list.filter((c) => c.area >= NOISE && !isNail(c)).map((c) => c.id))
    if (!large.size) continue
    // the colour of a thing gets into the pixels beside it
    found.push({ x: x0, y: y0, step, mask: morph({ ...things, data: things.data.map((v, i) => (large.has(labels[i]) ? v : 0)) }, 1) })
  }
  if (!found.length) return null
  return (px, py) => {
    let most = 0
    for (const { x, y, step, mask } of found) {
      const [i, j] = [Math.floor((px - x) / step), Math.floor((py - y) / step)]
      if (i >= 0 && j >= 0 && i < mask.width && j < mask.height) most = Math.max(most, mask.data[j * mask.width + i])
    }
    return most
  }
}

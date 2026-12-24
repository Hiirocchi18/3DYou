/**
 * A face has two halves. Brows, lashes and beards that a photo shows on one side only, because the head is turned or hair or
 * glasses lie over the other, are its mirror image there. Where both halves are seen their skin gets the same tone, because what
 * makes one of them darker or greener is the light. Brows that nobody can see at all are usual ones.
 */
import { VERTS, type BodyModel } from '@/body/BodyModel'
import type { RenderSurface } from '@/body/surface'
import { gaussianBlur, luminance, plane, samplePlane } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { rasterTriangles } from '@/core/raster'
import { cross, dot, sub, type Vec3 } from '@/core/vec'
import { growBrows } from '@/hair/brows'
import type { BodyField } from '@/hair/field'
import { BROWS } from '@/hair/recipes'
import { random, Scalp } from '@/hair/scalp'
import type { SeenSkin, SkinMap } from './seen'
import { EPS, linear, lookup, toByte } from './texels'

const twins = new WeakMap<RenderSurface, Int32Array>()

/** For every point of the surface the one on the other side of the body, or -1. */
export function twinPoints(surface: RenderSurface, model: BodyModel): Int32Array {
  const known = twins.get(surface)
  if (known) return known
  // lids and lips touch, so places cannot tell points apart. In a space where every vertex has a place of its own they can
  const rand = random(7)
  const places = Float32Array.from({ length: VERTS * 3 }, () => rand())
  const here = surface.points(places)
  const there = surface.points(places.map((_, i) => places[model.mirror[(i / 3) | 0] * 3 + (i % 3)]))
  const count = surface.pointCount
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => here[a * 3] - here[b * 3])
  const sorted = Float32Array.from(order, (i) => here[i * 3])
  const NEAR = 1e-5
  const out = new Int32Array(count).fill(-1)
  for (let i = 0; i < count; i++) {
    let [low, high] = [0, count]
    while (low < high) {
      const middle = (low + high) >> 1
      if (sorted[middle] < there[i * 3] - NEAR) low = middle + 1
      else high = middle
    }
    for (; low < count && sorted[low] < there[i * 3] + NEAR; low++) {
      const j = order[low]
      if (Math.abs(here[j * 3 + 1] - there[i * 3 + 1]) < NEAR && Math.abs(here[j * 3 + 2] - there[i * 3 + 2]) < NEAR) out[i] = j
    }
  }
  twins.set(surface, out)
  return out
}

/** For every texel on the skin of the head the one that shows the same place of the other half, or -1. */
export function twinTexels({ surface, xy, size }: Pick<SkinMap, 'surface' | 'xy' | 'size'>, model: BodyModel, head: ArrayLike<number>): Int32Array {
  const twin = twinPoints(surface, model)
  const { tris, pointTris, pointOf } = surface
  // where a point lies on the map, or -2 at a seam
  const corner = new Int32Array(surface.pointCount).fill(-1)
  for (let i = 0; i < pointOf.length; i++) corner[pointOf[i]] = corner[pointOf[i]] === -1 ? i : -2
  const picked: number[] = []
  const far: number[] = []
  for (let t = 0; t < tris.length; t += 3) {
    const points = [pointTris[t], pointTris[t + 1], pointTris[t + 2]]
    const others = points.map((p) => (head[p] > 0.5 && twin[p] >= 0 ? corner[twin[p]] : -2))
    if (others.some((o) => o < 0)) continue
    picked.push(tris[t], tris[t + 1], tris[t + 2])
    far.push(...others)
  }
  const out = new Int32Array(size * size).fill(-1)
  rasterTriangles(xy, 2, picked, size, size, (pixel, t, b0, b1, b2) => {
    const [a, b, c] = [far[t * 3], far[t * 3 + 1], far[t * 3 + 2]]
    const x = Math.floor(b0 * xy[a * 2] + b1 * xy[b * 2] + b2 * xy[c * 2])
    const y = Math.floor(b0 * xy[a * 2 + 1] + b1 * xy[b * 2 + 1] + b2 * xy[c * 2 + 1])
    if (x >= 0 && y >= 0 && x < size && y < size) out[pixel] = y * size + x
  })
  return out
}

/** The halves of a face may differ by this much over some millimetres: in lightness, `warm` and `rosy`, as logs. */
const UNLIKE = [0.05, 0.02, 0.015]
/** Texels to a cell in which the halves are compared, for a map of 2048, and cells over which their tone is taken. */
const CELL = 4
const SOFT = 3

/** Gives the skin of both halves of a face the same tone where the photo shows both. Changes `seen.color`. */
export function alikeHalves({ size, base }: SkinMap, { color, brows, lipped, mixed, cover }: Pick<SeenSkin, 'color' | 'brows' | 'lipped' | 'mixed' | 'cover'>, twin: Int32Array): void {
  const step = Math.max(1, Math.round((CELL * size) / 2048))
  const n = Math.ceil(size / step)
  const from = lookup(base, size)
  const [weight, sums] = [plane(n, n), [0, 1, 2].map(() => plane(n, n))]
  const [count, atX, atY] = [0, 1, 2].map(() => new Float32Array(n * n))
  const cellOf = (pixel: number) => Math.floor((pixel % size) / step) + Math.floor(Math.floor(pixel / size) / step) * n
  const off = [0, 0, 0]
  for (let pixel = 0; pixel < twin.length; pixel++) {
    const other = twin[pixel]
    if (other < 0) continue
    const cell = cellOf(pixel)
    count[cell]++
    atX[cell] += other % size
    atY[cell] += Math.floor(other / size)
    // hair that begins on one side only is no tone of the skin
    const w = (color.data[pixel * 4 + 3] / 255) * (1 - Math.max(brows[pixel], lipped[pixel], mixed[pixel]) / 255) * smoothstep(0.85, 0.98, cover[pixel] / 255)
    if (!w) continue
    const q = from(pixel)
    for (let k = 0; k < 3; k++) off[k] = Math.log((linear[color.data[pixel * 4 + k]] + EPS) / (linear[base.data[q + k]] + EPS))
    const [r, g, b] = off
    weight.data[cell] += w
    ;[(r + 2 * g + b) / 4, (r - b) / 2, (r + b) / 4 - g / 2].forEach((v, k) => (sums[k].data[cell] += w * v))
  }
  const known = gaussianBlur(weight, SOFT)
  const tones = sums.map((sum) => gaussianBlur(sum, SOFT))
  const there = gaussianBlur({ ...weight, data: count }, SOFT)
  const change = [0, 1, 2].map(() => plane(n, n))
  for (let cell = 0; cell < count.length; cell++) {
    if (!count[cell]) continue
    const [x, y] = [(atX[cell] / count[cell] + 0.5) / step, (atY[cell] / count[cell] + 0.5) / step]
    const [mine, its] = [known.data[cell], samplePlane(known, x, y)]
    // both have to be seen well for their mean to say something
    const sure = smoothstep(0.15, 0.5, Math.min(mine, its) / Math.max(1e-6, there.data[cell]))
    if (!sure) continue
    for (let k = 0; k < 3; k++) {
      const unlike = tones[k].data[cell] / mine - samplePlane(tones[k], x, y) / its
      change[k].data[cell] = (-sure * (unlike - clamp(unlike, -UNLIKE[k], UNLIKE[k])) * its) / (mine + its)
    }
  }
  const smooth = change.map((of) => gaussianBlur(of, 1))
  for (let pixel = 0; pixel < twin.length; pixel++) {
    if (twin[pixel] < 0 || !color.data[pixel * 4 + 3]) continue
    const [x, y] = [((pixel % size) + 0.5) / step, (Math.floor(pixel / size) + 0.5) / step]
    const [level, warm, rosy] = smooth.map((of) => samplePlane(of, x, y))
    if (Math.abs(level) + Math.abs(warm) + Math.abs(rosy) < 1e-3) continue
    ;[level + rosy + warm, level - rosy, level + rosy - warm].forEach((v, k) => (color.data[pixel * 4 + k] = toByte((linear[color.data[pixel * 4 + k]] + EPS) * Math.exp(v) - EPS)))
  }
}

/** Hair on the skin as the photo shows it: how much each texel is hair, a byte, and its colour against that of bare skin, as logs. */
export interface Hairs {
  share: Uint8Array
  tone: Int8Array
}
/** Steps of `Hairs.tone` to one unit of a log. */
export const TONES = 40

/** A brow that is hidden wholly may lie this much lower than usual, in metres, below the rim of glasses. */
const LOWER = 0.008
const STEPS = 5
/** Brows are hidden when this share of their usual place is out of sight, and no more than a trace of them can be seen. */
const HIDDEN = 0.6
const TRACE = 0.12

/**
 * How much of each texel usual brows cover, a byte, for somebody whose brows are both hidden; null for everybody else. `seen` tells how
 * far the photo shows a texel, `browed` how much of a brow it shows there, both 0 to 1.
 */
export function usualBrows({ surface, xy, size }: Pick<SkinMap, 'surface' | 'xy' | 'size'>, model: BodyModel, seen: (pixel: number) => number, browed: (pixel: number) => number): Uint8Array | null {
  const scalp = new Scalp(model)
  // on the skin itself, so nothing has to keep the hairs out of it
  const { count, points, positions, radii, roots } = growBrows({ scalp, rest: scalp.average, field: { push: () => undefined } as unknown as BodyField }, BROWS['brows-natural'])
  const corner = new Int32Array(surface.pointCount).fill(-1)
  surface.pointOf.forEach((p, i) => (corner[p] = i))
  const at = (v: number): Vec3 => [scalp.average[v * 3], scalp.average[v * 3 + 1], scalp.average[v * 3 + 2]]
  const paint = [new Map<number, number>(), new Map<number, number>()]
  const down = [[0, 0], [0, 0]]
  const hairs = [0, 0]
  for (let s = 0; s < count; s++) {
    // the triangle of the root as a flat piece of the map
    const ids = [roots[s * 3], roots[s * 3 + 1], roots[s * 3 + 2]]
    const [a, b, c] = ids.map(at)
    const [u, v] = [sub(b, a), sub(c, a)]
    const n = cross(u, v)
    const area = dot(n, n)
    const places = ids.map((id) => [xy[corner[id] * 2], xy[corner[id] * 2 + 1]])
    const spot = (p: Vec3) => {
      const d = sub(p, a)
      const [k, l] = [dot(cross(d, v), n) / area, dot(cross(u, d), n) / area]
      return [0, 1].map((i) => places[0][i] * (1 - k - l) + places[1][i] * k + places[2][i] * l)
    }
    const point = (i: number): Vec3 => [0, 1, 2].map((k) => positions[(s * points + i) * 3 + k]) as Vec3
    const side = point(0)[0] > 0 ? 0 : 1
    const [root, below] = [spot(point(0)), spot(sub(point(0), [0, 0.001, 0]))]
    hairs[side]++
    for (let k = 0; k < 2; k++) down[side][k] += (below[k] - root[k]) * 1000
    // texels to a metre here
    const dense = Math.sqrt(Math.abs((places[1][0] - places[0][0]) * (places[2][1] - places[0][1]) - (places[1][1] - places[0][1]) * (places[2][0] - places[0][0])) / Math.sqrt(area))
    let last = root
    for (let i = 1; i < points; i++) {
      const next = spot(point(i))
      const long = Math.hypot(next[0] - last[0], next[1] - last[1])
      const parts = Math.max(1, Math.ceil(long * 2))
      for (let j = 0; j < parts; j++) {
        const [x, y] = [0, 1].map((k) => lerp(last[k], next[k], (j + 0.5) / parts) - 0.5)
        const [x0, y0] = [Math.floor(x), Math.floor(y)]
        // hairs end in a tip
        const ink = (long / parts) * 2 * radii[s] * dense * (1 - (i / points) ** 3)
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const [px, py] = [x0 + dx, y0 + dy]
          if (px < 0 || py < 0 || px >= size || py >= size) continue
          const pixel = py * size + px
          paint[side].set(pixel, (paint[side].get(pixel) ?? 0) + ink * (1 - Math.abs(x - px)) * (1 - Math.abs(y - py)))
        }
      }
      last = next
    }
  }
  const out = new Uint8Array(size * size)
  let any = false
  // a trace of one brow is enough: the other is its mirror image
  const trace = paint.map((ink) => {
    let [sum, all] = [0, 0]
    for (const [pixel, v] of ink) {
      const w = Math.min(1, v * 4)
      sum += w * browed(pixel)
      all += w
    }
    return sum / Math.max(1e-6, all)
  })
  if (Math.max(...trace) > TRACE) return null
  paint.forEach((ink, side) => {
    const thick = [...ink.values()].sort((p, q) => q - p)
    if (!thick.length) return
    // hairs lie over each other, and the thickest part of a brow hides most of the skin
    const gain = 1.6 / Math.max(1e-6, thick[Math.floor(thick.length * 0.12)])
    const [dx, dy] = down[side].map((v) => v / Math.max(1, hairs[side]))
    let best = { hidden: 0, x: 0, y: 0 }
    for (let i = 0; i <= STEPS; i++) {
      const [x, y] = [dx, dy].map((v) => Math.round((v * LOWER * i) / STEPS))
      let [sum, all] = [0, 0]
      for (const [pixel, v] of ink) {
        const w = Math.min(1, v * gain)
        sum += w * (1 - seen(pixel + y * size + x))
        all += w
      }
      // no lower than it has to
      if (sum / all > best.hidden + 0.04) best = { hidden: sum / all, x, y }
    }
    if (best.hidden < HIDDEN) return
    any = true
    for (const [pixel, v] of ink) out[pixel + best.y * size + best.x] = Math.round(255 * (1 - Math.exp(-v * gain)) * (1 - seen(pixel + best.y * size + best.x)))
  })
  return any ? out : null
}

/** The colour of the brows of somebody with such hair: brows are rarely as light as the hair. */
export function browTone(hair: Vec3): Vec3 {
  const less = lerp(1, 0.5, smoothstep(0.04, 0.3, luminance(hair[0], hair[1], hair[2])))
  return [hair[0] * less, hair[1] * less * 0.96, hair[2] * less * 0.9]
}

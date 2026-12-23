/** Lays the skin of a closer photo over that of the first one, in the tone which the first one gives to the same places. */
import { clamp, smoothstep } from '@/core/linalg'
import { rasterTriangles } from '@/core/raster'
import type { Edges } from '@/fit/edges'
import { spreadValues } from '@/fit/register'
import type { SeenSkin, SkinMap } from './seen'
import { EPS, linear, toByte } from './texels'

/** Shades wider than about six times this, in metres, follow the first photo; everything finer comes from the closer one. */
const SCALE = 0.008
/** Largest difference in tone between the photos that still counts as the same skin, in log units. */
const SAME = 0.9

type Layer = Pick<SeenSkin, 'color' | 'relief' | 'ratio' | 'known' | 'coarseness' | 'shown'>

export interface LayOptions {
  net: Edges
  /** How much of each point of the surface comes from the closer photo at most, 0 to 1. */
  share: Float32Array
  /** Difference in tone where only the closer photo shows skin, as a log ratio per channel. */
  usual: number[]
}

/** Changes `under`. */
export function layOver({ surface, xy, size }: SkinMap, under: Layer, over: Layer, { net, share, usual }: LayOptions): void {
  const { tris, pointTris, pointCount } = surface
  // a photo only helps where it is sharper
  const better = Float32Array.from(over.coarseness, (c, t) => smoothstep(1.05, 0.7, c / Math.max(1e-6, under.coarseness[t])))
  const [below, above] = [under.color.data, over.color.data]
  const weightAt = (pixel: number, t: number, b0: number, b1: number, b2: number) => {
    const known = below[pixel * 4 + 3] / 255
    return (above[pixel * 4 + 3] / 255) * (b0 * share[pointTris[t * 3]] + b1 * share[pointTris[t * 3 + 1]] + b2 * share[pointTris[t * 3 + 2]]) * (1 - known * (1 - better[t]))
  }

  const sums = new Float64Array(pointCount * 3)
  const weights = new Float64Array(pointCount)
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    const o = pixel * 4
    const w = (weightAt(pixel, t, b0, b1, b2) * below[o + 3]) / 255
    if (w < 0.02) return
    const corners = [[pointTris[t * 3], b0 * w], [pointTris[t * 3 + 1], b1 * w], [pointTris[t * 3 + 2], b2 * w]]
    for (const [v, k] of corners) weights[v] += k
    for (let c = 0; c < 3; c++) {
      const off = clamp(Math.log((linear[below[o + c]] + EPS) / (linear[above[o + c]] + EPS)), -SAME, SAME)
      for (const [v, k] of corners) sums[v * 3 + c] += k * off
    }
  })
  let total = 0
  const mean = [0, 0, 0]
  for (let v = 0; v < pointCount; v++) {
    total += weights[v]
    for (let c = 0; c < 3; c++) mean[c] += sums[v * 3 + c]
  }
  const texel = net.area.reduce((s, a) => s + a, 0) / (size * size * 0.7)
  // a few hundred texels are no proof of anything
  const proof = total / (total + 2000)
  const tone = [0, 1, 2].map((c) => {
    const rest = usual[c] + (mean[c] / Math.max(1, total) - usual[c]) * proof
    return spreadValues(net, Float64Array.from(weights, (w, v) => (w > 0 ? sums[v * 3 + c] / w : rest)), weights.map((w) => w * texel), SCALE, rest, 0.02)
  })

  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    const w = weightAt(pixel, t, b0, b1, b2)
    if (w < 0.004) return
    const [a, b, d] = [pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2]]
    const o = pixel * 4
    const kept = (below[o + 3] / 255) * (1 - w)
    for (let c = 0; c < 3; c++) {
      const near = (linear[above[o + c]] + EPS) * Math.exp(b0 * tone[c][a] + b1 * tone[c][b] + b2 * tone[c][d]) - EPS
      below[o + c] = toByte((near * w + linear[below[o + c]] * kept) / (w + kept))
      under.relief.data[o + c] = Math.round(over.relief.data[o + c] * w + under.relief.data[o + c] * (1 - w))
    }
    below[o + 3] = Math.round(255 * (w + kept))
    // the light of the first photo knows nothing of the finer detail
    under.shown.trust[pixel] *= 1 - w
  })

  for (let v = 0; v < pointCount; v++) {
    const w = share[v]
    if (!w || !over.known[v]) continue
    for (let c = 0; c < 3; c++) under.ratio[v * 3 + c] += w * (over.ratio[v * 3 + c] + tone[c][v] * over.known[v])
    under.known[v] += w * over.known[v]
  }
}

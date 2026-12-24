/**
 * The CC0 skins are paintings: their faces have dark lids, shaded folds and light on nose and forehead. A person's own skin
 * has nothing of that, so the skin that the photo is compared with gets an even face. Pores, freckles, lips, nostrils and
 * the inside of the lids stay.
 */
import type { BodyModel } from '@/body/BodyModel'
import type { RenderSurface } from '@/body/surface'
import { gaussianBlur, plane, type Rgba } from '@/core/image'
import { rasterTriangles } from '@/core/raster'
import { OPENINGS } from '@/fit/skin'
import { fan, LIPS, NOSTRILS } from './rings'
import { EPS, linear, toByte } from './texels'

/** Steps of lightness, `warm` and `rosy` over more than a few millimetres that bare faces have, and those of finer things. */
const LARGE = [0.07, 0.05, 0.035]
const FINE = [0.12, 0.05, 0.035]
/** Texels, for a map of 2048: what counts as fine. */
const SOFT = 7

const bend = (v: number, limit: number) => limit * Math.tanh(v / limit)
const cache = new WeakMap<Rgba, Rgba>()

/** `head` tells how much each point of the surface belongs to the head. */
export function neutralFace(base: Rgba, model: BodyModel, { tris, pointTris, uvs }: RenderSurface, head: Float32Array): Rgba {
  const known = cache.get(base)
  if (known) return known
  const { width: w, height: h } = base
  const xy = Float32Array.from(uvs, (v, i) => (i % 2 ? (1 - v) * h : v * w))
  const share = plane(w, h)
  let [x0, y0, x1, y1] = [w, h, -1, -1]
  rasterTriangles(xy, 2, tris, w, h, (pixel, t, b0, b1, b2) => {
    const v = b0 * head[pointTris[t * 3]] + b1 * head[pointTris[t * 3 + 1]] + b2 * head[pointTris[t * 3 + 2]]
    if (v <= 0.004) return
    share.data[pixel] = Math.min(1, v)
    const [x, y] = [pixel % w, (pixel / w) | 0]
    ;[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)]
  })
  if (x1 < 0) return base
  const [cw, ch] = [x1 - x0 + 1, y1 - y0 + 1]
  const inside = plane(cw, ch)
  const logs = [plane(cw, ch), plane(cw, ch), plane(cw, ch)]
  for (let i = 0; i < inside.data.length; i++) {
    const pixel = ((i / cw) | 0) * w + (i % cw) + y0 * w + x0
    if (!share.data[pixel]) continue
    inside.data[i] = 1
    const [r, g, b] = [0, 1, 2].map((k) => Math.log(linear[base.data[pixel * 4 + k]] + EPS))
    logs[0].data[i] = (r + 2 * g + b) / 4
    logs[1].data[i] = (r - b) / 2
    logs[2].data[i] = (r + b) / 4 - g / 2
  }
  const parts = plane(cw, ch)
  for (const [ring, k] of [[LIPS, 1.06], [OPENINGS[0], 0.98], [OPENINGS[1], 0.98], [NOSTRILS[0], 0.95], [NOSTRILS[1], 0.95]] as const) fan(ringOf(model, ring).map(([u, v]) => [u * w - x0, v * h - y0]), k, parts)
  const soft = (SOFT * w) / 2048
  const { data: part } = gaussianBlur(parts, soft / 3)

  const count = gaussianBlur(inside, soft).data
  const even = logs.map((of, k) => {
    const low = gaussianBlur({ ...of, data: of.data.map((v, i) => v * inside.data[i]) }, soft).data
    // the tone that most of the head has
    const list: number[] = []
    for (let i = 0; i < low.length; i += 13) if (inside.data[i] && !parts.data[i]) list.push(low[i] / count[i])
    const tone = list.sort((a, b) => a - b)[list.length >> 1] ?? 0
    return of.data.map((v, i) => {
      if (!inside.data[i]) return 0
      const around = low[i] / count[i]
      return tone + bend(around - tone, LARGE[k]) + bend(v - around, FINE[k])
    })
  })
  const out: Rgba = { width: w, height: h, data: base.data.slice() }
  for (let i = 0; i < inside.data.length; i++) {
    const pixel = ((i / cw) | 0) * w + (i % cw) + y0 * w + x0
    const amount = share.data[pixel] * (1 - part[i])
    if (!inside.data[i] || amount <= 0) continue
    const [level, warm, rosy] = logs.map((of, k) => of.data[i] + (even[k][i] - of.data[i]) * amount)
    const rgb = [level + warm + rosy, level - rosy, level - warm + rosy]
    for (let k = 0; k < 3; k++) out.data[pixel * 4 + k] = toByte(Math.exp(rgb[k]) - EPS)
  }
  cache.set(base, out)
  return out
}

/** Face landmarks on the skin map, 0 to 1 from its upper left corner. */
function ringOf(model: BodyModel, ids: readonly number[]): number[][] {
  const wanted = new Set(ids.flatMap((id) => [0, 1, 2].map((k) => model.faceIds[id * 3 + k])))
  const at = new Map<number, [number, number]>()
  for (let i = 0; i < model.quads.length; i++) {
    const v = model.quads[i]
    if (wanted.has(v) && !at.has(v)) at.set(v, [model.uvs[model.uvQuads[i] * 2], 1 - model.uvs[model.uvQuads[i] * 2 + 1]])
  }
  return ids.map((id) => {
    const sum = [0, 0]
    for (let k = 0; k < 3; k++) {
      const uv = at.get(model.faceIds[id * 3 + k])
      if (uv) for (const c of [0, 1]) sum[c] += model.faceWeights[id * 3 + k] * uv[c]
    }
    return sum
  })
}

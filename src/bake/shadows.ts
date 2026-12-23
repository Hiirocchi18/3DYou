/**
 * Shadows which other things throw on the skin: the chin on the neck, strands on a cheek, a strap on the shoulder. The
 * smooth light that was measured in the photo cannot explain them, so they would stick to the skin like dirt as soon as
 * the light changes. Here they are told apart from the colour of the skin, on a coarse grid over the photo: skin
 * changes its tone slowly from place to place, and everything finer than a finger is a mark on it. What lies between
 * is a shadow.
 */
import { gaussianBlur, luminance, morph, plane, pullPush, samplePlane, type Plane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import { projectPoints, rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import { OPENINGS } from '@/fit/skin'
import type { Detail, FaceResult } from '@/photo/types'
import { shade } from './light'
import { CLOTH, HAIR, OTHER, SKIN, type Shot } from './shot'
import { EPS } from './texels'

/** Width of a cell of the grid in metres, and the most cells on a side. */
const CELL = 0.0014
const MOST = 1100
/** Metres: over this distance the skin of one person keeps its tone, and marks narrower than this are no shadows. */
const TONE = 0.05
const MARK = 0.009
/** Differences in lightness, in log units, that are nothing but skin, and the darkest shadow. */
const PLAIN = 0.07
const DARKEST = 1.9
/** Pull of all skin towards the person's mean tone, against the evidence around a place. */
const SAME = 0.15
/** Largest tint of a shadow, and the byte that stands for none. */
export const TINT = 0.6
export const NO_TINT = 191

const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
const BROWS = [
  [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
]

export interface CastShadows {
  /**
   * Shadow at a pixel of the detail image, for skin whose lightness there is `level`: the share of its light that it gets,
   * 0 to 1, and how much bluer (above 0) or warmer (below 0) this light is than usual.
   */
  at(x: number, y: number, level: number, out: Shadow): void
}

export interface Shadow {
  share: number
  tint: number
}

/** What a shadow leaves of each channel. The skin material does the same with the bytes of the map. */
export const channelsOf = ({ share, tint }: Shadow): Vec3 => [share ** (1 + tint), share, share ** (1 - tint)]

/** A shadow as two bytes of a texture, and back. */
export const shareByte = (share: number) => Math.round(255 * Math.sqrt(clamp(share, 0, 1)))
export const tintByte = (tint: number) => Math.round(NO_TINT + (tint / TINT) * 64)
export const ofBytes = (share: number, tint: number): Shadow => ({ share: (share / 255) ** 2, tint: ((tint - NO_TINT) / 64) * TINT })

export interface ShadowInput {
  shot: Shot
  detail: Detail
  light: ArrayLike<number>
  tone: Vec3
  face: FaceResult | null
  /** Skin vertices in camera space with their triangles, and where a beard darkens them. */
  points: Float32Array
  triangles: ArrayLike<number>
  beard: Float32Array | null
}

export function castShadows({ shot, detail, light, tone, face, points, triangles, beard }: ShadowInput): CastShadows {
  const { camera, image } = shot
  let depth = 0
  for (let i = 2; i < points.length; i += 3) depth -= (points[i] * 3) / points.length
  const step = Math.max(1, (CELL * camera.focal) / depth, Math.max(image.width, image.height) / MOST)
  const [w, h] = [Math.ceil(image.width / step), Math.ceil(image.height / step)]
  const cells = (metres: number) => (metres * camera.focal) / depth / step

  // lightness of the skin under the smooth light, and how red it is, as logs against the person's tone
  const level = plane(w, h)
  const warmth = plane(w, h)
  const skin = plane(w, h)
  const hair = plane(w, h)
  const share = new Float32Array(4)
  const normal = new Float64Array(3)
  const rgb = new Float32Array(3)
  const lit = new Float32Array(3)
  const usual = Math.log(luminance(...tone) + EPS)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [px, py] = [(x + 0.5) * step, (y + 0.5) * step]
      share.fill(0)
      const inside = shot.material(px, py, share)
      if (share[HAIR] > 0.6) hair.data[y * w + x] = 1
      if (share[SKIN] < 0.5 || share[SKIN] < share[HAIR] + share[CLOTH] + share[OTHER] || inside < 0.3 || !shot.normal(px, py, normal)) continue
      average(image, px, py, step, rgb)
      shade(light, normal[0], normal[1], normal[2], lit)
      const i = y * w + x
      for (let c = 0; c < 3; c++) rgb[c] /= Math.max(0.25, lit[c])
      level.data[i] = Math.log(luminance(rgb[0], rgb[1], rgb[2]) + EPS) - usual
      warmth.data[i] = Math.log(((rgb[0] + EPS) * (tone[2] + EPS)) / ((rgb[2] + EPS) * (tone[0] + EPS)))
      skin.data[i] = 1
    }

  // lips, brows, lids and beards are dark by themselves
  const drawn = plane(w, h)
  if (face) {
    const at = (id: number) => [((face.points[id * 3] - detail.x) * detail.scale) / step, ((face.points[id * 3 + 1] - detail.y) * detail.scale) / step]
    for (const [ring, k] of [[LIPS, 1.12], [BROWS[0], 1.25], [BROWS[1], 1.25], [OPENINGS[0], 1.55], [OPENINGS[1], 1.55]] as const) fan(ring.map(at), k, drawn)
  }
  if (beard) {
    const flat = projectPoints({ width: w, height: h, focal: camera.focal / step, cx: camera.cx / step, cy: camera.cy / step }, points)
    rasterTriangles(flat, 3, triangles, w, h, (i, t, b0, b1, b2) => {
      drawn.data[i] = Math.max(drawn.data[i], b0 * beard[triangles[t * 3]] + b1 * beard[triangles[t * 3 + 1]] + b2 * beard[triangles[t * 3 + 2]])
    })
  }
  const bare = { ...skin, data: skin.data.map((v, i) => v * (1 - smoothstep(0.1, 0.4, drawn.data[i]))) }

  // the tone which the lit skin has around a place
  const wide = cells(TONE)
  let expected = plane(w, h)
  let red = plane(w, h)
  for (let round = 0; round < 5; round++) {
    const trust = { ...bare, data: bare.data.map((v, i) => { const off = level.data[i] - expected.data[i]; return v / (1 + (off / (off < 0 ? 0.16 : 0.3)) ** 4) }) }
    const weight = gaussianBlur(trust, wide).data
    const around = (of: Plane) => { const sum = gaussianBlur({ ...of, data: of.data.map((v, i) => v * trust.data[i]) }, wide); return { ...sum, data: sum.data.map((v, i) => v / (weight[i] + SAME)) } }
    expected = around(level)
    if (round === 4) red = around(warmth)
  }

  // texture goes, edges stay; then thin and small dark things go as well
  const smooth = flatten(level, skin, Math.max(1, cells(0.0035)))
  const gone = plane(w, h)
  for (let i = 0; i < gone.data.length; i++) gone.data[i] = skin.data[i] ? clamp(smooth.data[i] - expected.data[i], -DARKEST, 0) : -DARKEST
  const radius = cells(MARK / 2)
  const wider = morph(gone, radius)
  for (let i = 0; i < gone.data.length; i++) if (!skin.data[i]) wider.data[i] = 0
  const { data: shadow } = morph(wider, -radius)
  // drawn parts of the face get the shadow of the skin around them, and hair on the scalp none at all
  for (let i = 0; i < shadow.length; i++) if (hair.data[i]) shadow[i] = 0
  pullPush({ width: w, height: h, channels: 1, data: shadow }, { ...skin, data: bare.data.map((v, i) => (v > 0.5 || hair.data[i] ? 1 : 0)) })
  for (let i = 0; i < shadow.length; i++) {
    const off = -shadow[i] - PLAIN
    shadow[i] = off > 0 ? -off * (1 - Math.exp(-off / PLAIN)) : 0
  }

  // at the edges of shadows the pixels of the photo decide, so the shadow is told as a function of the lightness
  const near = Math.max(1, cells(0.003))
  const { gain, base } = follow({ ...level, data: shadow }, level, bare, near)
  const blue = gaussianBlur({ ...warmth, data: shadow.map((s, i) => bare.data[i] * s * (warmth.data[i] - red.data[i])) }, near * 1.5).data
  const square = gaussianBlur({ ...warmth, data: shadow.map((s, i) => bare.data[i] * s * s) }, near * 1.5).data
  const tint = { ...warmth, data: blue.map((v, i) => clamp(v / (2 * (square[i] + 0.01)), -TINT, TINT)) }

  return {
    at(x, y, l, out) {
      const [u, v] = [x / step, y / step]
      const own = Math.log(l + EPS) - usual
      out.share = Math.exp(clamp(samplePlane(gain, u, v) * own + samplePlane(base, u, v), -DARKEST, 0))
      out.tint = samplePlane(tint, u, v)
    },
  }
}

/** `target` near each place as gain x guide + base, learnt where the mask is set. */
function follow(target: Plane, guide: Plane, mask: Plane, radius: number): { gain: Plane; base: Plane } {
  const blur = (data: Float32Array) => gaussianBlur({ ...target, data }, radius)
  const [t, g, m] = [target.data, guide.data, mask.data]
  const count = blur(m).data
  const [mt, mg] = [blur(t.map((v, i) => v * m[i])).data, blur(g.map((v, i) => v * m[i])).data]
  const [both, square] = [blur(t.map((v, i) => v * g[i] * m[i])).data, blur(g.map((v) => v * v).map((v, i) => v * m[i])).data]
  const gain = new Float32Array(t.length)
  const base = t.slice()
  for (let i = 0; i < t.length; i++) {
    if (m[i] < 0.5 || count[i] < 0.05) continue
    const [a, b] = [mt[i] / count[i], mg[i] / count[i]]
    gain[i] = clamp((both[i] / count[i] - a * b) / (Math.max(0, square[i] / count[i] - b * b) + 0.004), 0, 1)
    base[i] = a - gain[i] * b
  }
  return { gain: blur(gain), base: blur(base) }
}

/** Mean colour of the pixels within a cell, linear. */
function average({ width, height, data }: Shot['image'], x: number, y: number, step: number, out: Float32Array): void {
  const r = (step - 1) / 2
  const [x0, x1] = [Math.max(0, Math.floor(x - r)), Math.min(width - 1, Math.floor(x + r))]
  const [y0, y1] = [Math.max(0, Math.floor(y - r)), Math.min(height - 1, Math.floor(y + r))]
  out.fill(0)
  for (let j = y0; j <= y1; j++)
    for (let i = x0; i <= x1; i++) {
      const o = (j * width + i) * 4
      for (let c = 0; c < 3; c++) out[c] += LINEAR[data[o + c]]
    }
  const count = Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1))
  for (let c = 0; c < 3; c++) out[c] /= count
}

/** Smooths what varies little and keeps what varies much: a guided filter with the picture as its own guide. */
function flatten(src: Plane, mask: Plane, radius: number): Plane {
  const blur = (data: Float32Array) => gaussianBlur({ ...src, data }, radius).data
  const count = blur(mask.data)
  const mean = blur(src.data.map((v, i) => v * mask.data[i]))
  const square = blur(src.data.map((v, i) => v * v * mask.data[i]))
  const gain = new Float32Array(mean.length)
  const base = new Float32Array(mean.length)
  for (let i = 0; i < mean.length; i++) {
    if (!mask.data[i]) continue
    const m = mean[i] / count[i]
    const varied = Math.max(0, square[i] / count[i] - m * m)
    gain[i] = varied / (varied + 0.006)
    base[i] = m * (1 - gain[i])
  }
  const [a, b] = [blur(gain), blur(base)]
  return { ...src, data: src.data.map((v, i) => (mask.data[i] ? (a[i] * v + b[i]) / count[i] : 0)) }
}

/** Fills a ring that is `k` times as large, as a fan around its middle. */
function fan(ring: number[][], k: number, out: Plane): void {
  const middle = [0, 1].map((c) => ring.reduce((sum, p) => sum + p[c], 0) / ring.length)
  const points = [...ring.flatMap((p) => [0, 1].map((c) => middle[c] + (p[c] - middle[c]) * k)), ...middle]
  const triangles = ring.flatMap((_, i) => [ring.length, i, (i + 1) % ring.length])
  rasterTriangles(points, 2, triangles, out.width, out.height, (i) => (out.data[i] = 1))
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

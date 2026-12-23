/**
 * Skin of the person in the photo as texture maps. What the photo shows is taken from it, without its light.
 * The rest comes from a CC0 skin whose tone is bent, smoothly over the body, to match the seen parts.
 */
import type { SurfaceMaps } from '@/avatar/types'
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import type { RenderSurface } from '@/body/surface'
import { gaussianBlur, linearToSrgb, luminance, morph, plane, rgba, type Rgba } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { applyStencil, vertexNormals } from '@/core/mesh'
import { projectPoints, rasterTriangles } from '@/core/raster'
import { edgesOf } from '@/fit/edges'
import { spreadValues } from '@/fit/register'
import { OPENINGS } from '@/fit/skin'
import { aboveHairline, skullOf } from '@/hair/scalp'
import type { Vec3 } from '@/core/vec'
import type { Detail, FaceResult } from '@/photo/types'
import { shade } from './light'
import { HAIR, SKIN, type Shot } from './shot'
import { encodeNormal, uvGradients } from './tangent'

export interface SkinBake {
  model: BodyModel
  surface: RenderSurface
  /** Skin vertices in the space of the photo's camera. */
  points: Float32Array
  shot: Shot
  detail: Detail
  light: Float32Array
  face: FaceResult | null
  /** The person's skin colour without light, linear. */
  tone: Vec3
  /** The CC0 skin for everything the photo does not show, any size. */
  base: Rgba
  size: number
  /** Hair so short that it belongs to the texture. */
  shortHair: boolean
}

const EPS = 0.004
/** Skin may be this much lighter than its mean, in log units, before the rest counts as a highlight; and how much more is kept at most. */
const LIGHT = 0.15
const KEPT = 0.2
/** Over this distance the colours at the edge of what the photo shows fade into the rest of the skin. */
const FADE = 0.016
const linear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})
const toByte = (v: number) => Math.round(255 * linearToSrgb(Math.min(1, Math.max(0, v))))

/** 1 on the scalp, 0 on skin, per skin vertex. */
export function scalpShare(model: BodyModel): Float32Array {
  const rest = model.shape(averageShape())
  const skull = skullOf(rest)
  const out = new Float32Array(SKIN_VERTS)
  const low = skull.center[1] - skull.radii[1] * 1.05
  for (let v = 0; v < SKIN_VERTS; v++) {
    if (rest[v * 3 + 1] < low) continue
    const d = [0, 1, 2].map((c) => (rest[v * 3 + c] - skull.center[c]) / skull.radii[c])
    const l = Math.hypot(...d)
    // ears stand out from the skull and what lies deep inside is no scalp either
    if (l < 0.9 || l > 1.16) continue
    out[v] = smoothstep(-0.02, 0.05, aboveHairline(d[0] / l, d[1] / l, d[2] / l))
  }
  return out
}

/** Landmark ring around the whole face, a little inside its border. */
const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]

const FACE = 1
const OPENING = 2

/** Marks the pixels of the detail image inside the face, and those that show eyeballs or the inside of the mouth. */
function faceParts(face: FaceResult | null, detail: Detail): Uint8Array {
  const { image, x, y, scale } = detail
  const out = new Uint8Array(image.width * image.height)
  if (!face) return out
  const fill = (ring: number[], value: number) => {
    const points = ring.flatMap((id) => [(face.points[id * 3] - x) * scale, (face.points[id * 3 + 1] - y) * scale])
    // a fan around the middle: the rings are not convex
    const middle = [0, 1].map((c) => ring.reduce((s, _, i) => s + points[i * 2 + c], 0) / ring.length)
    const fan = ring.flatMap((_, i) => [ring.length, i, (i + 1) % ring.length])
    rasterTriangles([...points, ...middle], 2, fan, image.width, image.height, (i) => (out[i] = value))
  }
  fill(OVAL, FACE)
  for (const ring of OPENINGS) fill(ring, OPENING)
  return out
}

/** Colour of a texture at texel coordinates of another size, nearest pixel, as an offset into its data. */
const lookup = (image: Rgba, size: number) => {
  const k = image.width / size
  return (pixel: number) => (Math.min(image.height - 1, ((pixel / size) | 0) * k) | 0) * image.width * 4 + (Math.min(image.width - 1, (pixel % size) * k) | 0) * 4
}

/** What the CC0 skin shows in detail, as the log of its brightness against its surroundings of three sizes. */
const SIZES = [1.2, 2.6, 5.6]
function finesse(base: Rgba, size: number): (pixel: number, texels: number) => number {
  const from = lookup(base, size)
  const tone = plane(size, size)
  for (let i = 0; i < size * size; i++) {
    const q = from(i)
    tone.data[i] = Math.log(luminance(linear[base.data[q]], linear[base.data[q + 1]], linear[base.data[q + 2]]) + EPS)
  }
  const around = SIZES.map((s) => gaussianBlur(tone, (s * size) / 2048).data)
  return (pixel, texels) => {
    // half a pixel of the photo, and a little for its lens
    const sigma = (texels * 0.7 * 2048) / size
    if (sigma < SIZES[0] / 2) return 0
    const at = Math.min(SIZES.length - 1, Math.max(0, Math.log2(sigma / SIZES[0]) / Math.log2(SIZES[1] / SIZES[0])))
    const k = Math.min(SIZES.length - 2, at | 0)
    const usual = around[k][pixel] + (around[k + 1][pixel] - around[k][pixel]) * (at - k)
    // wrinkles are personal, so only what is faint enough to be pores gets through
    return 0.12 * Math.tanh((tone.data[pixel] - usual) / 0.12) * smoothstep(SIZES[0] / 2, SIZES[0], sigma)
  }
}

export function bakeSkin({ model, surface, points: base3, shot, detail, light, face, tone, base, size, shortHair }: SkinBake): SurfaceMaps {
  const points = surface.points(base3)
  const normals = vertexNormals(points, surface.pointTris)
  const { tris, pointTris, uvs } = surface
  const xy = new Float32Array(uvs.length)
  for (let i = 0; i < uvs.length; i += 2) {
    xy[i] = uvs[i] * size
    xy[i + 1] = (1 - uvs[i + 1]) * size
  }
  const gradients = uvGradients(points, pointTris, uvs, tris)
  const scalp = shortHair ? applyStencil(surface.stencil, scalpOf(model), 1) : null
  const parts = faceParts(face, detail)
  /** What else than skin the photo shows at a texel. */
  const doubt = plane(size, size)

  // colour without light, with the certainty of each texel in alpha
  const color = rgba(size, size)
  const relief = rgba(size, size)
  relief.data.fill(255)
  for (let i = 0; i < relief.data.length; i += 4) relief.data[i] = relief.data[i + 1] = 128
  const at = new Float64Array(3)
  const n = new Float64Array(3)
  const m = new Float64Array(3)
  const code = new Float64Array(3)
  const share = new Float32Array(4)
  const rgb = new Float32Array(3)
  const lit = new Float32Array(3)
  const step = new Float32Array(3)
  const ratio = new Float64Array(surface.pointCount * 3)
  const known = new Float64Array(surface.pointCount)
  const from = lookup(base, size)
  /** Brightness in the photo and of its light, and how certain it is that a highlight lies on skin. */
  const bright = new Float32Array(size * size)
  const lamp = new Float32Array(size * size)
  const sheen = plane(size, size)
  // texels to a pixel of the photo, per triangle
  const flat = projectPoints(shot.camera, points)
  const area = (p: ArrayLike<number>, stride: number, a: number, b: number, c: number) => Math.abs((p[b * stride] - p[a * stride]) * (p[c * stride + 1] - p[a * stride + 1]) - (p[c * stride] - p[a * stride]) * (p[b * stride + 1] - p[a * stride + 1]))
  const coarseness = Float32Array.from({ length: tris.length / 3 }, (_, t) => Math.sqrt(area(xy, 2, tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]) / Math.max(1e-6, area(flat, 3, pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2]))))
  const fine = finesse(base, size)
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    const [a, b, c] = [pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2]]
    const px = b0 * points[a * 3] + b1 * points[b * 3] + b2 * points[c * 3]
    const py = b0 * points[a * 3 + 1] + b1 * points[b * 3 + 1] + b2 * points[c * 3 + 1]
    const pz = b0 * points[a * 3 + 2] + b1 * points[b * 3 + 2] + b2 * points[c * 3 + 2]
    for (let k = 0; k < 3; k++) n[k] = b0 * normals[a * 3 + k] + b1 * normals[b * 3 + k] + b2 * normals[c * 3 + k]
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    for (let k = 0; k < 3; k++) n[k] /= l
    const facing = -(n[0] * px + n[1] * py + n[2] * pz) / Math.hypot(px, py, pz)
    if (facing < 0.1) return
    shot.place(px, py, pz, at)
    let w = smoothstep(0.12, 0.42, facing) * shot.visible(at[0], at[1], at[2], 0.004 + 0.004 * (1 - facing))
    if (w <= 0) return
    w *= shot.material(at[0], at[1], share)
    const onScalp = scalp ? b0 * scalp[a] + b1 * scalp[b] + b2 * scalp[c] : 0
    const pure = shot.pureSkin(at[0], at[1])
    const part = parts[(at[1] | 0) * detail.image.width + (at[0] | 0)]
    if (w <= 0.01 || part === OPENING) return
    // within the face only strands can lie over the skin, whatever else the networks see in a beard
    const strands = shot.hairAround(at[0], at[1])
    const own = Math.max(part === FACE ? 1 - smoothstep(0.05, 0.3, strands) : pure, onScalp * smoothstep(0.5, 0.85, share[SKIN] + share[HAIR]))
    // relief first, because the light is taken away with the normal that will be shown
    shot.normal(at[0], at[1], m)
    const turn = w * Math.min(1, 1.35 - Math.acos(Math.min(1, m[0] * n[0] + m[1] * n[1] + m[2] * n[2])))
    for (let k = 0; k < 3; k++) m[k] = n[k] + (m[k] - n[k]) * Math.max(0, turn)
    const ml = Math.hypot(m[0], m[1], m[2])
    for (let k = 0; k < 3; k++) m[k] /= ml
    encodeNormal(gradients, t * 6, n[0], n[1], n[2], m[0], m[1], m[2], code)
    const o = pixel * 4
    for (let k = 0; k < 3; k++) relief.data[o + k] = Math.round(127.5 * code[k] + 127.5)
    shot.color(at[0], at[1], rgb)
    shade(light, m[0], m[1], m[2], lit)
    bright[pixel] = luminance(rgb[0], rgb[1], rgb[2])
    lamp[pixel] = luminance(lit[0], lit[1], lit[2])
    sheen.data[pixel] = w * own
    const q = from(pixel)
    let off = 0
    for (let k = 0; k < 3; k++) {
      rgb[k] = Math.min(1, rgb[k] / Math.max(0.25, lit[k]))
      step[k] = Math.log((rgb[k] + EPS) / (tone[k] + EPS))
      off += step[k] / 3
    }
    // glare and coloured rim light hide the skin below them, and so do the dark gaps beside strands
    const blue = step[2] - step[0]
    const glare = Math.max(smoothstep(0.4, 0.75, off), smoothstep(0.3, 0.6, blue) * smoothstep(-0.35, 0, off))
    const gap = onScalp > 0.5 ? 0 : smoothstep(0.02, 0.12, strands) * smoothstep(-0.35, -0.8, off)
    doubt.data[pixel] = 1 - own * (1 - glare) * (1 - gap)
    if (off > LIGHT) dull(rgb, off)
    const pore = Math.exp(fine(pixel, coarseness[t]))
    for (let k = 0; k < 3; k++) color.data[o + k] = toByte(rgb[k] * pore)
    color.data[o + 3] = Math.round(w * 255)
    // beard, brows and deep shadow say nothing about the tone of the skin elsewhere
    const hue = Math.max(Math.abs(step[0] - off), Math.abs(step[2] - off))
    const plain = (w * pure * (1 - doubt.data[pixel])) / (1 + (off / 0.28) ** 4 + (hue / 0.16) ** 4)
    for (let k = 0; k < 3; k++) {
      const r = Math.log((rgb[k] + EPS) / (linear[base.data[q + k]] + EPS)) * plain
      ratio[a * 3 + k] += r * b0
      ratio[b * 3 + k] += r * b1
      ratio[c * 3 + k] += r * b2
    }
    known[a] += plain * b0
    known[b] += plain * b1
    known[c] += plain * b2
  })

  // how much lighter or darker than the CC0 skin this person is, everywhere on the body
  const net = edgesOf(surface.quads, points, surface.pointCount)
  const mean = [0, 0, 0]
  let total = 0
  for (let i = 0; i < surface.pointCount; i++) {
    total += known[i]
    for (let k = 0; k < 3; k++) mean[k] += ratio[i * 3 + k]
  }
  const texel = net.area.reduce((s, a) => s + a, 0) / (size * size * 0.7)
  const fields = [0, 1, 2].map((k) => {
    const middle = total ? mean[k] / total : 0
    const values = Float64Array.from(known, (w, i) => (w > 0 ? ratio[i * 3 + k] / w : middle))
    return spreadValues(net, values, known.map((w) => w * texel * 3), 0.012, middle, 0.01)
  })

  // keep away from strands, collars and highlights: their colour bleeds into the pixels beside them
  const margin = gaussianBlur(morph(doubt, size / 340), size / 700).data
  const extra = rgba(size, size)
  for (let i = 0; i < size * size; i++) {
    const o = i * 4
    color.data[o + 3] *= 1 - smoothstep(0.1, 0.7, margin[i])
    const q = from(i)
    if (!color.data[o + 3]) for (let k = 0; k < 3; k++) color.data[o + k] = base.data[q + k]
    extra.data[o + 1] = 118
    extra.data[o + 2] = 255
    extra.data[o + 3] = 255
  }

  const fill = new Float64Array(3)
  const filled = (q: number, a: number, b: number, c: number, b0: number, b1: number, b2: number, of: Float32Array[]) => {
    for (let k = 0; k < 3; k++) fill[k] = (linear[base.data[q + k]] + EPS) * Math.exp(b0 * of[k][a] + b1 * of[k][b] + b2 * of[k][c]) - EPS
  }
  // lips, beards, shaded folds: at the edge of the photo the fill starts with the colours that end there
  const step3 = new Float64Array(surface.pointCount * 3)
  const seen = new Float64Array(surface.pointCount)
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    const o = pixel * 4
    if (!color.data[o + 3]) return
    const [a, b, c] = [pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2]]
    filled(from(pixel), a, b, c, b0, b1, b2, fields)
    let off = 0
    for (let k = 0; k < 3; k++) {
      rgb[k] = linear[color.data[o + k]]
      off += Math.log((rgb[k] + EPS) / (tone[k] + EPS)) / 3
    }
    // a highlight that ends here must not run on
    const w = (color.data[o + 3] / 255) * (1 - smoothstep(0.08, 0.35, off))
    for (const [v, share] of [[a, b0 * w], [b, b1 * w], [c, b2 * w]]) {
      for (let k = 0; k < 3; k++) step3[v * 3 + k] += share * Math.log((rgb[k] + EPS) / (fill[k] + EPS))
      seen[v] += share
    }
  })
  const edge = [0, 1, 2].map((k) => {
    const values = Float64Array.from(seen, (w, i) => (w > 0 ? step3[i * 3 + k] / w : 0))
    return spreadValues(net, values, seen.map((w) => w * texel * 25), FADE, 0, 1)
  })
  const whole = fields.map((field, k) => field.map((v, i) => v + edge[k][i]))

  const covered = new Uint8Array(size * size)
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    const o = pixel * 4
    covered[pixel] = 1
    const w = color.data[o + 3] / 255
    if (w < 1) {
      filled(from(pixel), pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2], b0, b1, b2, whole)
      for (let k = 0; k < 3; k++) color.data[o + k] = toByte(w > 0 ? linear[color.data[o + k]] * w + fill[k] * (1 - w) : fill[k])
    }
    // what the light of the photo does not explain
    if (sheen.data[pixel]) sheen.data[pixel] *= Math.max(0, bright[pixel] - lamp[pixel] * luminance(linear[color.data[o]], linear[color.data[o + 1]], linear[color.data[o + 2]]) - 0.004)
  })
  const { data: gloss } = gaussianBlur(sheen, size / 2048)
  for (let i = 0; i < size * size; i++) extra.data[i * 4] = Math.round(255 * Math.sqrt(Math.min(1, gloss[i])))
  for (let i = 3; i < color.data.length; i += 4) color.data[i] = 255
  for (const map of [color, relief]) grow(map, covered, Math.round(size / 256))
  return { color, normal: relief, extra }
}

/** Takes the white of a highlight out of a colour that is `off` lighter than usual. */
function dull(rgb: Float32Array, off: number): void {
  const before = luminance(rgb[0], rgb[1], rgb[2])
  const after = before * Math.exp(LIGHT + KEPT * (1 - Math.exp((LIGHT - off) / KEPT)) - off)
  const white = Math.min(before - after, 0.8 * Math.min(rgb[0], rgb[1], rgb[2]))
  const k = after / (before - white)
  for (let c = 0; c < 3; c++) rgb[c] = (rgb[c] - white) * k
}

let scalpCache: { model: BodyModel; share: Float32Array } | null = null
const scalpOf = (model: BodyModel) => {
  if (scalpCache?.model !== model) scalpCache = { model, share: scalpShare(model) }
  return scalpCache.share
}

/** Extends texture pieces over their borders, so that no background shows at the seams. */
export function grow(image: Rgba, covered: Uint8Array, steps: number): void {
  const { width: w, height: h, data } = image
  let front: number[] = []
  const state = covered.slice()
  for (let i = 0; i < state.length; i++) {
    if (state[i]) continue
    const x = i % w
    if ((x > 0 && state[i - 1] === 1) || (x < w - 1 && state[i + 1] === 1) || (i >= w && state[i - w] === 1) || (i < w * (h - 1) && state[i + w] === 1)) front.push(i)
  }
  for (let step = 0; step < steps && front.length; step++) {
    const next: number[] = []
    for (const i of front) {
      const x = i % w
      let count = 0
      const sum = [0, 0, 0, 0]
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= state.length || state[j] !== 1) continue
        count++
        for (let k = 0; k < 4; k++) sum[k] += data[j * 4 + k]
      }
      if (count) for (let k = 0; k < 4; k++) data[i * 4 + k] = sum[k] / count
    }
    for (const i of front) state[i] = 1
    for (const i of front) {
      const x = i % w
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (j >= 0 && j < state.length && !state[j]) {
          state[j] = 2
          next.push(j)
        }
    }
    for (const j of next) state[j] = 0
    front = [...new Set(next)]
  }
}

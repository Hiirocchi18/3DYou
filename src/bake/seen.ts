/** What one photo shows of the skin: on the texels of the skin map, without the light of the photo. */
import type { RenderSurface } from '@/body/surface'
import { gaussianBlur, luminance, morph, plane, rgba, type Plane, type Rgba } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { vertexNormals } from '@/core/mesh'
import { projectPoints, rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import { OPENINGS } from '@/fit/skin'
import type { Detail, FaceResult } from '@/photo/types'
import { shade } from './light'
import { pores } from './pores'
import { channelsOf, NO_TINT, ofBytes, shareByte, tintByte, type CastShadows } from './shadows'
import { HAIR, SKIN, type Shot } from './shot'
import { encodeNormal, uvGradients } from './tangent'
import { EPS, linear, lookup, toByte } from './texels'

export interface SkinPhoto {
  /** Skin vertices in the space of the photo's camera. */
  points: Float32Array
  shot: Shot
  detail: Detail
  light: Float32Array
  face: FaceResult | null
  /** The person's skin colour without light, linear. */
  tone: Vec3
  /** Shadows that something throws on the skin. */
  cast: CastShadows
}

export interface SeenSkin {
  /** Own colour, with the certainty of each texel in alpha. */
  color: Rgba
  /** Directions of the surface against the mesh. */
  relief: Rgba
  /** Shadows on each texel: share of the light and tint, as bytes. */
  shadow: Uint8Array
  /** Brightness in the photo, of its light, and of the own colour; and how certain it is that a highlight lies on skin. */
  bright: Float32Array
  lamp: Float32Array
  matte: Float32Array
  sheen: Plane
  /** Per point of the surface: sum of the logs of own colour over base skin, and the weight in it. */
  ratio: Float64Array
  known: Float64Array
  /** Texels to a pixel of the photo, per triangle. */
  coarseness: Float32Array
}

export interface SkinMap {
  surface: RenderSurface
  /** Places of the texture corners in texels. */
  xy: Float32Array
  size: number
  /** The CC0 skin for everything the photo does not show, any size. */
  base: Rgba
}

/** Skin may be this much lighter than its mean, in log units, before the rest counts as a highlight; and how much more is kept at most. */
const LIGHT = 0.15
const KEPT = 0.2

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

/** `scalp` is 1 where hair is so short that it belongs to the texture, per point of the surface. */
export function seeSkin({ surface, xy, size, base }: SkinMap, { points: base3, shot, detail, light, face, tone, cast }: SkinPhoto, scalp: Float32Array | null): SeenSkin {
  const points = surface.points(base3)
  const normals = vertexNormals(points, surface.pointTris)
  const { tris, pointTris, uvs } = surface
  const gradients = uvGradients(points, pointTris, uvs, tris)
  const parts = faceParts(face, detail)
  /** What else than skin the photo shows at a texel. */
  const doubt = plane(size, size)

  // colour without light, with the certainty of each texel in alpha
  const color = rgba(size, size)
  const relief = rgba(size, size)
  relief.data.fill(255)
  for (let i = 0; i < relief.data.length; i += 4) relief.data[i] = relief.data[i + 1] = 128
  const shadow = new Uint8Array(size * size * 2).fill(255)
  for (let i = 1; i < shadow.length; i += 2) shadow[i] = NO_TINT
  const dark = { share: 1, tint: 0 }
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
  const bright = new Float32Array(size * size)
  const lamp = new Float32Array(size * size)
  const matte = new Float32Array(size * size)
  const sheen = plane(size, size)
  // texels to a pixel of the photo, per triangle
  const flat = projectPoints(shot.camera, points)
  const area = (p: ArrayLike<number>, stride: number, a: number, b: number, c: number) => Math.abs((p[b * stride] - p[a * stride]) * (p[c * stride + 1] - p[a * stride + 1]) - (p[c * stride] - p[a * stride]) * (p[b * stride + 1] - p[a * stride + 1]))
  const coarseness = Float32Array.from({ length: tris.length / 3 }, (_, t) => Math.sqrt(area(xy, 2, tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]) / Math.max(1e-6, area(flat, 3, pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2]))))
  const fine = pores(base, size)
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
    const full = Math.max(rgb[0], rgb[1], rgb[2])
    bright[pixel] = luminance(rgb[0], rgb[1], rgb[2])
    sheen.data[pixel] = w * own
    const q = from(pixel)
    let before = 0
    for (let k = 0; k < 3; k++) {
      rgb[k] = Math.min(1, rgb[k] / Math.max(0.25, lit[k]))
      before += Math.log((rgb[k] + EPS) / (tone[k] + EPS)) / 3
    }
    cast.at(at[0], at[1], luminance(rgb[0], rgb[1], rgb[2]), dark)
    // the rounded shadow is taken away, so that colour times shadow gives the photo again
    const kept = ofBytes((shadow[pixel * 2] = shareByte(dark.share)), (shadow[pixel * 2 + 1] = tintByte(dark.tint)))
    lamp[pixel] = luminance(lit[0], lit[1], lit[2]) * kept.share
    const left = channelsOf(kept)
    let off = 0
    for (let k = 0; k < 3; k++) {
      rgb[k] = Math.min(1, rgb[k] / left[k])
      step[k] = Math.log((rgb[k] + EPS) / (tone[k] + EPS))
      off += step[k] / 3
    }
    if (off > LIGHT) dull(rgb, off)
    // burnt out highlights and coloured rim light hide the skin below them, and so do the dark gaps beside strands
    const blue = Math.log(((rgb[2] + EPS) * (tone[0] + EPS)) / ((tone[2] + EPS) * (rgb[0] + EPS)))
    const glare = Math.max(smoothstep(0.86, 0.97, full) * smoothstep(0.15, 0.45, off), smoothstep(0.9, 1.3, off), smoothstep(0.3, 0.6, blue) * smoothstep(-0.35, 0, off))
    const gap = onScalp > 0.5 ? 0 : smoothstep(0.02, 0.12, strands) * smoothstep(-0.35, -0.8, before)
    doubt.data[pixel] = 1 - own * (1 - glare) * (1 - gap)
    const pore = Math.exp(fine(pixel, coarseness[t]))
    for (let k = 0; k < 3; k++) color.data[o + k] = toByte(rgb[k] * pore)
    color.data[o + 3] = Math.round(w * 255)
    matte[pixel] = luminance(linear[color.data[o]], linear[color.data[o + 1]], linear[color.data[o + 2]])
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

  // keep away from strands, collars and highlights: their colour bleeds into the pixels beside them
  const margin = gaussianBlur(morph(doubt, size / 340), size / 700).data
  for (let i = 0; i < size * size; i++) color.data[i * 4 + 3] *= 1 - smoothstep(0.1, 0.7, margin[i])
  return { color, relief, shadow, bright, lamp, matte, sheen, ratio, known, coarseness }
}

/** Takes the white of a highlight out of a colour that is `off` lighter than usual. */
function dull(rgb: Float32Array, off: number): void {
  const before = luminance(rgb[0], rgb[1], rgb[2])
  const after = before * Math.exp(LIGHT + KEPT * (1 - Math.exp((LIGHT - off) / KEPT)) - off)
  const white = Math.min(before - after, 0.8 * Math.min(rgb[0], rgb[1], rgb[2]))
  const k = after / (before - white)
  for (let c = 0; c < 3; c++) rgb[c] = (rgb[c] - white) * k
}

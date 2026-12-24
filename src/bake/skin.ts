/**
 * Skin of the person in the photo as texture maps. What the photo shows is taken from it, without its light.
 * The rest comes from a CC0 skin whose tone is bent, smoothly over the body, to match the seen parts. The extra map
 * holds what belongs to the photo's own light: highlights (red, as a square root), how far the light on each place is
 * known (green), and this light against the smooth one, see shadows.ts: its share (blue), how warm it is (alpha), and
 * how rosy (alpha of the normal map). The alpha of the colour map tells where hair grows, see roots.ts.
 */
import type { SurfaceMaps } from '@/avatar/types'
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { eyeOf, SIDES } from '@/body/eyes'
import { BONE } from '@/body/skeleton'
import type { RenderSurface } from '@/body/surface'
import { gaussianBlur, luminance, rgba, type Rgba } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import { applyStencil } from '@/core/mesh'
import { rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import { edgesOf } from '@/fit/edges'
import { spreadValues } from '@/fit/register'
import { Face } from '@/hair/face'
import { aboveHairline, Scalp, skullOf } from '@/hair/scalp'
import { reachOfLight } from '@/render/reach'
import { lightBeyond } from './beyond'
import { evenOut, headShare } from './even'
import { layOver } from './layers'
import { neutralFace } from './neutral'
import { coverOf, covers, grows } from './roots'
import { seeSkin, type SeenSkin, type SkinMap, type SkinPhoto } from './seen'
import { settleLight } from './settle'
import { EPS, linear, lookup, toByte } from './texels'
import { alikeHalves, browTone, TONES, twinTexels, usualBrows } from './twins'

export interface SkinBake {
  model: BodyModel
  surface: RenderSurface
  photo: SkinPhoto
  /** A closer photo of the head, and how much each skin vertex takes from it. */
  closeUp?: (SkinPhoto & { share: Float32Array }) | null
  /** The CC0 skin for everything the photo does not show, any size. */
  base: Rgba
  size: number
  /** Hair so short that it belongs to the texture. */
  shortHair: boolean
  /** Metres behind the hairline of longer hair per skin vertex, see roots.ts. */
  behind: Float32Array | null
  /** Colour of the hair, for brows that glasses or a fringe hide. */
  hair?: Vec3 | null
}

/** Over this distance the colours at the edge of what the photo shows fade into the rest of the skin. */
const FADE = 0.016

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

/** Where a beard can grow, 0 to 1 per skin vertex. */
export function beardShare(model: BodyModel): Float32Array {
  const scalp = new Scalp(model)
  const face = new Face(scalp)
  return Float32Array.from({ length: SKIN_VERTS }, (_, v) => {
    const { moustache, chin, cheeks, neck } = face.beard([scalp.average[v * 3], scalp.average[v * 3 + 1], scalp.average[v * 3 + 2]])
    return Math.min(1, moustache + chin + cheeks + neck)
  })
}

/**
 * Millimetres from the middle of an eyeball between which make-up fades out: beside the eye, above it and below it. Below, the
 * upper lashes hang over the skin more often than it is painted, so only `BELOW` of it counts at the edge of that lid.
 */
const ASIDE = [18, 13]
const ABOVE = [19, 12]
const UNDER = [10.5, 4.5]
const BELOW = 0.65

/** How much each skin vertex can be painted together with an eye, 0 to 1. */
function aroundEyes(model: BodyModel): Float32Array {
  const plain = model.shape(averageShape())
  const eyes = SIDES.map((side) => eyeOf(model, plain, side))
  return Float32Array.from({ length: SKIN_VERTS }, (_, v) =>
    Math.max(...eyes.map(({ centre }) => {
      const [x, y, z] = [0, 1, 2].map((c) => 1000 * (plain[v * 3 + c] - centre[c]))
      if (z < 0) return 0
      const height = y > 0 ? smoothstep(ABOVE[0], ABOVE[1], y) : smoothstep(UNDER[0], UNDER[1], -y) * (1 - (1 - BELOW) * smoothstep(0, 4, -y))
      return height * smoothstep(ASIDE[0], ASIDE[1], Math.abs(x))
    })))
}

/** Share of the photo's light that the face itself lets through to each point of the head, against the usual place on it. */
function openTo(light: Float32Array, { pointTris }: RenderSurface, points: Float32Array, head: Float32Array): Float32Array {
  const triangles: number[] = []
  for (let t = 0; t < pointTris.length; t += 3) if (head[pointTris[t]] > 0.5) triangles.push(pointTris[t], pointTris[t + 1], pointTris[t + 2])
  // everything else would only make the pictures of the head coarser
  const place = new Int32Array(head.length).fill(-1)
  const own = Uint32Array.from(new Set(triangles))
  own.forEach((p, i) => (place[p] = i))
  const reach = reachOfLight({ points: Float32Array.from({ length: own.length * 3 }, (_, i) => points[own[(i / 3) | 0] * 3 + (i % 3)]), triangles: triangles.map((p) => place[p]), hair: null, light })
  const usual = Math.max(0.05, reach.slice().sort()[Math.floor(reach.length * 0.7)])
  return Float32Array.from(place, (i) => (i < 0 ? 1 : Math.min(1, reach[i] / usual)))
}

export function bakeSkin({ model, surface, photo, closeUp, base: painted, size, shortHair, behind, hair }: SkinBake): SurfaceMaps {
  const { tris, pointTris, uvs } = surface
  const { bones, weights } = surface.skin
  const [headBone, neckBone] = [BONE.head, BONE.neck_01]
  const head = Float32Array.from({ length: surface.pointCount }, (_, i) => {
    let sum = 0
    for (let k = i * 4; k < i * 4 + 4; k++) if (bones[k] === headBone || bones[k] === neckBone) sum += weights[k]
    return headShare(sum)
  })
  const { map: base, lips: onLips, lipTone } = neutralFace(painted, model, surface, head)
  const xy = Float32Array.from(uvs, (v, i) => (i % 2 ? 1 - v : v) * size)
  const map: SkinMap = { surface, xy, size, base }
  const growth = { scalp: shortHair ? applyStencil(surface.stencil, scalpOf(model), 1) : null, behind: behind && !shortHair ? applyStencil(surface.stencil, behind, 1) : null }
  const seenSkin = seeSkin(map, photo, growth)
  const { color, relief, shadow, shown, lamp, matte, sheen, plain, brows, drawn, cover } = seenSkin
  /** How much of each texel the photo itself has coloured. */
  const sure = Float32Array.from({ length: size * size }, (_, i) => color.data[i * 4 + 3] / 255)
  const points = surface.points(photo.points)
  const net = edgesOf(surface.quads, points, surface.pointCount)
  const from = lookup(base, size)
  const rgb = new Float32Array(3)
  const { tone } = photo
  // beside the dark between the lips the own colour of the lips goes on
  const without = ({ color: { data }, mixed }: SeenSkin) => mixed.forEach((v, i) => (data[i * 4 + 3] *= 1 - v / 255))
  without(seenSkin)
  let lips = seenSkin.lips
  if (closeUp) {
    const near = seeSkin(map, closeUp, growth)
    without(near)
    lips ??= near.lips
    layOver(map, seenSkin, near, { net, share: applyStencil(surface.stencil, closeUp.share.subarray(0, SKIN_VERTS), 1), usual: tone.map((v, k) => Math.log((v + EPS) / (closeUp.tone[k] + EPS))) })
  }

  const bearded = applyStencil(surface.stencil, beardShare(model), 1)
  const twin = twinTexels(map, model, head)
  const makeUp = evenOut(map, seenSkin, { points, head, beard: bearded, lids: { near: applyStencil(surface.stencil, aroundEyes(model), 1), open: openTo(photo.light, surface, points, head), twin } })
  alikeHalves(map, seenSkin, twin)

  // how much lighter or darker than the CC0 skin this person is, everywhere on the body
  const ratio = new Float64Array(surface.pointCount * 3)
  const known = new Float64Array(surface.pointCount)
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    const w = plain[pixel] / 255
    if (!w) return
    const q = from(pixel)
    for (const [v, part] of [[pointTris[t * 3], b0 * w], [pointTris[t * 3 + 1], b1 * w], [pointTris[t * 3 + 2], b2 * w]]) {
      known[v] += part
      for (let k = 0; k < 3; k++) ratio[v * 3 + k] += part * Math.log((linear[color.data[pixel * 4 + k]] + EPS) / (linear[base.data[q + k]] + EPS))
    }
  })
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

  const extra = rgba(size, size)
  for (let i = 0; i < size * size; i++) {
    const o = i * 4
    const q = from(i)
    if (!color.data[o + 3]) for (let k = 0; k < 3; k++) color.data[o + k] = base.data[q + k]
    extra.data[o + 2] = shadow[i * 3]
    extra.data[o + 3] = shadow[i * 3 + 1]
    relief.data[o + 3] = shadow[i * 3 + 2]
  }

  const fill = new Float64Array(3)
  const redder = lips && lips.map((v, k) => Math.log(v + EPS) - lipTone[k])
  /** The colour that is to be expected at a texel of the map, and how far the photo beside it goes beyond that. */
  const filled = (q: number, a: number, b: number, c: number, b0: number, b1: number, b2: number, beyond: Float32Array[] | null) => {
    const lip = redder ? onLips[q >> 2] / 255 : 0
    for (let k = 0; k < 3; k++) {
      const at = (of: Float32Array) => b0 * of[a] + b1 * of[b] + b2 * of[c]
      const usual = at(fields[k])
      fill[k] = (linear[base.data[q + k]] + EPS) * Math.exp(usual + (lip && (redder![k] - usual) * lip) + (beyond ? at(beyond[k]) : 0)) - EPS
    }
  }
  // lips, beards, shaded folds: at the edge of the photo the fill starts with the colours that end there
  const step3 = new Float64Array(surface.pointCount * 3)
  const seen = new Float64Array(surface.pointCount)
  // hair and make-up on the skin as the photo shows them, against the colour of the skin below, for the other half of the face
  const hairs = { share: new Uint8Array(size * size), tone: new Int8Array(size * size * 3) }
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    const o = pixel * 4
    if (!color.data[o + 3]) return
    const [a, b, c] = [pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2]]
    filled(from(pixel), a, b, c, b0, b1, b2, null)
    let off = 0
    for (let k = 0; k < 3; k++) {
      rgb[k] = linear[color.data[o + k]]
      off += Math.log((rgb[k] + EPS) / (tone[k] + EPS)) / 3
    }
    // a beard is darker than the skin, and not a part of the hairline, whose strands can hang over the cheek
    const beards = Math.min(1, b0 * bearded[a] + b1 * bearded[b] + b2 * bearded[c]) * smoothstep(0.02, 0.15, Math.log((fill[1] + EPS) / (rgb[1] + EPS))) * smoothstep(0.85, 0.98, cover[pixel] / 255)
    const hairy = Math.max(brows[pixel], makeUp[pixel], drawn[pixel] * beards) * (color.data[o + 3] / 255)
    if (hairy) {
      hairs.share[pixel] = hairy
      for (let k = 0; k < 3; k++) hairs.tone[pixel * 3 + k] = clamp(Math.round(TONES * Math.log((rgb[k] + EPS) / (fill[k] + EPS))), -127, 127)
    }
    // a highlight that ends here must not run on, and neither must a brow
    const w = (color.data[o + 3] / 255) * (1 - smoothstep(0.08, 0.35, off)) * (1 - Math.max(brows[pixel], makeUp[pixel]) / 255)
    for (const [v, part] of [[a, b0], [b, b1], [c, b2]]) {
      for (let k = 0; k < 3; k++) step3[v * 3 + k] += part * w * Math.log((rgb[k] + EPS) / (fill[k] + EPS))
      seen[v] += part * w
    }
  })
  /** Values where a photo ends, fading out over the skin behind that edge. */
  const fading = (weight: Float64Array, sum: (v: number) => number) => spreadValues(net, Float64Array.from(weight, (w, v) => (w > 0 ? sum(v) / w : 0)), weight.map((w) => w * texel * 25), FADE, 0, 1)
  const edge = [0, 1, 2].map((k) => fading(seen, (v) => step3[v * 3 + k]))

  const dark = (pixel: number) => (brows[pixel] * hairs.share[pixel] * smoothstep(0.1, 0.35, -hairs.tone[pixel * 3 + 1] / TONES)) / 65025
  const usual = usualBrows(map, model, (pixel) => color.data[pixel * 4 + 3] / 255, dark)
  const ofBrows = browTone(hair ?? [0.05, 0.03, 0.02])
  const covered = new Uint8Array(size * size)
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    // a texel on the edge between two triangles is drawn by both
    if (covered[pixel]) return
    covered[pixel] = 1
    const o = pixel * 4
    const w = color.data[o + 3] / 255
    const own = sure[pixel]
    if (w < 1) {
      const other = twin[pixel]
      const share = other < 0 ? 0 : hairs.share[other] / 255
      filled(from(pixel), pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2], b0, b1, b2, share > 0.9 ? null : edge)
      if (share) for (let k = 0; k < 3; k++) fill[k] = (fill[k] + EPS) * Math.exp((share * hairs.tone[other * 3 + k]) / TONES) - EPS
      if (usual?.[pixel]) for (let k = 0; k < 3; k++) fill[k] += (ofBrows[k] - fill[k]) * (usual[pixel] / 255)
      for (let k = 0; k < 3; k++) color.data[o + k] = toByte(w > 0 ? linear[color.data[o + k]] * w + fill[k] * (1 - w) : fill[k])
    }
    // what the light of the photo does not explain
    if (!sheen.data[pixel]) return
    const skin = matte[pixel] * own + luminance(linear[color.data[o]], linear[color.data[o + 1]], linear[color.data[o + 2]]) * (1 - own)
    const there = luminance(linear[shown.color[pixel * 3]], linear[shown.color[pixel * 3 + 1]], linear[shown.color[pixel * 3 + 2]])
    sheen.data[pixel] *= Math.max(0, there - lamp[pixel] * skin - 0.004)
  })
  const { data: gloss } = gaussianBlur(sheen, size / 2048)
  for (let i = 0; i < size * size; i++) extra.data[i * 4] = Math.round(255 * Math.sqrt(Math.min(1, gloss[i])))
  settleLight(color, extra, relief, shown, photo.light)
  lightBeyond({ xy, tris, corners: pointTris, net, size, texel }, { extra, relief, before: shadow, trust: shown.trust })
  // under the hair, and where no photo shows how it begins, the roots tell where the scalp is
  const { behind: at } = growth
  if (at)
    rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
      const far = b0 * at[pointTris[t * 3]] + b1 * at[pointTris[t * 3 + 1]] + b2 * at[pointTris[t * 3 + 2]]
      const known = color.data[pixel * 4 + 3] / 255
      cover[pixel] = Math.round(cover[pixel] * known + 255 * coverOf(grows(far), covers(far)) * (1 - known))
    })
  for (let i = 0; i < cover.length; i++) color.data[i * 4 + 3] = at ? cover[i] : 255
  for (const map of [color, relief, extra]) grow(map, covered, Math.round(size / 256))
  return { color, normal: relief, extra }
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

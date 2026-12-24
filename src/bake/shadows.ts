/**
 * Shadows which other things throw on the skin: the chin on the neck, strands on a cheek, a strap on the shoulder. The
 * smooth light that was measured in the photo cannot explain them, so they would stick to the skin like dirt as soon as
 * the light changes. Here they are told apart from the colour of the skin, on a coarse grid over the photo: skin
 * changes its tone slowly from place to place, and everything finer than a finger is a mark on it. What lies between
 * is a shadow.
 */
import { gaussianBlur, luminance, morph, plane, pullPush, type Plane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import { projectPoints, rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import { OPENINGS } from '@/fit/skin'
import type { Detail, FaceResult } from '@/photo/types'
import { least, shade } from './light'
import { CLOTH, HAIR, OTHER, SKIN, type Shot } from './shot'
import { EPS } from './texels'

/** Width of a cell of the grid in metres, and the most cells on a side. */
const CELL = 0.0014
const MOST = 1100
/** Metres: over this distance the skin of one person keeps its tone, and marks narrower than this are no shadows. */
const TONE = 0.05
const MARK = 0.009
/** The same where the darkness is no pigment, and how far that may be from a larger shadow. */
const LINE = 0.003
const NEAR = 0.02
/** Metres around a beard in which single hairs still grow, and how much they darken the skin at least. */
const STUBBLE = 0.014
const HAIRY = 0.08
/** Pigment darkens skin by this much for a step of `warm`, and this much needs no reason. */
const PIGMENT = 2.1
const FREE = 0.1
/** Differences in lightness, in log units, that are nothing but skin, and the darkest and the lightest place. */
const PLAIN = 0.07
const DARKEST = 3.2
const LIGHTEST = 1.2
/** Pull of all skin towards the person's mean tone, against the evidence around a place. */
const SAME = 0.15
/**
 * How far the skin of one person varies, as logs: from one part of the body to another in lightness, and in `warm` and
 * `rosy` (see `Shadow`). Measured on skin that was photographed in even light. More than this is the colour of the light.
 */
const TONES = 0.4
const WARM = 0.1
const ROSY = 0.05
/** Added to colours before their hue is told, against the noise of black. */
export const FAINT = 0.0006
/** The byte for the usual light. Lighter bytes are for spots of sun that the smooth light does not know, up to four times as bright. */
export const USUAL = 128
/** The byte for light that has the usual colour, and the steps for a difference of one. */
export const WHITE = 191
export const HUES = 100

/** Landmark ring around the lips. */
export const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
const NOSTRILS = [
  [166, 79, 239, 238, 20, 99, 75, 59],
  [392, 309, 459, 458, 250, 328, 305, 289],
]
/** Landmark rings around the brows. */
export const BROWS = [
  [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
]

export interface CastShadows {
  /** Light at a pixel of the detail image, for skin whose colour without the smooth light is `rgb` there. */
  at(x: number, y: number, rgb: ArrayLike<number>, out: Shadow): void
}

/** The light that gets to a place, against the smooth light. */
export interface Shadow {
  /** Less than 1 in shadows, more in spots of sun. */
  share: number
  /** Half the log of how much more red than blue there is, and half the log of how much more of these two than green. */
  warm: number
  rosy: number
}

export const usualLight = (): Shadow => ({ share: 1, warm: 0, rosy: 0 })

/** What is left of each channel of the smooth light. The skin material does the same with the bytes of the maps. */
export const channelsOf = ({ share, warm, rosy }: Shadow): Vec3 => [share * Math.exp(rosy + warm), share * Math.exp(-rosy), share * Math.exp(rosy - warm)]

/** A shadow as three bytes of a texture, and back. */
export const shareByte = (share: number) => Math.min(255, Math.round(USUAL * Math.sqrt(Math.max(0, share))))
export const hueByte = (hue: number) => clamp(Math.round(WHITE + hue * HUES), 2 * WHITE - 255, 255)
export const ofBytes = (share: number, warm: number, rosy: number): Shadow => ({ share: (share / USUAL) ** 2, warm: (warm - WHITE) / HUES, rosy: (rosy - WHITE) / HUES })

/** `warm` and `rosy` of a colour. */
export function hueOf(rgb: ArrayLike<number>): [warm: number, rosy: number] {
  const [r, g, b] = [Math.log(Math.max(0, rgb[0]) + FAINT), Math.log(Math.max(0, rgb[1]) + FAINT), Math.log(Math.max(0, rgb[2]) + FAINT)]
  return [(r - b) / 2, (r + b) / 4 - g / 2]
}

/** Small values stay as they are, large ones end at the limit. */
const bend = (v: number, limit: number) => limit * Math.tanh(v / limit)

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

  // lightness and hue of the skin under the smooth light, as logs against the person's tone
  const level = plane(w, h)
  const hues = [plane(w, h), plane(w, h)]
  const skin = plane(w, h)
  const hair = plane(w, h)
  const share = new Float32Array(4)
  const normal = new Float64Array(3)
  const rgb = new Float32Array(3)
  const lit = new Float32Array(3)
  const usual = Math.log(luminance(...tone) + EPS)
  const own = hueOf(tone)
  const weakest = least(light)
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
      for (let c = 0; c < 3; c++) rgb[c] /= Math.max(weakest, lit[c])
      level.data[i] = Math.log(luminance(rgb[0], rgb[1], rgb[2]) + EPS) - usual
      hueOf(rgb).forEach((v, c) => (hues[c].data[i] = v - own[c]))
      skin.data[i] = 1
    }

  // brows, lids and beards are dark by themselves, and so are lips, but these are large enough to be compared with the skin
  const drawn = plane(w, h)
  const lips = plane(w, h)
  let step3: Step = [0, 0, 0]
  if (face) {
    const at = (id: number) => [((face.points[id * 3] - detail.x) * detail.scale) / step, ((face.points[id * 3 + 1] - detail.y) * detail.scale) / step]
    for (const [ring, k] of [[BROWS[0], 1.25], [BROWS[1], 1.25], [OPENINGS[0], 1.55], [OPENINGS[1], 1.55], [OPENINGS[2], 1.1], [NOSTRILS[0], 1.25], [NOSTRILS[1], 1.25]] as const) fan(ring.map(at), k, drawn)
    const ring = LIPS.map(at)
    fan(ring, 1, lips)
    const found = lipStep([level, ...hues], lips, { ...skin, data: skin.data.map((v, i) => v * (1 - drawn.data[i])) }, cells(0.0015))
    if (found) {
      step3 = found
      const soft = gaussianBlur(lips, 0.7).data
      lips.data.set(soft)
      for (let i = 0; i < soft.length; i++) [level, ...hues].forEach((of, c) => skin.data[i] && (of.data[i] -= soft[i] * step3[c]))
    } else {
      fan(ring, 1.12, drawn)
      lips.data.fill(0)
    }
  }
  const bearded = plane(w, h)
  if (beard) {
    const flat = projectPoints({ width: w, height: h, focal: camera.focal / step, cx: camera.cx / step, cy: camera.cy / step }, points)
    rasterTriangles(flat, 3, triangles, w, h, (i, t, b0, b1, b2) => {
      bearded.data[i] = Math.max(bearded.data[i], b0 * beard[triangles[t * 3]] + b1 * beard[triangles[t * 3 + 1]] + b2 * beard[triangles[t * 3 + 2]])
      drawn.data[i] = Math.max(drawn.data[i], bearded.data[i])
    })
  }
  const bare = { ...skin, data: skin.data.map((v, i) => v * (1 - smoothstep(0.1, 0.4, drawn.data[i]))) }

  // the tone which the lit skin has around a place
  const wide = cells(TONE)
  let expected = plane(w, h)
  let plain = hues
  for (let round = 0; round < 5; round++) {
    const trust = { ...bare, data: bare.data.map((v, i) => { const off = level.data[i] - expected.data[i]; return v / (1 + (off / (off < 0 ? 0.16 : 0.3)) ** 4) }) }
    const weight = gaussianBlur(trust, wide).data
    const around = (of: Plane) => { const sum = gaussianBlur({ ...of, data: of.data.map((v, i) => v * trust.data[i]) }, wide); return { ...sum, data: sum.data.map((v, i) => v / (weight[i] + SAME)) } }
    expected = around(level)
    if (round === 4) plain = hues.map((hue, c) => { const { data } = around(hue); return { ...hue, data: data.map((v) => bend(v, [WARM, ROSY][c])) } })
  }

  // Around a beard single hairs darken the skin. Taken for a shadow, they would put the beard into it as well, and its red into the light.
  if (beard) {
    let front: Plane = { ...bearded, data: bearded.data.map((v) => (v > 0.1 ? 1 : 0)) }
    for (let k = Math.ceil(cells(STUBBLE) / 2); k > 0; k--) {
      const next = morph(front, 2)
      for (let i = 0; i < next.data.length; i++) if (!front.data[i] && !(skin.data[i] && level.data[i] - expected.data[i] < -HAIRY)) next.data[i] = 0
      front = next
    }
    for (let i = 0; i < front.data.length; i++) if (front.data[i]) bare.data[i] = 0
  }

  /**
   * Pigment that darkens skin makes it warmer, and shadows in daylight make it bluer. So a dark place without that warmth is a
   * shadow however narrow it is, as long as it hangs together with a large one or with hair: tattoos do not.
   */
  const narrow = (): Float32Array => {
    const soft = cells(0.0025)
    const count = gaussianBlur(bare, soft).data
    const warmth = gaussianBlur({ ...bare, data: bare.data.map((v, i) => v * hues[0].data[i]) }, soft).data
    const grey = plane(w, h)
    for (let i = 0; i < grey.data.length; i++) {
      if (!skin.data[i]) grey.data[i] = -DARKEST
      else if (count[i] > 0.05) grey.data[i] = clamp(smooth.data[i] - expected.data[i] + FREE + PIGMENT * Math.max(0, warmth[i] / count[i] - plain[0].data[i]), -DARKEST, 0)
    }
    const size = cells(LINE / 2)
    const open = morph(grey, size)
    for (let i = 0; i < open.data.length; i++) if (!skin.data[i]) open.data[i] = 0
    const { data } = morph(open, -size)
    let front: Plane = { ...grey, data: data.map((_, i) => ((shadow[i] < -0.25 && bare.data[i] > 0.5) || hair.data[i] ? 1 : 0)) }
    const steps = Math.ceil(cells(NEAR) / 2)
    for (let step = 0; step < steps; step++) {
      const next = morph(front, 2)
      for (let i = 0; i < next.data.length; i++) if (!front.data[i] && (data[i] > -0.06 || bare.data[i] < 0.5)) next.data[i] = 0
      front = next
    }
    return data.map((v, i) => (skin.data[i] ? v * front.data[i] : 0))
  }

  // texture goes, edges stay; then thin and small dark things go as well
  const smooth = flatten(level, skin, Math.max(1, cells(0.0035)))
  const gone = plane(w, h)
  for (let i = 0; i < gone.data.length; i++) gone.data[i] = skin.data[i] ? clamp(smooth.data[i] - expected.data[i], -DARKEST, 0) : -DARKEST
  const radius = cells(MARK / 2)
  const wider = morph(gone, radius)
  for (let i = 0; i < gone.data.length; i++) if (!skin.data[i]) wider.data[i] = 0
  const { data: shadow } = morph(wider, -radius)
  for (const [i, v] of narrow().entries()) shadow[i] = Math.min(shadow[i], v)
  // drawn parts of the face get the shadow of the skin around them, and hair on the scalp none at all
  for (let i = 0; i < shadow.length; i++) if (hair.data[i]) shadow[i] = 0
  pullPush({ width: w, height: h, channels: 1, data: shadow }, { ...skin, data: bare.data.map((v, i) => (v > 0.5 || hair.data[i] ? 1 : 0)) })
  for (let i = 0; i < shadow.length; i++) {
    const off = -shadow[i] - PLAIN
    shadow[i] = off > 0 ? -off * (1 - Math.exp(-off / PLAIN)) : 0
  }

  // what lies between arms and legs of quite different tones is light as well
  const beyond = expected.data.map((v) => v - bend(v, TONES))

  // at the edges of shadows the pixels of the photo decide, so the shadow is told as a function of the lightness
  const near = Math.max(1, cells(0.003))
  const { gain, base } = follow({ ...level, data: shadow }, level, bare, near)

  // Skin in the shade and around its edges, where light that has run through the skin comes out red, has the hue of the
  // skin beside it. Elsewhere only what no skin can have is taken for the light, and never on highlights.
  const dim = gaussianBlur(morph({ ...level, data: shadow.map((v) => -v) }, near), near * 0.7).data
  const shaded = dim.map((v) => smoothstep(0.08, 0.4, v))
  const calm = Math.max(1, cells(0.0035))
  const plainly = { ...bare, data: bare.data.map((v, i) => v * (1 - smoothstep(0.1, 0.35, level.data[i] - expected.data[i]))) }
  const count = gaussianBlur(plainly, calm).data
  const seen = { ...skin, data: bare.data.map((v, i) => (v > 0.5 || hair.data[i] ? 1 : 0)) }
  // parts that are drawn have hues of their own, and get the light of the skin around them
  const parts = gaussianBlur({ ...drawn, data: drawn.data.map((v) => smoothstep(0.1, 0.4, v)) }, 1).data
  const tinted = hues.map((hue, c) => {
    const limit = [WARM, ROSY][c]
    const mean = gaussianBlur({ ...hue, data: hue.data.map((v, i) => v * plainly.data[i]) }, calm).data.map((v, i) => v / (count[i] + 0.05))
    const light = mean.map((v, i) => {
      if (hair.data[i] || !skin.data[i]) return 0
      const excess = v - bend(v, limit)
      return excess + (v - plain[c].data[i] - excess) * shaded[i]
    })
    const around = { width: w, height: h, channels: 1, data: light.slice() }
    pullPush(around, seen)
    const { data } = gaussianBlur({ ...hue, data: around.data }, near)
    return { ...hue, data: mean.map((v, i) => (v - bend(v, limit)) * (1 - shaded[i]) * (1 - parts[i]) * (hair.data[i] ? 0 : 1) + data[i] * parts[i]) }
  })
  const pixels = shaded.map((v, i) => v * (1 - parts[i]) * (hair.data[i] ? 0 : 1))

  const fields = stack([gain.data, base.data, beyond, pixels, plain[0].data, plain[1].data, tinted[0].data, tinted[1].data, lips.data])
  const here = new Float32Array(9)
  return {
    at(x, y, rgb, out) {
      sampleStack(fields, w, h, x / step, y / step, here)
      const l = Math.log(luminance(rgb[0], rgb[1], rgb[2]) + EPS) - usual - here[8] * step3[0]
      out.share = Math.exp(clamp(here[0] * l + here[1] + here[2], -DARKEST, LIGHTEST))
      const [warm, rosy] = hueOf(rgb)
      // half of a small difference is left to the skin, so that it does not look painted
      const hue = (v: number, known: number, limit: number) => v - known - bend((v - known) / 2, limit / 2)
      out.warm = here[6] + here[3] * hue(warm - own[0] - here[8] * step3[1], here[4], WARM)
      out.rosy = here[7] + here[3] * hue(rosy - own[1] - here[8] * step3[2], here[5], ROSY)
    },
  }
}

type Step = [level: number, warm: number, rosy: number]

/**
 * How lips differ from the skin around them. It is measured across their border, because the same light falls on both sides
 * of it, whatever shadow crosses the mouth. Null when the photo shows too little of them.
 */
function lipStep(planes: Plane[], lips: Plane, skin: Plane, unit: number): Step | null {
  const inner = morph(lips, -Math.max(0.5, unit))
  const [near, far] = [morph(lips, Math.max(0.5, unit)), morph(lips, Math.max(3, unit * 4))]
  const inside = inner.data.map((v, i) => v * skin.data[i])
  const outside = far.data.map((v, i) => Math.max(0, v - near.data[i]) * skin.data[i])
  const blur = (data: Float32Array) => gaussianBlur({ ...lips, data }, Math.max(1.3, unit * 2)).data
  const [a, b] = [blur(inside), blur(outside)]
  const border: number[] = []
  for (let i = 0; i < a.length; i++) if (a[i] > 0.08 && b[i] > 0.08) border.push(i)
  if (border.length < 20) return null
  return planes.map(({ data }) => {
    const [p, q] = [blur(data.map((v, i) => v * inside[i])), blur(data.map((v, i) => v * outside[i]))]
    const steps = border.map((i) => p[i] / a[i] - q[i] / b[i]).sort((x, y) => x - y)
    return steps[steps.length >> 1]
  }) as Step
}

/** Planes of one size as one array, value beside value, so that all are read at once. */
function stack(planes: ArrayLike<number>[]): Float32Array {
  const n = planes.length
  const out = new Float32Array(planes[0].length * n)
  planes.forEach((of, k) => {
    for (let i = 0; i < of.length; i++) out[i * n + k] = of[i]
  })
  return out
}

function sampleStack(from: Float32Array, w: number, h: number, x: number, y: number, out: Float32Array): void {
  const n = out.length
  const [u, v] = [clamp(x - 0.5, 0, w - 1), clamp(y - 0.5, 0, h - 1)]
  const [i, j] = [Math.floor(u), Math.floor(v)]
  const [s, t] = [u - i, v - j]
  const [a, b] = [(j * w + i) * n, (j * w + Math.min(w - 1, i + 1)) * n]
  const down = j + 1 < h ? w * n : 0
  for (let k = 0; k < n; k++) out[k] = (from[a + k] * (1 - s) + from[b + k] * s) * (1 - t) + (from[a + down + k] * (1 - s) + from[b + down + k] * s) * t
}

/**
 * `target` near each place as gain x guide + base, learnt where the mask is set. In deep shadows more of the small
 * differences is given to the light, because they are mostly the noise of the photo.
 */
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
    const slope = clamp((both[i] / count[i] - a * b) / (Math.max(0, square[i] / count[i] - b * b) + 0.004), 0, 1)
    gain[i] = slope + (1 - slope) * 0.65 * smoothstep(-0.9, -2.4, a)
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
export function fan(ring: number[][], k: number, out: Plane): void {
  const middle = [0, 1].map((c) => ring.reduce((sum, p) => sum + p[c], 0) / ring.length)
  const points = [...ring.flatMap((p) => [0, 1].map((c) => middle[c] + (p[c] - middle[c]) * k)), ...middle]
  const triangles = ring.flatMap((_, i) => [ring.length, i, (i + 1) % ring.length])
  rasterTriangles(points, 2, triangles, out.width, out.height, (i) => (out.data[i] = 1))
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

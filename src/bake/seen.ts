/** What one photo shows of the skin: on the texels of the skin map, without the light of the photo. */
import { BONE } from '@/body/skeleton'
import type { RenderSurface } from '@/body/surface'
import { distanceTo, gaussianBlur, luminance, morph, plane, rgba, samplePlane, type Plane, type Rgba } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import { applyStencil, vertexNormals } from '@/core/mesh'
import { projectPoints, rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import { OPENINGS } from '@/fit/skin'
import type { Cover } from '@/photo/covers'
import type { Detail, FaceResult } from '@/photo/types'
import { least, shade } from './light'
import { pores } from './pores'
import { fan, LIPS, OVAL } from './rings'
import { coverOf, DEEP, grows, RIM } from './roots'
import type { Shown } from './settle'
import { channelsOf, hueByte, hueOf, ofBytes, shareByte, USUAL, usualLight, WHITE, type CastShadows } from './shadows'
import { CLOTH, HAIR, SKIN, type Shot } from './shot'
import { encodeNormal, uvGradients } from './tangent'
import { EPS, linear, toByte } from './texels'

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
  /** Where a beard darkens the skin, per skin vertex. */
  beard: Float32Array | null
  /** How much glasses or a mask cover a pixel of the detail image, 0 to 1. */
  covered?: Cover | null
  /** Light that lies over all of the photo, see photo/black.ts. It makes dark lipstick look brown. */
  black?: Vec3
}

export interface SeenSkin {
  /** Own colour, with the certainty of each texel in alpha. */
  color: Rgba
  /** Directions of the surface against the mesh. */
  relief: Rgba
  /** Light on each texel against the smooth light, as three bytes, see `Shadow`. */
  shadow: Uint8Array
  shown: Shown
  /** Brightness of a skin of this hue in the light of the photo per brightness of the skin, and of the own colour; and how certain it is that a highlight lies on skin. */
  lamp: Float32Array
  matte: Float32Array
  sheen: Plane
  /** How far a texel tells the usual tone of the skin around it; how far its darkness is that of brows, lashes, beard or hair; and how far it belongs to the lips, whose own colour is `lips`. */
  plain: Uint8Array
  drawn: Uint8Array
  /** The part of that which are brows and lashes. They end where they end, while a beard goes on where the photo does not show it. */
  brows: Uint8Array
  lipped: Uint8Array
  lips: Vec3 | null
  /** How much a texel is mixed with the dark between the lips: its light is known, its own colour is not. */
  mixed: Uint8Array
  /** Texels to a pixel of the photo, per triangle. */
  coarseness: Float32Array
  /** What the alpha of the skin map becomes, see roots.ts. */
  cover: Uint8Array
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
/** Lips may be this much paler than their usual tone; whiter ones shine. */
const PALER = 1.12

const FACE = 1
const OPENING = 2
const LIP = 3

/** Marks the pixels of the detail image inside the face, its lips, and those that show eyeballs or the inside of the mouth. */
function faceParts(face: FaceResult | null, detail: Detail): Uint8Array {
  const { image, x, y, scale } = detail
  const out = new Uint8Array(image.width * image.height)
  if (!face) return out
  const fill = (ring: readonly number[], value: number) => {
    const points = ring.flatMap((id) => [(face.points[id * 3] - x) * scale, (face.points[id * 3 + 1] - y) * scale])
    // a fan around the middle: the rings are not convex
    const middle = [0, 1].map((c) => ring.reduce((s, _, i) => s + points[i * 2 + c], 0) / ring.length)
    const fan = ring.flatMap((_, i) => [ring.length, i, (i + 1) % ring.length])
    rasterTriangles([...points, ...middle], 2, fan, image.width, image.height, (i) => (out[i] = value))
  }
  fill(OVAL, FACE)
  fill(LIPS, LIP)
  for (const ring of OPENINGS) fill(ring, OPENING)
  return out
}

/** Parts of the way from the middle of the face to its outline between which cloth begins to count as cloth. */
const INSIDE = 0.84
const OUTLINE = 0.92

/**
 * How close to the outline of the face a pixel lies, 0 to 1. There a high collar can lie over the jaw. Further inside the
 * networks also call beards and shadows cloth.
 */
export function outlineOf(parts: ArrayLike<number>, face: Pick<FaceResult, 'points'> | null, { image: { width, height }, x: left, y: top, scale }: Pick<Detail, 'x' | 'y' | 'scale'> & { image: { width: number; height: number } }): (x: number, y: number) => number {
  if (!face) return () => 0
  const [cx, cy] = [left, top].map((from, c) => (OVAL.reduce((sum, id) => sum + face.points[id * 3 + c], 0) / OVAL.length - from) * scale)
  const within = (x: number, y: number, share: number) => {
    const [u, v] = [Math.floor(cx + (x - cx) / share), Math.floor(cy + (y - cy) / share)]
    return u >= 0 && v >= 0 && u < width && v < height && parts[v * width + u] > 0
  }
  return (x, y) => (within(x, y, INSIDE) ? 0 : within(x, y, OUTLINE) ? 0.5 : 1)
}

/**
 * Own colour of the lips without light, and where they are in the photo with soft edges. The darker half of their pixels
 * tells it, because the lighter one shines.
 */
function lipsOf(parts: Uint8Array, { shot, detail, light, cast, tone: skin, covered, black = [0, 0, 0] }: SkinPhoto): { tone: Vec3; share: (x: number, y: number) => number } | null {
  const { width, height } = detail.image
  let [x0, y0, x1, y1] = [width, height, 0, 0]
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] !== LIP) continue
    const [x, y] = [i % width, (i / width) | 0]
    ;[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)]
  }
  if (x1 - x0 < 8) return null
  const weakest = least(light)
  const [m, rgb, lit, here] = [new Float64Array(3), new Float32Array(3), new Float32Array(3), usualLight()]
  const seen: { level: number; rgb: number[] }[] = []
  // one pixel in a thousandth of the mouth is plenty
  const step = Math.max(1, Math.round((x1 - x0) / 60))
  for (let y = y0; y <= y1; y += step)
    for (let x = x0; x <= x1; x += step) {
      if (parts[y * width + x] !== LIP || (covered && covered(x, y) > 0.2) || !shot.normal(x, y, m)) continue
      shot.color(x, y, rgb)
      shade(light, m[0], m[1], m[2], lit)
      for (let k = 0; k < 3; k++) rgb[k] /= lit[k] = Math.max(weakest, lit[k])
      cast.at(x, y, rgb, here)
      const own = channelsOf(here).map((v, k) => Math.max(0, rgb[k] - black[k] / lit[k]) / v)
      seen.push({ level: luminance(own[0], own[1], own[2]), rgb: own })
    }
  if (seen.length < 40) return null
  seen.sort((a, b) => a.level - b.level)
  const middle = seen.slice(Math.floor(seen.length * 0.25), Math.ceil(seen.length * 0.6))
  const tone = lipTone([0, 1, 2].map((k) => middle.reduce((s, p) => s + p.rgb[k], 0) / middle.length) as Vec3, skin)
  if (!tone) return null
  // a border around the box, so that the blur ends in it
  const edge = Math.ceil((x1 - x0) / 25)
  const [w, h] = [x1 - x0 + 1 + edge * 4, y1 - y0 + 1 + edge * 4]
  const [left, top] = [x0 - edge * 2, y0 - edge * 2]
  const mask = plane(w, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [px, py] = [x + left, y + top]
      if (px < 0 || py < 0 || px >= width || py >= height) continue
      const part = parts[py * width + px]
      mask.data[y * w + x] = part === LIP || part === OPENING ? 1 : 0
    }
  const soft = gaussianBlur(mask, edge * 0.8)
  const share = (x: number, y: number) => (x < left || y < top || x >= left + w || y >= top + h ? 0 : smoothstep(0.5, 0.95, samplePlane(soft, x - left, y - top)))
  return { tone, share }
}

/** Where the photo shows eyeballs, teeth or the dark between the lips instead of skin, finer than its pixels. */
interface Openings {
  within(x: number, y: number): boolean
  /**
   * How much a pixel beside the opening of the mouth is mixed with the dark between the lips, 0 to 1. Such a pixel belongs
   * to the light of the photo, but its colour is not that of the lip.
   */
  seam(x: number, y: number): number
}

function openingsOf(face: FaceResult | null, { x: left, y: top, scale }: Detail): Openings {
  if (!face) return { within: () => false, seam: () => 0 }
  const at = (id: number) => [(face.points[id * 3] - left) * scale, (face.points[id * 3 + 1] - top) * scale]
  const rings = OPENINGS.map((ids) => ids.map(at))
  const boxes = rings.map((ring) => [0, 1].map((c) => [ring.reduce((m, p) => Math.min(m, p[c]), Infinity), ring.reduce((m, p) => Math.max(m, p[c]), -Infinity)]))
  const apart = (a: number, b: number) => Math.hypot(at(a)[0] - at(b)[0], at(a)[1] - at(b)[1])
  const wide = Math.min(1.8, 0.16 * (apart(0, 13) + apart(14, 17)))
  const beside = (k: number, x: number, y: number, by: number) => x > boxes[k][0][0] - by && x < boxes[k][0][1] + by && y > boxes[k][1][0] - by && y < boxes[k][1][1] + by
  const inside = (k: number, x: number, y: number) => {
    const ring = rings[k]
    let odd = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (ring[i][1] > y !== ring[j][1] > y && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) odd = !odd
    return odd
  }
  return {
    within: (x, y) => rings.some((_, k) => beside(k, x, y, 0) && inside(k, x, y)),
    seam(x, y) {
      if (!beside(2, x, y, wide)) return 0
      let least = Infinity
      rings[2].forEach(([ax, ay], i, ring) => {
        const [bx, by] = ring[(i + 1) % ring.length]
        const l = (bx - ax) ** 2 + (by - ay) ** 2
        const t = l ? clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l, 0, 1) : 0
        least = Math.min(least, Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t))
      })
      return 1 - smoothstep(0.35 * wide, wide, least)
    },
  }
}

/** Where lashes are in the photo, 0 to 1. `unit` is a millimetre in its pixels. */
function lashesOf(face: FaceResult | null, { x, y, scale }: Detail, unit: number): (x: number, y: number) => number {
  if (!face) return () => 0
  const rings = [OPENINGS[0], OPENINGS[1]].map((ring) => ring.map((id) => [(face.points[id * 3] - x) * scale, (face.points[id * 3 + 1] - y) * scale]))
  const [left, top] = [0, 1].map((c) => Math.floor(rings.flat().reduce((s, p) => Math.min(s, p[c]), Infinity) - 8 * unit))
  const [right, low] = [0, 1].map((c) => Math.ceil(rings.flat().reduce((s, p) => Math.max(s, p[c]), -Infinity) + 8 * unit))
  const eyes = plane(right - left, low - top)
  for (const ring of rings) fan(ring.map(([px, py]) => [px - left, py - top]), 1, eyes)
  const soft = gaussianBlur(morph(eyes, Math.max(1, 2.2 * unit)), Math.max(0.7, 0.8 * unit))
  return (px, py) => (px < left || py < top || px >= right || py >= low ? 0 : samplePlane(soft, px - left, py - top))
}

export interface Growth {
  /** 1 where hair is so short that it belongs to the texture, per point of the surface. */
  scalp: Float32Array | null
  /** Metres behind the hairline of longer hair, per point of the surface. */
  behind: Float32Array | null
}

interface Look {
  xy: Float32Array
  size: number
  tris: ArrayLike<number>
  pointTris: ArrayLike<number>
  /** Texels to a pixel of the photo, per triangle. */
  coarseness: Float32Array
  sight(a: number, b: number, c: number, b0: number, b1: number, b2: number): number
  /** Whether what the photo shows at the place of the last `sight` belongs to the skin. */
  shows(weight: number): boolean
}

/** Texels to the side of a cell in which places that the photo does not show are counted, and the share of a cell from which it is one. */
const CELL = 4
const HIDDEN = 0.4
/** Cells over which the relief of the skin comes up beside such a place: about half a centimetre on the face. */
const RISE = 3.5

/**
 * How much of the relief that the photo shows a texel gets, 0 to 1. Where a hand, hair or cloth hides the skin nothing is known
 * about it. A relief that ended there at once would cast its edge as a line across the cheek in other light. `known` and `hidden`
 * count the texels of each cell.
 */
export function calmed(known: Plane, hidden: Plane): Plane {
  const open = plane(known.width, known.height)
  for (let i = 0; i < open.data.length; i++) open.data[i] = hidden.data[i] > HIDDEN * (known.data[i] + hidden.data[i]) ? 1 : 0
  const away = distanceTo(open)
  away.data.forEach((d, i) => (away.data[i] = smoothstep(0.5, RISE, d)))
  return away
}

/** How far the relief may turn the mesh where that was not fitted to marks of the photo, in radians. */
const FREE = 0.2

/**
 * Share of the way from the normal of the mesh to that in the photo, `angle` apart, which the relief goes. On the head both show the same
 * shape. Elsewhere they are often 20 degrees and more apart, and throats and hands would get ridges that shine like wet
 * plastic in other light: tendons and knuckles stay, the rest is held back. `onHead` is the share of the head in a place.
 */
export function turned(angle: number, onHead: number): number {
  const held = angle > 1e-4 ? (FREE * Math.tanh(angle / FREE)) / angle : 1
  // so much apart, the photo shows something else than the mesh has there
  const same = clamp(1.35 - angle, 0, 1)
  return held + (same - held) * onHead
}

/**
 * 1 where the photo shows a place, fading out where it is no longer seen. Between the pixels of the photo a surface below
 * another one, like the lower lip, appears here and there; without this the skin would end in a ragged line. `pixels` is the
 * usual size of a pixel of the photo in texels.
 */
function clearly({ xy, size, tris, pointTris, coarseness, sight, shows }: Look): { clear: Float32Array; pixels: number; calm: Plane } {
  const [onMap, seen] = [plane(size, size), plane(size, size)]
  const cells = Math.ceil(size / CELL)
  const [known, hidden] = [plane(cells, cells), plane(cells, cells)]
  const sizes: number[] = []
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    onMap.data[pixel] = 1
    const cell = Math.floor(pixel / size / CELL) * cells + Math.floor((pixel % size) / CELL)
    const w = sight(pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2], b0, b1, b2)
    if (w < 0.01 || !shows(w)) hidden.data[cell]++
    else known.data[cell]++
    if (w < 0.01) return
    seen.data[pixel] = 1
    if (pixel % 97 === 0) sizes.push(coarseness[t])
  })
  const pixels = clamp(sizes.sort((a, b) => a - b)[sizes.length >> 1] ?? 2, 1.5, 9)
  const [some, all] = [seen, onMap].map((of) => gaussianBlur(of, 0.7 * pixels).data)
  return { clear: some.map((v, i) => (all[i] ? smoothstep(0.4, 0.9, v / all[i]) : 0)), pixels, calm: calmed(known, hidden) }
}

/** What the photo shows goes on for some texels beyond the line where a surface disappears, less and less surely. */
function goOn({ color, lit, trust }: Shown, size: number, steps: number): void {
  const beside = (i: number) => [i % size ? i - 1 : -1, (i + 1) % size ? i + 1 : -1, i - size, i + size]
  const known = trust.map((v) => (v > 40 ? 1 : 0))
  const next = (from: ArrayLike<number>) => {
    const found = new Set<number>()
    for (let k = 0; k < from.length; k++) for (const j of beside(from[k])) if (j >= 0 && j < known.length && !known[j]) found.add(j)
    return [...found]
  }
  const border: number[] = []
  for (let i = 0; i < known.length; i++) if (known[i] && beside(i).some((j) => j >= 0 && j < known.length && !known[j])) border.push(i)
  let front = next(border)
  for (let step = 0; step < steps && front.length; step++) {
    const news = front.map((i) => {
      const sum = [0, 0, 0, 0, 0, 0, 0]
      let count = 0
      for (const j of beside(i)) {
        if (j < 0 || j >= known.length || !known[j]) continue
        count++
        for (let k = 0; k < 3; k++) {
          sum[k] += color[j * 3 + k]
          sum[3 + k] += lit[j * 3 + k]
        }
        sum[6] += trust[j]
      }
      return sum.map((v) => v / count)
    })
    front.forEach((i, n) => {
      const it = news[n]
      const sure = (it[6] * (steps - step)) / (steps - step + 1)
      if (sure > trust[i]) {
        for (let k = 0; k < 3; k++) {
          color[i * 3 + k] = it[k]
          lit[i * 3 + k] = it[3 + k]
        }
        trust[i] = sure
      }
      known[i] = 1
    })
    front = next(front)
  }
}

export function seeSkin({ surface, xy, size, base }: SkinMap, photo: SkinPhoto, { scalp, behind: scalpBehind }: Growth): SeenSkin {
  const { points: base3, shot, detail, light, face, tone, cast, beard, covered } = photo
  const points = surface.points(base3)
  const normals = vertexNormals(points, surface.pointTris)
  const { tris, pointTris, uvs } = surface
  const gradients = uvGradients(points, pointTris, uvs, tris)
  const parts = faceParts(face, detail)
  const lips = lipsOf(parts, photo)
  let depth = 0
  for (let i = 2; i < base3.length; i += 3) depth -= (base3[i] * 3) / base3.length
  const lashes = lashesOf(face, detail, (0.001 * shot.camera.focal) / depth)
  const openings = openingsOf(face, detail)
  const mixed = new Uint8Array(size * size)
  const bearded = beard && applyStencil(surface.stencil, beard, 1)
  const weakest = least(light)
  const usual: Vec3 = [...tone]
  /** What else than skin the photo shows at a texel. */
  const doubt = plane(size, size)

  // colour without light, with the certainty of each texel in alpha
  const color = rgba(size, size)
  const relief = rgba(size, size)
  relief.data.fill(255)
  for (let i = 0; i < relief.data.length; i += 4) relief.data[i] = relief.data[i + 1] = 128
  const shadow = new Uint8Array(size * size * 3).fill(WHITE)
  for (let i = 0; i < shadow.length; i += 3) shadow[i] = USUAL
  const dark = usualLight()
  const at = new Float64Array(3)
  const n = new Float64Array(3)
  const m = new Float64Array(3)
  const code = new Float64Array(3)
  const share = new Float32Array(4)
  const rgb = new Float32Array(3)
  const lit = new Float32Array(3)
  const step = new Float32Array(3)
  const [plain, drawn, brows, lipped] = [0, 1, 2, 3].map(() => new Uint8Array(size * size))
  const shown: Shown = { color: new Uint8Array(size * size * 3), lit: new Float32Array(size * size * 3), trust: new Uint8Array(size * size) }
  const lamp = new Float32Array(size * size)
  const matte = new Float32Array(size * size)
  const sheen = plane(size, size)
  const cover = new Uint8Array(size * size).fill(255)
  // texels to a pixel of the photo, per triangle
  const flat = projectPoints(shot.camera, points)
  const area = (p: ArrayLike<number>, stride: number, a: number, b: number, c: number) => Math.abs((p[b * stride] - p[a * stride]) * (p[c * stride + 1] - p[a * stride + 1]) - (p[c * stride] - p[a * stride]) * (p[b * stride + 1] - p[a * stride + 1]))
  const coarseness = Float32Array.from({ length: tris.length / 3 }, (_, t) => Math.sqrt(area(xy, 2, tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]) / Math.max(1e-6, area(flat, 3, pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2]))))
  const fine = pores(base, size)
  /** How well the photo shows a place, whose normal is left in `n`, and its pixel in `at`. */
  let facing = 0
  let far = 0
  const sight = (a: number, b: number, c: number, b0: number, b1: number, b2: number): number => {
    const px = b0 * points[a * 3] + b1 * points[b * 3] + b2 * points[c * 3]
    const py = b0 * points[a * 3 + 1] + b1 * points[b * 3 + 1] + b2 * points[c * 3 + 1]
    const pz = b0 * points[a * 3 + 2] + b1 * points[b * 3 + 2] + b2 * points[c * 3 + 2]
    for (let k = 0; k < 3; k++) n[k] = b0 * normals[a * 3 + k] + b1 * normals[b * 3 + k] + b2 * normals[c * 3 + k]
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    for (let k = 0; k < 3; k++) n[k] /= l
    facing = -(n[0] * px + n[1] * py + n[2] * pz) / Math.hypot(px, py, pz)
    if (facing < 0.1) return 0
    far = -pz
    shot.place(px, py, pz, at)
    return smoothstep(0.12, 0.42, facing) * shot.visible(at[0], at[1], at[2], 0.004 + 0.004 * (1 - facing))
  }
  /** Whether that pixel shows skin, or strands on it. The folds of cloth are no relief of the skin below. */
  const bare = (part: number) => (part ? 1 : smoothstep(0.3, 0.7, share[SKIN] + share[HAIR]))
  const outline = outlineOf(parts, face, detail)
  const partAt = () => parts[(at[1] | 0) * detail.image.width + (at[0] | 0)]
  const shows = (w: number) => openings.within(at[0], at[1]) || w * shot.material(at[0], at[1], share) * bare(partAt()) * (covered ? 1 - covered(at[0], at[1]) : 1) > 0.01
  const { bones, weights } = surface.skin
  const onHead = Float32Array.from({ length: surface.pointCount }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + (bones[i * 4 + k] === BONE.head ? weights[i * 4 + k] : 0), 0))
  const { clear, pixels, calm } = clearly({ xy, size, tris, pointTris, coarseness, sight, shows })
  rasterTriangles(xy, 2, tris, size, size, (pixel, t, b0, b1, b2) => {
    const [a, b, c] = [pointTris[t * 3], pointTris[t * 3 + 1], pointTris[t * 3 + 2]]
    let w = sight(a, b, c, b0, b1, b2)
    if (w <= 0) return
    w *= shot.material(at[0], at[1], share) * (covered ? 1 - covered(at[0], at[1]) : 1)
    const onScalp = scalp ? b0 * scalp[a] + b1 * scalp[b] + b2 * scalp[c] : 0
    const pure = shot.pureSkin(at[0], at[1])
    const part = partAt()
    if (w <= 0.01 || openings.within(at[0], at[1])) return
    // within the face only strands can lie over the skin, whatever else the networks see in a beard
    const strands = shot.hairAround(at[0], at[1])
    // the first centimetre of the hair, just as the photo shows it
    const grown = scalpBehind ? grows(b0 * scalpBehind[a] + b1 * scalpBehind[b] + b2 * scalpBehind[c]) : 0
    const behind = grown > 0 && strands > 0.02 ? (shot.skinAway(at[0], at[1]) * far) / shot.camera.focal / Math.max(0.35, facing) : 0
    const rim = grown * (1 - smoothstep(RIM, DEEP, behind)) * smoothstep(0.5, 0.85, share[SKIN] + share[HAIR])
    /** How much this texel shows hair instead of skin. */
    const hairy = Math.max(rim, onScalp) * smoothstep(0.15, 0.6, share[HAIR])
    const collar = part === FACE ? smoothstep(0.1, 0.45, share[CLOTH]) * outline(at[0], at[1]) : 0
    const own = Math.max(part ? (1 - smoothstep(0.05, 0.3, strands)) * (1 - collar) : pure, rim, onScalp * smoothstep(0.5, 0.85, share[SKIN] + share[HAIR]))
    cover[pixel] = Math.round(255 * coverOf(rim * smoothstep(0.15, 0.6, share[HAIR]), grown * smoothstep(RIM, DEEP, behind)))
    // relief first, because the light is taken away with the normal that will be shown
    shot.normal(at[0], at[1], m)
    const blend = part >= OPENING ? openings.seam(at[0], at[1]) : 0
    const relieved = samplePlane(calm, ((pixel % size) + 0.5) / CELL, (Math.floor(pixel / size) + 0.5) / CELL)
    const angle = Math.acos(Math.min(1, m[0] * n[0] + m[1] * n[1] + m[2] * n[2]))
    const turn = w * clear[pixel] * relieved * (1 - blend) * bare(part) * turned(angle, b0 * onHead[a] + b1 * onHead[b] + b2 * onHead[c])
    for (let k = 0; k < 3; k++) m[k] = n[k] + (m[k] - n[k]) * turn
    const ml = Math.hypot(m[0], m[1], m[2])
    for (let k = 0; k < 3; k++) m[k] /= ml
    encodeNormal(gradients, t * 6, n[0], n[1], n[2], m[0], m[1], m[2], code)
    const o = pixel * 4
    for (let k = 0; k < 3; k++) relief.data[o + k] = Math.round(127.5 * code[k] + 127.5)
    shot.color(at[0], at[1], rgb)
    shade(light, m[0], m[1], m[2], lit)
    // red skin and lips often burn out in one channel alone, whose true value follows from the next one
    const full = Math.max(Math.min(rgb[0], rgb[1]), Math.min(rgb[2], Math.max(rgb[0], rgb[1])))
    if (rgb[0] > 0.97 && full < 0.97) rgb[0] = Math.max(rgb[0], Math.min(1.6, (rgb[1] * tone[0] * lit[0]) / Math.max(1e-3, tone[1] * lit[1])))
    sheen.data[pixel] = w * own
    const pore = Math.exp(fine(pixel, coarseness[t]))
    let before = 0
    const s = pixel * 3
    for (let k = 0; k < 3; k++) {
      // fine relief that is added to the colour belongs to the picture as well
      shown.color[s + k] = toByte(rgb[k] * pore)
      shown.lit[s + k] = Math.max(1e-3, lit[k])
      rgb[k] /= Math.max(weakest, lit[k])
      before += Math.log((rgb[k] + EPS) / (tone[k] + EPS)) / 3
    }
    cast.at(at[0], at[1], rgb, dark)
    // hair has colours of its own
    dark.share **= 1 - hairy
    dark.warm *= 1 - hairy
    dark.rosy *= 1 - hairy
    // the rounded shadow is taken away, so that colour times shadow gives the photo again
    let kept = ofBytes((shadow[s] = shareByte(dark.share)), (shadow[s + 1] = hueByte(dark.warm)), (shadow[s + 2] = hueByte(dark.rosy)))
    let left = channelsOf(kept)
    const lip = part && lips ? lips.share(at[0], at[1]) : 0
    lipped[pixel] = Math.round(255 * lip)
    mixed[pixel] = Math.round(255 * blend)
    brows[pixel] = Math.round(255 * clamp(Math.max(lashes(at[0], at[1]), cast.brows(at[0], at[1])), 0, 1))
    drawn[pixel] = Math.round(255 * clamp(Math.max(hairy, brows[pixel] / 255, bearded ? b0 * bearded[a] + b1 * bearded[b] + b2 * bearded[c] : 0), 0, 1))
    let off = 0
    for (let k = 0; k < 3; k++) {
      rgb[k] /= left[k]
      if (lips) usual[k] = tone[k] + (lips.tone[k] - tone[k]) * lip
      step[k] = Math.log((rgb[k] + EPS) / (usual[k] + EPS))
      off += step[k] / 3
    }
    let pale = 0
    if (lip > 0) {
      const white = lip * whiteOn(rgb, usual)
      pale = white / luminance(rgb[0], rgb[1], rgb[2])
      for (let k = 0; k < 3; k++) rgb[k] -= white
    }
    if (off > LIGHT && hairy < 0.5 && lip < 0.5) {
      const { white, more } = excess(rgb, off, usual)
      pale = white / luminance(rgb[0], rgb[1], rgb[2])
      const then = left
      kept = ofBytes((shadow[s] = shareByte(kept.share * more)), shadow[s + 1], shadow[s + 2])
      left = channelsOf(kept)
      for (let k = 0; k < 3; k++) rgb[k] = ((rgb[k] - white) * then[k]) / left[k]
    }
    for (let k = 0; k < 3; k++) rgb[k] = clamp(rgb[k], 0, 1)
    lamp[pixel] = luminance(rgb[0] * lit[0] * left[0], rgb[1] * lit[1] * left[1], rgb[2] * lit[2] * left[2]) / Math.max(1e-4, luminance(rgb[0], rgb[1], rgb[2]))
    // burnt out highlights and coloured rim light hide the skin below them, and so do the dark gaps beside strands
    const blue = Math.log(((rgb[2] + EPS) * (usual[0] + EPS)) / ((usual[2] + EPS) * (rgb[0] + EPS)))
    const glare = (1 - hairy) * Math.max(smoothstep(0.86, 0.97, full) * smoothstep(0.15, 0.45, off), smoothstep(0.9, 1.3, off) * smoothstep(0.1, 0.3, pale) * (1 - lip), smoothstep(0.3, 0.6, blue) * smoothstep(-0.35, 0, off))
    const gap = onScalp > 0.5 ? 0 : (1 - rim) * smoothstep(0.02, 0.12, strands) * smoothstep(-0.35, -0.8, before)
    doubt.data[pixel] = 1 - own * (1 - glare) * (1 - gap)
    shown.trust[pixel] = Math.round(255 * w * own * (1 - gap))
    for (let k = 0; k < 3; k++) color.data[o + k] = toByte(rgb[k] * pore)
    color.data[o + 3] = Math.round(w * 255)
    matte[pixel] = luminance(linear[color.data[o]], linear[color.data[o + 1]], linear[color.data[o + 2]])
    // beard, brows and deep shadow say nothing about the tone of the skin elsewhere
    const hue = Math.max(Math.abs(step[0] - off), Math.abs(step[2] - off))
    plain[pixel] = Math.round((255 * w * pure * (1 - lip) * (1 - doubt.data[pixel])) / (1 + (off / 0.28) ** 4 + (hue / 0.16) ** 4))
  })

  // keep away from strands, collars and highlights: their colour bleeds into the pixels beside them. Brows below a shining forehead stay
  const margin = gaussianBlur(morph(doubt, size / 340), size / 700).data
  for (let i = 0; i < size * size; i++) if (color.data[i * 4 + 3]) color.data[i * 4 + 3] *= (1 - smoothstep(0.1, 0.7, margin[i] * (1 - brows[i] / 255))) * clear[i]
  goOn(shown, size, Math.round(2.5 * pixels))
  return { color, relief, shadow, shown, lamp, matte, sheen, plain, drawn, brows, lipped, mixed, lips: lips && lips.tone, coarseness, cover }
}

/** Lips have more blood than skin, whatever shines on them. Null when this is something else, for example a mask. */
export function lipTone(seen: Vec3, skin: Vec3): Vec3 | null {
  const [skinWarm, skinRosy] = hueOf(skin)
  const against = ([r, g, b]: Vec3) => Math.log((luminance(r, g, b) + EPS) / (luminance(skin[0], skin[1], skin[2]) + EPS))
  const step = (0.6 * Math.min(...seen)) / 24
  const paler = (steps: number) => seen.map((v) => v - steps * step) as Vec3
  const redder = (than: number) => {
    let steps = 0
    while (steps < 24 && hueOf(paler(steps))[1] < skinRosy + than) steps++
    return steps
  }
  const bare = paler(redder(PALE))
  if (hueOf(bare)[1] < skinRosy + PALE) return null
  const deep = smoothstep(0, 0.5, -DARKEST - against(seen))
  const tone = paler(redder(PALE + (BARE - PALE) * deep))
  const [warm] = hueOf(tone)
  const level = against(tone)
  const red = ([r, g]: Vec3) => Math.log((r + EPS) / (g + EPS))
  const lift = -DARKEST - STRONG * Math.max(0, red(bare) - red(skin) - RED) - level
  if (lift <= 0) return tone
  // what dims lips below a nose or a moustache also has a hue, often a blue one
  const cooler = (1 - Math.exp(-lift)) * Math.max(0, skinWarm + 0.05 - warm)
  return [tone[0] * Math.exp(lift + cooler), tone[1] * Math.exp(lift), tone[2] * Math.exp(lift - cooler)]
}

/** How much more `rosy` than the skin lips are at least, and how much bare ones usually are. In deep shade they mirror more of the white around them than they scatter, which makes them look grey. */
const PALE = 0.06
const BARE = 0.25
/**
 * Bare lips are at most this much darker than the skin, as a log. Lipstick can be darker, but then its red also stands out from its
 * green by more than `RED` beyond what it does in the skin. The rest is shade, which can look mauve but not red.
 */
const DARKEST = 0.9
const STRONG = 1.7
const RED = 0.5

/** Light that a highlight adds to lips whose usual colour is `tone`. */
function whiteOn([r, g, b]: Float32Array, tone: Vec3): number {
  const pale = (v: number, t: number) => (v * tone[0] - r * t) / Math.max(1e-3, tone[0] - t)
  return clamp(Math.min(pale(g, Math.min(tone[0] * 0.9, tone[1] * PALER)), pale(b, Math.min(tone[0] * 0.9, tone[2] * PALER))), 0, 0.75 * Math.min(r, g, b))
}

/**
 * Why skin is `off` lighter than usual: `white` of a highlight, which makes it paler, and `more` light than the smooth
 * light has there, which does not change its hue.
 */
function excess(rgb: Float32Array, off: number, tone: Vec3): { white: number; more: number } {
  const [r, g, b] = rgb
  const before = luminance(r, g, b)
  const after = before * Math.exp(LIGHT + KEPT * (1 - Math.exp((LIGHT - off) / KEPT)) - off)
  const pale = (v: number, t: number) => (v * tone[0] - r * t) / Math.max(1e-3, tone[0] - t)
  // a highlight adds the same to all channels
  const white = clamp(Math.min(pale(g, tone[1]), pale(b, tone[2])), 0, Math.min(before - after, 0.8 * Math.min(r, g, b)))
  return { white, more: (before - white) / after }
}

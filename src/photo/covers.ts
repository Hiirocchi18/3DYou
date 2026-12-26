/**
 * What lies over the face in a photo: glasses before the eyes, a mask over mouth and nose. Neither is skin, and what they
 * hide has to be guessed instead of read. The networks report both as things or clothes, so the landmarks tell which is which.
 */
import { components, gaussianBlur, luminance, morph, plane, sampleLinear, samplePlane, type Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { rasterTriangles } from '@/core/raster'
import type { Expression } from '@/body/BodyModel'
import type { Detail, FaceResult, View } from './types'

export interface Covers {
  /** How surely each pixel of the head view shows glasses, and how surely a mask, 0 to 1. Null when there are none. */
  glasses: Plane | null
  mask: Plane | null
  /** The lenses are too dark to see the eyes behind them. */
  dark: boolean
  /** The glasses have no rims, or rims of fine wire. */
  fine: boolean
  /** Pixels of the head view to a millimetre of the face. */
  unit: number
}

/** Outer and inner corner of either eye, the right one first. */
const EYES = [[33, 133], [263, 362]] as const
/** Middle of the nose between the eyes, and halfway to its tip: a mask ends between them, glasses above. */
const BRIDGE = 168
const NOSE = 5
const [CHIN, MOUTH] = [152, 13]
/** Skin close below the eyes, that lenses lie over, and skin of the cheeks and the forehead, that stays free. */
const BEHIND = [230, 231, 450, 451]
const BESIDE = [50, 280, 205, 425, 151]
/** Share of the surroundings above an eye that even thin frames cover, and that no face without glasses reaches. */
const FRAMED = 0.1
/**
 * Rimless glasses and those of fine wire are only half seen: this much more counts what the network sees of them, above what it sees
 * everywhere. They cross the nose and go on so far to either side, and cover less than this. Both are shares of the distance between the eyes.
 */
const [FAINT, FLOOR] = [3, 0.02]
const [ACROSS, FINE] = [0.3, 0.4]
/** Share of the surroundings of the mouth that a mask covers. */
const MASKED = 0.6
/** Skin behind lenses darker than this against the skin beside them belongs to eyes that cannot be seen. */
const DARK = 0.45

const NONE: Covers = { glasses: null, mask: null, dark: false, fine: false, unit: 1 }
/** From the bridge of the nose to the chin, in millimetres. */
const TALL = 106

/** How much something covers the skin at a pixel, 0 to 1. */
export type Cover = (x: number, y: number) => number

export function coversOf({ classes, crop, size, image }: View, face: FaceResult | null): Covers {
  if (!face) return NONE
  const k = size / (2 * crop.half)
  const at = (id: number): [number, number] => [(face.points[id * 3] - crop.cx + crop.half) * k, (face.points[id * 3 + 1] - crop.cy + crop.half) * k]
  const middle = (a: number, b: number) => [0, 1].map((c) => (at(a)[c] + at(b)[c]) / 2) as [number, number]
  const eyes = EYES.map(([a, b]) => middle(a, b))
  const [nose, chin] = [at(NOSE), at(CHIN)]
  const bridge = at(BRIDGE)
  // a face that looks aside has its eyes close to each other, but not its brow to its chin
  const tall = Math.hypot(chin[0] - bridge[0], chin[1] - bridge[1])
  const apart = Math.max(Math.hypot(eyes[0][0] - eyes[1][0], eyes[0][1] - eyes[1][1]), 0.6 * tall)
  if (!(tall > 4)) return NONE
  const down = [(chin[0] - bridge[0]) / tall, (chin[1] - bridge[1]) / tall]
  /** How far down the face a pixel lies: 0 at the bridge of the nose, 1 at the chin. */
  const depth = (x: number, y: number) => ((x - bridge[0]) * down[0] + (y - bridge[1]) * down[1]) / tall
  const across = (x: number, y: number) => (x - bridge[0]) * down[1] - (y - bridge[1]) * down[0]
  const aside = (x: number, y: number) => Math.abs(across(x, y))

  /** Mean of a plane in a disc, or in the half of it that lies further up the face. */
  const around = (p: Plane, [x, y]: readonly [number, number], r: number, upper = false) => {
    let [sum, n] = [0, 0]
    const least = depth(x, y)
    for (let j = Math.floor(y - r); j <= y + r; j++)
      for (let i = Math.floor(x - r); i <= x + r; i++) {
        if (i < 0 || j < 0 || i >= size || j >= size || Math.hypot(i - x, j - y) > r || (upper && depth(i, j) > least)) continue
        sum += p.data[j * size + i]
        n++
      }
    return n ? sum / n : 0
  }
  /** What the plane shows around the seeds, and all that hangs together with it, inside a part of the face. */
  const pieces = (from: Plane, inside: (x: number, y: number) => boolean, seeds: readonly (readonly [number, number])[], r: number): Plane | null => {
    const part = plane(size, size)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (from.data[y * size + x] > 0.02 && inside(x, y)) part.data[y * size + x] = from.data[y * size + x]
    const { labels } = components(part, 0.35)
    const wanted = new Set<number>()
    for (const [x, y] of seeds) for (let j = Math.floor(y - r); j <= y + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) if (i >= 0 && j >= 0 && i < size && j < size && part.data[j * size + i] > 0.35) wanted.add(labels[j * size + i])
    if (!wanted.size) return null
    // soft edges belong to the piece beside them
    const near = morph({ width: size, height: size, data: Float32Array.from(labels, (l, i) => (part.data[i] > 0.35 && wanted.has(l) ? 1 : 0)) }, Math.max(2, size / 200))
    return { width: size, height: size, data: part.data.map((v, i) => v * near.data[i]) }
  }

  const things = { width: size, height: size, data: classes.other.data.map((v, i) => Math.min(1, v + classes.clothes.data[i])) }
  const mouth = at(MOUTH)
  const masked = around(things, mouth, 0.16 * tall) > MASKED && around(things, nose, 0.05 * tall) > 0.3
  const border = depth(...nose) * 0.6
  const mask = masked ? pieces(things, (x, y) => depth(x, y) > border && depth(x, y) < 1.25 && aside(x, y) < 1.1 * tall, [mouth, nose], 0.16 * tall) : null

  const free = mask ? { ...classes.other, data: classes.other.data.map((v, i) => v * (1 - Math.min(1, mask.data[i] * 2))) } : classes.other
  // the upper corners of a mask reach the eyes, but not above them
  const framed = eyes.map((eye) => around(free, eye, 0.42 * apart, true))
  const worn = Math.max(...framed) > FRAMED && Math.min(...framed) > FRAMED * 0.3
  /** What the network half sees around the eyes, if it is a fine line across the nose that goes on below or above both of them. */
  const halfSeen = (): Plane | null => {
    const weak = { ...free, data: free.data.map((v) => Math.min(1, Math.max(0, v - FLOOR) * FAINT)) }
    const line = pieces(weak, (x, y) => depth(x, y) > -0.4 && depth(x, y) < 0.55 && aside(x, y) < 1.3 * apart, [bridge], 0.25 * apart)
    if (!line) return null
    let [right, left, cells] = [0, 0, 0]
    line.data.forEach((v, i) => {
      if (v <= 0.35) return
      const at = across(i % size, Math.floor(i / size))
      right = Math.max(right, at)
      left = Math.max(left, -at)
      cells++
    })
    return Math.min(right, left) > ACROSS * apart && cells < FINE * apart * apart ? weak : null
  }
  const seen = worn ? free : mask ? null : halfSeen()
  const glasses = seen && pieces(seen, (x, y) => depth(x, y) > -0.55 && depth(x, y) < 0.62 && aside(x, y) < 1.6 * apart, eyes, 0.5 * apart)

  let dark = false
  if (glasses) {
    const rgb = [0, 0, 0]
    const light = (ids: number[], free: boolean) => {
      const list = ids.map(at).filter(([x, y]) => samplePlane(glasses, x, y) > 0.5 !== free && (free ? samplePlane(classes.faceSkin, x, y) > 0.5 : true)).map(([x, y]) => (sampleLinear(image, x, y, rgb), luminance(rgb[0], rgb[1], rgb[2])))
      return list.length ? list.sort((a, b) => a - b)[list.length >> 1] : null
    }
    const [behind, beside] = [light(BEHIND, false), light(BESIDE, true)]
    dark = behind !== null && beside !== null && behind < DARK * beside
  }
  return { glasses, mask, dark, fine: !worn && !!glasses, unit: tall / TALL }
}

/** The face as far as it can be seen: what a mask or dark glasses hide is taken to be at rest, whatever the network guesses. */
export function visibleFace(face: FaceResult, { mask, dark }: Covers): FaceResult {
  if (!mask && !dark) return face
  const hidden = (unit: string) => (mask && /^(jaw|mouth|cheek|nose|tongue)/.test(unit)) || (dark && /^eye/.test(unit))
  return { ...face, expression: Object.fromEntries(Object.entries(face.expression).filter(([unit]) => !hidden(unit))) as Expression }
}

/** The light hem of a mask shines on the skin beside it, so many millimetres further than glasses do. */
const HEMMED = 3

/**
 * How much something covers each pixel of the detail image, so many millimetres beyond the edge of the thing: its outline
 * is not exact, and its blur is no skin either. The shadow that it throws is, and belongs to the light of the photo.
 */
export function coverOn({ glasses, mask, unit }: Covers, { head: { crop, size }, detail }: { head: Pick<View, 'crop' | 'size'>; detail: Omit<Detail, 'image'> }, beyond = 2.2): Cover | null {
  if (!glasses && !mask) return null
  const both = plane(size, size)
  for (const [thing, reach] of [[glasses, beyond], [mask, beyond && beyond + HEMMED]] as const) {
    if (!thing) continue
    const sure = { ...thing, data: thing.data.map((v) => smoothstep(0.15, 0.5, v)) }
    const soft = reach > 0 ? gaussianBlur(morph(sure, Math.max(1, unit * reach)), Math.max(0.7, unit * reach * 0.4)) : sure
    for (let i = 0; i < both.data.length; i++) both.data[i] = Math.max(both.data[i], soft.data[i])
  }
  const k = size / (2 * crop.half)
  return (x, y) => {
    const [u, v] = [(x / detail.scale + detail.x - crop.cx + crop.half) * k, (y / detail.scale + detail.y - crop.cy + crop.half) * k]
    return u < 0 || v < 0 || u > size || v > size ? 0 : samplePlane(both, u, v)
  }
}

/** Millimetres around a thing whose relief it changes, and share of the distance between the eyes that a lens reaches from its eye. */
const BLURRED = 3.5
const LENS = 0.6

/** The corners of the outline around some points, in order. */
function outlineOf(points: [number, number][]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: [number, number][]) => {
    const out: [number, number][] = []
    for (const p of list) {
      while (out.length > 1 && (out[out.length - 1][0] - out[out.length - 2][0]) * (p[1] - out[out.length - 2][1]) - (out[out.length - 1][1] - out[out.length - 2][1]) * (p[0] - out[out.length - 2][0]) <= 0) out.pop()
      out.push(p)
    }
    return out.slice(0, -1)
  }
  return [...half(sorted), ...half(sorted.reverse())]
}

/**
 * Where the relief of a view is that of glasses or of a mask and not of the skin, whole lenses included, also clear ones. A surface
 * that ran on from the cheek over a lens to the nose would press the nose flat. Null when nothing lies over the face.
 */
export function reliefOver(covers: Covers, head: Pick<View, 'crop' | 'size'>, face: FaceResult | null, view: Pick<View, 'crop' | 'size'>): Plane | null {
  let { glasses } = covers
  if (glasses && face) {
    const { size, crop } = head
    const k = size / (2 * crop.half)
    const eyes = EYES.map(([a, b]) => [0, 1].map((c) => ((face.points[a * 3 + c] + face.points[b * 3 + c]) / 2 - (c ? crop.cy : crop.cx) + crop.half) * k))
    // a face that looks aside has its eyes closer to each other than they are
    const reach = LENS * Math.max(Math.hypot(eyes[0][0] - eyes[1][0], eyes[0][1] - eyes[1][1]), 0.6 * covers.unit * TALL)
    const rims: [number, number][][] = [[], []]
    for (let i = 0; i < glasses.data.length; i++) {
      if (glasses.data[i] < 0.35) continue
      const [x, y] = [i % size, Math.floor(i / size)]
      const [r, l] = eyes.map((eye) => Math.hypot(x - eye[0], y - eye[1]))
      if (Math.min(r, l) < reach) rims[r < l ? 0 : 1].push([x + 0.5, y + 0.5])
    }
    const filled = { ...glasses, data: glasses.data.slice() }
    for (const rim of rims) {
      const corners = outlineOf(rim)
      rasterTriangles(corners.flat(), 2, corners.slice(2).flatMap((_, i) => [0, i + 1, i + 2]), size, size, (i) => (filled.data[i] = 1))
    }
    glasses = filled
  }
  const over = coverOn({ ...covers, glasses }, { head, detail: { x: 0, y: 0, scale: 1 } }, BLURRED)
  if (!over) return null
  const out = plane(view.size, view.size)
  const step = (2 * view.crop.half) / view.size
  for (let y = 0; y < view.size; y++) for (let x = 0; x < view.size; x++) out.data[y * view.size + x] = over(view.crop.cx - view.crop.half + (x + 0.5) * step, view.crop.cy - view.crop.half + (y + 0.5) * step)
  return out
}

/** Glasses and the hair around them, at each pixel of the detail image. Null without glasses. */
export function eyewearOn({ glasses }: Covers, { head: { crop, size, classes }, detail }: { head: View; detail: Omit<Detail, 'image'> }): ((x: number, y: number, out: { glasses: number; hair: number }) => void) | null {
  if (!glasses) return null
  const k = size / (2 * crop.half)
  return (x, y, out) => {
    const [u, v] = [(x / detail.scale + detail.x - crop.cx + crop.half) * k, (y / detail.scale + detail.y - crop.cy + crop.half) * k]
    const inside = u >= 0 && v >= 0 && u <= size && v <= size
    out.glasses = inside ? samplePlane(glasses, u, v) : 0
    out.hair = inside ? samplePlane(classes.hair, u, v) : 0
  }
}

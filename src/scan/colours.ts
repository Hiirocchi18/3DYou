/** Colours of eyes, lips and brows, freed from the light of the photo. */
import type { Scan } from '@/avatar/types'
import { luminance } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { least, shade } from '@/bake/light'
import type { Shot } from '@/bake/shot'
import { PUPIL } from '@/body/eyes'
import { OPENINGS } from '@/fit/skin'
import type { Detail, FaceResult } from '@/photo/types'
import { unmixEye, type EyeParts } from './unmix'

/** Colour of the white of an eye. It hardly differs between people. */
const WHITE: Vec3 = [0.56, 0.52, 0.49]
/** Eyes that are too small in the photo get a middle brown. */
const IRIS: Vec3 = [0.105, 0.047, 0.02]
/** Radius of an iris in pixels below which its colour is a guess, and from which it is certain. */
const BLURRED = 1.6
const SHARP = 3.6
/** Colour of enamel, and how much of it a mouth shows to be measured, as a share of the face's width. */
const ENAMEL: Vec3 = [0.6, 0.53, 0.43]
const PARTED = 0.035
/** Light on teeth, and on eyes apart from the shade of the lids, when the photo does not show enough of them. */
const HALF: Vec3 = [0.55, 0.52, 0.5]
const OPEN: Vec3 = [0.52, 0.46, 0.42]

/** Centre of an iris, the two points at its sides, and the opening between the lids: the right eye, then the left. */
const EYES = [
  { centre: 468, sides: [469, 471], opening: OPENINGS[0] },
  { centre: 473, sides: [474, 476], opening: OPENINGS[1] },
]
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
const BROWS = [
  [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
]

type Ring = [number, number][]

export interface FaceColours {
  eyes: Scan['eyes']
  /** Light on the left and the right eye, and on the inside of the mouth, against the light on skin. */
  shade: { eyes: [Vec3, Vec3]; mouth: Vec3 }
  /** What shines on the left and the right eye. Undefined where the photo is too small to tell. */
  glints: [EyeParts['glint'] | undefined, EyeParts['glint'] | undefined]
  lips: Vec3 | null
  brows: Vec3 | null
  /** Radius of the irises in pixels of the detail image. */
  sharpness: number
}

const inside = (ring: Ring, x: number, y: number) => {
  let odd = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i]
    const [bx, by] = ring[j]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd
  }
  return odd
}

const areaOf = (ring: Ring) => Math.abs(ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y, 0)) / 2

/** Larger or smaller around its middle. */
function scaled(ring: Ring, k: number): Ring {
  const x = ring.reduce((sum, p) => sum + p[0], 0) / ring.length
  const y = ring.reduce((sum, p) => sum + p[1], 0) / ring.length
  return ring.map((p) => [x + (p[0] - x) * k, y + (p[1] - y) * k])
}

/** Mean of the colours whose brightness lies between two shares of the sorted list. */
function between(colours: Vec3[], from: number, to: number): Vec3 | null {
  if (colours.length < 3) return null
  const sorted = [...colours].sort((a, b) => luminance(...a) - luminance(...b))
  const part = sorted.slice(Math.floor(from * sorted.length), Math.max(Math.floor(from * sorted.length) + 1, Math.ceil(to * sorted.length)))
  return [0, 1, 2].map((c) => part.reduce((sum, rgb) => sum + rgb[c], 0) / part.length) as Vec3
}

/** Keeps an iris within the narrow range of hues that irises have, from brown over green to blue. Dark ones are brown. */
function natural([red, green, blue]: Vec3): Vec3 {
  const cool = smoothstep(0.5, 0.85, blue / Math.max(1e-4, red)) * smoothstep(0.04, 0.085, luminance(red, green, blue))
  const g = Math.max(1e-4, green)
  const warmth = clamp(red / g, lerp(1.65, 0.5, cool), lerp(2.4, 1.1, cool))
  const depth = clamp(blue / g, lerp(0.28, 0.6, cool), lerp(0.5, 1.45, cool))
  const level = clamp(luminance(red, green, blue), lerp(0.014, 0.04, cool), lerp(0.085, 0.17, cool))
  const k = level / luminance(warmth, 1, depth)
  return [warmth * k, k, depth * k]
}

const mix = (a: Vec3, b: Vec3, t: number) => a.map((v, c) => v + (b[c] - v) * t) as Vec3

export function faceColours(face: FaceResult, detail: Detail, shot: Shot, light: Float32Array): FaceColours {
  const at = (id: number): [number, number] => [(face.points[id * 3] - detail.x) * detail.scale, (face.points[id * 3 + 1] - detail.y) * detail.scale]
  const each = (ring: Ring, visit: (rgb: Vec3, x: number, y: number) => void) => {
    const xs = ring.map((p) => p[0])
    const ys = ring.map((p) => p[1])
    const rgb = [0, 0, 0]
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(detail.image.height - 1, Math.max(...ys)); y++)
      for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(detail.image.width - 1, Math.max(...xs)); x++) {
        if (!inside(ring, x + 0.5, y + 0.5)) continue
        shot.color(x + 0.5, y + 0.5, rgb)
        visit([rgb[0], rgb[1], rgb[2]], x + 0.5, y + 0.5)
      }
  }
  const normal = new Float64Array(3)
  const lit = [1, 1, 1]
  const weakest = least(light)
  /** Own colour of a place on the skin. */
  const own = (rgb: Vec3, x: number, y: number): Vec3 => {
    if (!shot.normal(x, y, normal)) normal.set([0, 0, 1])
    shade(light, normal[0], normal[1], normal[2], lit)
    return rgb.map((v, c) => v / Math.max(weakest, lit[c])) as Vec3
  }

  shade(light, 0, 0, 1, lit)
  const lamp = lit.map((l) => Math.max(weakest, l)) as Vec3
  const usual = lamp.map((l, c) => l * OPEN[c] * WHITE[c]) as Vec3
  const times = (rgb: Vec3, k: number) => rgb.map((v, c) => v * k * lamp[c] * OPEN[c]) as Vec3
  // eyes: both together, unless the head hides one of them
  const places = EYES.map(({ centre, sides, opening }) => {
    const [a, b] = sides.map(at)
    return { opening: opening.map(at), iris: at(centre), radius: Math.hypot(a[0] - b[0], a[1] - b[1]) / 2 }
  })
  const areas = places.map((e) => areaOf(e.opening))
  const rgb = [0, 0, 0]
  const looked = places.map((place, k) => {
    if (areas[k] < 0.5 * Math.max(...areas) || place.radius < BLURRED) return null
    const parts = unmixEye((x, y) => [...(shot.color(x, y, rgb), rgb)] as Vec3, place, { white: usual, iris: times(IRIS, 1), pupil: times([1, 1, 1], 0.004) })
    return { ...parts, weight: areas[k] / (0.1 + parts.error) }
  })
  const seen = looked.flatMap((e) => e ?? [])
  const total = seen.reduce((sum, e) => sum + e.weight, 0)
  const mean = (part: 'white' | 'iris', usually: Vec3) => (total ? ([0, 1, 2].map((c) => seen.reduce((sum, e) => sum + e.weight * e[part][c], 0) / total) as Vec3) : usually)
  const radius = Math.max(...places.map((e) => e.radius))
  const known = smoothstep(BLURRED, SHARP, radius)
  // how much of the light gets to an eye; the skin around tints it, but part of that hue is only mixed in by the blur
  const lightOn = (white: Vec3) => lamp.map((l, c) => {
    const level = clamp(luminance(...white) / luminance(...(lamp.map((v, i) => v * WHITE[i]) as Vec3)), 0.12, 1.1)
    const hue = white[c] / (l * WHITE[c]) / Math.max(1e-4, luminance(...(white.map((v, i) => v / (lamp[i] * WHITE[i])) as Vec3)))
    return lerp(OPEN[c], level * clamp(hue, 0.6, 1.6) ** 0.8, known)
  }) as Vec3
  const both = mean('white', usual)
  const onBoth = lightOn(both)
  // the nose can keep the light from one of them, if they are large enough to see the difference
  const onEyes = [1, 0].map((k) => (looked[k] ? lightOn(mix(both, looked[k].white, smoothstep(1.2 * BLURRED, 1.5 * SHARP, places[k].radius))) : onBoth)) as [Vec3, Vec3]
  const glints = [1, 0].map((k) => (looked[k] && places[k].radius > 1.3 * BLURRED ? looked[k].glint : undefined)) as FaceColours['glints']
  const iris = mix(IRIS, natural(mean('iris', times(IRIS, 1)).map((v, c) => v / (lamp[c] * onBoth[c])) as Vec3), known)
  const rim = iris.map((v) => Math.max(0.002, v * 0.45)) as Vec3
  // both pupils are always equally wide
  const pupil = total ? seen.reduce((sum, e) => sum + e.weight * e.aperture, 0) / total : PUPIL
  // next to the skin above, light lashes are half as bright, and dense dark ones next to black
  const dark = total ? seen.reduce((sum, e) => sum + (e.weight * luminance(...e.lashes)) / Math.max(1e-4, luminance(...e.above)), 0) / total : 0.27
  const lashes = lerp(0.5, clamp((0.45 - dark) / 0.35, 0, 1), known)

  // teeth, or the dark between them: what most of the opening of the mouth shows
  const opening = OPENINGS[2].map(at)
  const width = Math.hypot(at(234)[0] - at(454)[0], at(234)[1] - at(454)[1])
  const within: Vec3[] = []
  if (Math.hypot(at(13)[0] - at(14)[0], at(13)[1] - at(14)[1]) > PARTED * width) each(scaled(opening, 0.8), (rgb) => within.push(rgb))
  const seenTeeth = between(within, 0.4, 0.8)
  const inMouth = seenTeeth ? (seenTeeth.map((v, c) => clamp(v / (ENAMEL[c] * lamp[c]), 0.03, 1.1)) as Vec3) : ([...HALF] as Vec3)

  const lips: Vec3[] = []
  const outer = LIPS.map(at)
  const mouth = scaled(OPENINGS[2].map(at), 1.12)
  each(scaled(outer, 0.92), (rgb, x, y) => {
    if (!inside(mouth, x, y)) lips.push(own(rgb, x, y))
  })
  const brows: Vec3[] = []
  for (const ring of BROWS) each(ring.map(at), (rgb, x, y) => brows.push(own(rgb, x, y)))

  return { eyes: { iris, rim, white: [...WHITE], lashes, pupil }, shade: { eyes: onEyes, mouth: inMouth }, glints, lips: between(lips, 0.2, 0.8), brows: between(brows, 0.02, 0.3), sharpness: radius }
}

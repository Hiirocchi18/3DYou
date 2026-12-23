/** Colours of eyes, lips and brows, freed from the light of the photo. */
import type { Scan } from '@/avatar/types'
import { luminance } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { shade } from '@/bake/light'
import type { Shot } from '@/bake/shot'
import { OPENINGS } from '@/fit/skin'
import type { Detail, FaceResult } from '@/photo/types'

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
/** Light on eyes and teeth when the photo does not show enough of them. */
const HALF: Vec3 = [0.55, 0.52, 0.5]

/** Centre of an iris, the two points at its sides, and the opening between the lids. */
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
  shade: { eyes: Vec3; mouth: Vec3 }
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

/** JPEG keeps colours at half the resolution, so a small spot loses its own to the surroundings. */
function vivid(rgb: Vec3, radius: number): Vec3 {
  const grey = luminance(...rgb)
  const k = 1 + 0.45 * (1 - smoothstep(3, 9, radius))
  return rgb.map((v) => Math.max(0, grey + (v - grey) * k)) as Vec3
}

/** Keeps an iris as light as irises are, and a brown one within the narrow range of their hue. */
function natural(rgb: Vec3, isCool: boolean): Vec3 {
  const grey = Math.max(1e-4, luminance(...rgb))
  const level = clamp(grey, 0.018, isCool ? 0.15 : 0.085)
  const brown = luminance(...IRIS)
  return rgb.map((v, c) => level * (isCool ? v / grey : (v / grey + IRIS[c] / brown) / 2)) as Vec3
}

/** The few colours that come closest to white: their weakest channel is the strongest. */
function whitest(colours: Vec3[]): Vec3 | null {
  if (colours.length < 6) return null
  const sorted = [...colours].sort((a, b) => Math.min(...b) - Math.min(...a))
  const part = sorted.slice(1, 1 + Math.max(3, Math.round(colours.length * 0.08)))
  return [0, 1, 2].map((c) => part.reduce((sum, rgb) => sum + rgb[c], 0) / part.length) as Vec3
}

/** Distance of a point to the nearest edge of a ring. */
function edgeDistance(ring: Ring, x: number, y: number): number {
  let least = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j]
    const [dx, dy] = [ring[i][0] - ax, ring[i][1] - ay]
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1)
    least = Math.min(least, Math.hypot(x - ax - t * dx, y - ay - t * dy))
  }
  return least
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
  /** Own colour of a place on the skin. */
  const own = (rgb: Vec3, x: number, y: number): Vec3 => {
    if (!shot.normal(x, y, normal)) normal.set([0, 0, 1])
    shade(light, normal[0], normal[1], normal[2], lit)
    return rgb.map((v, c) => v / Math.max(0.25, lit[c])) as Vec3
  }

  // eyes: both together, unless the head hides one of them
  const irises: { rgb: Vec3; weight: number }[] = []
  const rims: Vec3[] = []
  const whites: Vec3[] = []
  const lids: Vec3[] = []
  const rings = EYES.map((e) => e.opening.map(at))
  const widest = Math.max(...rings.map(areaOf))
  let radius = 0
  EYES.forEach(({ centre, sides }, k) => {
    if (areaOf(rings[k]) < 0.5 * widest) return
    const [cx, cy] = at(centre)
    const [a, b] = sides.map(at)
    const r = Math.hypot(a[0] - b[0], a[1] - b[1]) / 2
    radius = Math.max(radius, r)
    each(scaled(rings[k], 1.7), (rgb, x, y) => {
      const d = Math.hypot(x - cx, y - cy) / r
      const depth = edgeDistance(rings[k], x, y) * (inside(rings[k], x, y) ? 1 : -1)
      if (depth < -0.8) return lids.push(rgb)
      if (d > 0.95 && depth > -0.4) whites.push(rgb)
      // lamps and sky are mirrored in the upper half, where the lid throws its shadow as well
      if (depth <= 0 || y < cy - 0.12 * r) return
      if (d > 0.35 && d < 0.84) irises.push({ rgb, weight: 0.02 + smoothstep(0.4, 1.7, depth) })
      else if (d > 0.88 && d < 1.04) rims.push(rgb)
    })
  })
  shade(light, 0, 0, 1, lit)
  const lamp = lit.map((l) => Math.max(0.3, l)) as Vec3
  // The white tells the colour of the light best. In small eyes it is mixed with the skin around, which shows as red.
  const seenWhite = whitest(whites)
  const redness = (rgb: ArrayLike<number>) => Math.log((rgb[0] + 1e-4) / (rgb[2] + 1e-4))
  const usual = lamp.map((l, c) => l * WHITE[c]) as Vec3
  const skin = between(lids, 0.4, 0.9)
  const pure = seenWhite && skin ? smoothstep(0.45, 0.85, (redness(skin) - redness(seenWhite)) / Math.max(0.15, redness(skin) - redness(usual))) : 0
  const known = smoothstep(BLURRED, SHARP, radius)
  const seenLevel = seenWhite ? luminance(...seenWhite) / luminance(...usual) : 0
  const level = seenWhite ? HALF[1] + (clamp(seenLevel, 0.08, 1.1) - HALF[1]) * known : HALF[1]
  const onEyes = HALF.map((h, c) => {
    const plain = h / HALF[1]
    return level * (seenWhite ? plain + (seenWhite[c] / usual[c] / seenLevel - plain) * known * pure : plain)
  }) as Vec3
  const freed = (rgb: Vec3) => rgb.map((v, c) => v / (lamp[c] * onEyes[c])) as Vec3
  const ring = irises.map(({ rgb, weight }) => ({ rgb: freed(rgb), weight }))
  const middle = ring.map(({ rgb }) => luminance(...rgb)).sort((a, b) => a - b)[ring.length >> 1]
  let [cool, all] = [0, 0]
  const sums = [[0, 0, 0, 0], [0, 0, 0, 0]]
  for (const { rgb, weight } of ring) {
    // reflexes and the black of the pupil are no colour of the iris
    const brightness = luminance(...rgb) / middle
    const w = weight * smoothstep(0.2, 0.6, brightness) * (1 - smoothstep(1.7, 3, brightness))
    const ratio = rgb[2] / Math.max(1e-4, rgb[0])
    const blue = smoothstep(0.62, 0.95, ratio)
    cool += w * blue
    all += w
    // the bluest have mixed the least with what lies around
    for (const [k, share] of [w * smoothstep(0.75, 1.3, ratio), w * (1 - blue)].entries()) {
      for (let c = 0; c < 3; c++) sums[k][c] += rgb[c] * share
      sums[k][3] += share
    }
  }
  // lids and lashes make the edge of blue eyes brown, and the sky that of brown eyes blue: the larger part decides
  const isCool = cool > 0.45 * all
  const part = sums[isCool ? 0 : 1]
  const iris = part[3] > 0 ? mix(IRIS, natural(vivid(part.slice(0, 3).map((v) => v / part[3]) as Vec3, radius), isCool), known) : IRIS
  const darkest = iris.map((v) => v * 0.5) as Vec3
  const seenRim = between(rims, 0.1, 0.5)
  const rim = (seenRim ? mix(darkest, mix(darkest, freed(seenRim), 0.5), known) : darkest).map((v, c) => clamp(v, 0.002, iris[c] * 0.7)) as Vec3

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

  return { eyes: { iris, rim, white: [...WHITE] }, shade: { eyes: onEyes, mouth: inMouth }, lips: between(lips, 0.2, 0.8), brows: between(brows, 0.02, 0.3), sharpness: radius }
}

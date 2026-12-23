/** Colours of eyes, lips and brows, freed from the light of the photo. */
import type { Scan } from '@/avatar/types'
import { luminance } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { shade } from '@/bake/light'
import type { Shot } from '@/bake/shot'
import { OPENINGS } from '@/fit/skin'
import type { Detail, FaceResult } from '@/photo/types'

/** Colour of the white of an eye. It hardly differs between people, which makes it a reference for the light. */
const WHITE: Vec3 = [0.56, 0.52, 0.49]
/** Eyes that are too small in the photo get a middle brown. */
const IRIS: Vec3 = [0.105, 0.047, 0.02]
const RIM: Vec3 = [0.023, 0.01, 0.005]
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
  const irises: Vec3[] = []
  const rims: Vec3[] = []
  const whites: Vec3[] = []
  const rings = EYES.map((e) => e.opening.map(at))
  const widest = Math.max(...rings.map(areaOf))
  let radius = 0
  EYES.forEach(({ centre, sides }, k) => {
    if (areaOf(rings[k]) < 0.5 * widest) return
    const [cx, cy] = at(centre)
    const [a, b] = sides.map(at)
    const r = Math.hypot(a[0] - b[0], a[1] - b[1]) / 2
    radius = Math.max(radius, r)
    each(scaled(rings[k], 0.86), (rgb, x, y) => {
      const d = Math.hypot(x - cx, y - cy) / r
      // the upper lid throws a shadow on the iris below it
      if (d > 0.42 && d < 0.82 && y > cy - 0.35 * r) irises.push(rgb)
      else if (d > 0.88 && d < 1.04 && y > cy - 0.35 * r) rims.push(rgb)
      else if (d > 1.25) whites.push(rgb)
    })
  })
  const sure = smoothstep(BLURRED, SHARP, radius)
  const seenWhite = between(whites, 0.6, 0.92)
  shade(light, 0, 0, 1, lit)
  // lids keep about a quarter of the light away from the eyes
  const plain = lit.map((l) => 1.3 / Math.max(0.3, l)) as Vec3
  const gain = seenWhite ? mix(plain, WHITE.map((w, c) => Math.min(3, w / Math.max(0.02, seenWhite[c]))) as Vec3, sure) : plain
  const clean = (rgb: Vec3 | null, usual: Vec3): Vec3 => (rgb ? mix(usual, rgb.map((v, c) => Math.min(0.6, Math.max(0.004, v * gain[c]))) as Vec3, sure) : usual)
  const iris = clean(between(irises, 0.25, 0.75), IRIS)
  const darkest = iris.map((v) => v * 0.55) as Vec3
  const rim = mix(clean(between(rims, 0.1, 0.5), RIM), darkest, 0.5).map((v, c) => Math.min(v, iris[c] * 0.8)) as Vec3
  /** How much of the light arrives at something of a known colour. */
  const shadeOf = (seen: Vec3 | null, color: Vec3): Vec3 => (seen ? (seen.map((v, c) => Math.min(1.1, Math.max(0.03, v / (color[c] * Math.max(0.3, lit[c]))))) as Vec3) : [...HALF])
  const onEyes = mix(HALF, shadeOf(seenWhite, WHITE), sure)

  // teeth, or the dark between them: what the opening of the mouth shows at its brightest
  const opening = OPENINGS[2].map(at)
  const width = Math.hypot(at(234)[0] - at(454)[0], at(234)[1] - at(454)[1])
  const within: Vec3[] = []
  if (Math.hypot(at(13)[0] - at(14)[0], at(13)[1] - at(14)[1]) > PARTED * width) each(scaled(opening, 0.8), (rgb) => within.push(rgb))
  const inMouth = shadeOf(between(within, 0.7, 0.95), ENAMEL)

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

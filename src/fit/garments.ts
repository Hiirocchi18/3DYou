/**
 * Which clothes a person wears. The networks only say "cloth"; here it is divided into a top, a bottom, shoes,
 * a dress and what is worn on the legs below a skirt. Each spreads from where it must be (chest, shins, soles) through the picture and stops at
 * edges, helped by the colours it has at its starting place (random walks with priors, Grady 2006).
 */
import type { GarmentSlot, ScanGarment } from '@/avatar/types'
import { guidedFilter, plane, resizePlane, rgba, srgbToLinear, linearToLab, type Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import type { View } from '@/photo/types'
import { cluster } from '@/bake/light'
import { TRUNK } from './shell'
import { MATERIALS } from './surface'

export interface FoundGarment extends Pick<ScanGarment, 'id' | 'label' | 'slot' | 'layer'> {
  /** Share of each pixel of the body view that shows this garment, 0 to 1. */
  share: Plane
}

export interface GarmentInput {
  view: View
  /** Outline of the person in the view. */
  mask: Plane
  materials: Uint8Array
  /** Camera for the pixels of the view. */
  camera: PhotoCamera
  /** Everything that can hide clothes: skin first, then the clothes layer. */
  points: Float32Array
  triangles: Uint32Array
  /** Number of the first triangle of the clothes layer. */
  first: number
  /** Part and height at rest (metres) per triangle of the clothes layer. */
  partOf: Uint8Array
  height: Float32Array
  crotch: number
}

export interface GarmentMap {
  garments: FoundGarment[]
  /** Number of the garment that hangs across both legs, as skirts and dresses do, or -1. */
  skirt: number
  /** Its lowest point at rest, in metres. */
  hem: number
}

const [CLOTHES, OTHER] = [MATERIALS.indexOf('clothes'), MATERIALS.indexOf('other')]
const TOP = 0
const BOTTOM = 1
const SHOES = 2
/** Tights, leggings and trousers under a skirt. */
const LEGS = 3
/** An open shirt or jacket over another top. */
const OUTER = 4
const COLOURS = 14
/** How far below the crotch cloth has to hang across the legs to need a shape of its own, and to be a dress (metres). */
const HANGS = 0.05
const DRESS = 0.09
/** Metres above and below the hem within which the picture decides what is skirt and what is worn below. */
const BORDER = 0.03

type Piece = 'top' | 'bottom' | 'shoes' | 'dress' | 'legs' | 'outer'

export const SLOTS: Record<Piece, { label: string; slot: GarmentSlot; layer: number }> = {
  legs: { label: 'Legwear from the photo', slot: 'socks', layer: 0 },
  shoes: { label: 'Shoes from the photo', slot: 'shoes', layer: 1 },
  bottom: { label: 'Bottom from the photo', slot: 'bottom', layer: 2 },
  top: { label: 'Top from the photo', slot: 'top', layer: 3 },
  dress: { label: 'Dress from the photo', slot: 'dress', layer: 3 },
  outer: { label: 'Open shirt from the photo', slot: 'outer', layer: 4 },
}

export function findGarments({ view, mask, materials, camera, points, triangles, first, partOf, height, crotch }: GarmentInput): GarmentMap {
  // half the view's resolution is plenty: the borders are refined at the end
  const size = view.size >> 1
  const cam: PhotoCamera = { width: size, height: size, focal: camera.focal / 2, cx: camera.cx / 2, cy: camera.cy / 2 }
  const seen = renderDepth(projectPoints(cam, points), triangles, size, size).triangle
  const count = size * size
  const cloth = new Uint8Array(count)
  const part = new Int8Array(count).fill(-1)
  const high = new Float32Array(count)
  const lab = new Float32Array(count * 3)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const j = y * 2 * view.size + x * 2
      const four = [j, j + 1, j + view.size, j + view.size + 1]
      const m = four.reduce((s, k) => s + (materials[k] === CLOTHES || materials[k] === OTHER ? 1 : 0), 0)
      if (m >= 2 && mask.data[j] > 0.5) cloth[i] = 1
      const t = seen[i] - first
      if (t >= 0) {
        part[i] = partOf[t]
        high[i] = height[t]
      }
      if (!cloth[i]) continue
      const c = [0, 1, 2].map((k) => srgbToLinear(four.reduce((s, q) => s + view.image.data[q * 4 + k], 0) / 1020))
      lab.set(linearToLab(c[0], c[1], c[2]), i * 3)
    }
  const lowest = lowestOf(part, high, cloth, crotch)

  const pixels: number[] = []
  const at = new Int32Array(count).fill(-1)
  for (let i = 0; i < count; i++)
    if (cloth[i]) {
      at[i] = pixels.length
      pixels.push(i)
    }
  const n = pixels.length
  if (n < 200) return { garments: [], skirt: -1, hem: 0 }

  // where each piece must be
  const seed = new Int8Array(n).fill(-1)
  const shin = Math.min(crotch - 0.05, Math.max(0.55, lowest + 0.35 * (crotch - lowest)))
  const chest = crotch + 0.62 * (chestOf(height, partOf) - crotch)
  const have = [0, 0, 0]
  // above a bare waist there is nothing of the trousers, and below it nothing of the top
  const bare = bareWaist(Int8Array.from(cloth, (c) => (c ? TOP : -1)), part, high, crotch, chest)
  const sleeved = sleeves(part, high, cloth)
  pixels.forEach((i, k) => {
    const p = part[i]
    const h = high[i]
    if (bare !== null && (p === TRUNK || p === 3 || p === 4) && Math.abs(h - bare) > 0.015 && h > shin) seed[k] = h > bare ? TOP : BOTTOM
    if (p >= 5 && h < 0.05) seed[k] = SHOES
    else if ((p === 3 || p === 4) && h > Math.max(0.22, lowest) && h < shin) seed[k] = BOTTOM
    else if (sleeved[i] || (p === TRUNK && h > chest)) seed[k] = TOP
    if (seed[k] >= 0) have[seed[k]]++
  })
  const enough = have.map((h) => h > 40)
  for (let k = 0; k < n; k++) if (seed[k] >= 0 && !enough[seed[k]]) seed[k] = -1
  const labels = [TOP, BOTTOM, SHOES].filter((g) => enough[g])
  if (!labels.length) return { garments: [], skirt: -1, hem: 0 }

  // the colours of each piece at its starting place
  const features = new Float32Array(n * 3)
  pixels.forEach((i, k) => {
    features[k * 3] = lab[i * 3] * 0.6
    features[k * 3 + 1] = lab[i * 3 + 1]
    features[k * 3 + 2] = lab[i * 3 + 2]
  })
  const { groups } = cluster(features, n, COLOURS)
  const colours = histograms(groups, seed, 3)
  // a sleeve is no shoe, however much it looks like one
  const likely = (k: number, g: number) => {
    const h = high[pixels[k]]
    const p = part[pixels[k]]
    const place = g === SHOES ? 1 - smoothstep(0.35, 0.55, h) : g === BOTTOM ? 1 - smoothstep(chest - 0.1, chest, h) : smoothstep(0.35, 0.6, h)
    return colours[g][groups[k]] * (0.002 + (sleeved[pixels[k]] ? (g === TOP ? 1 : 0) : p < 0 || p === 1 || p === 2 ? 0.3 : place))
  }
  const best = labels.length === 1 ? new Uint8Array(n).fill(labels[0]) : walk(pixels, at, size, lab, seed, labels, likely)

  // cloth on the lower legs that ends below bare thighs belongs to the shoes: boots, long socks
  if (enough[BOTTOM]) {
    let hips = 0
    const wide = new Uint8Array(size)
    pixels.forEach((i, k) => {
      if (best[k] !== BOTTOM) return
      if (high[i] > crotch - 0.12) hips++
      for (let d = 1; d <= 6; d++) {
        const up = at[i - d * size]
        if (up >= 0 && best[up] === TOP) wide[i % size] = 1
      }
    })
    const under = wide.reduce((a, b) => a + b, 0)
    if (hips < 30 && under < 8) {
      best.forEach((g, k) => {
        if (g === BOTTOM) best[k] = SHOES
      })
      enough[BOTTOM] = false
    }
  }
  tidy(best, pixels, at, size, high)
  const label = new Int8Array(count).fill(-1)
  pixels.forEach((i, k) => (label[i] = best[k]))
  let { hem } = hemOf(view, label, part, high, size, crotch)
  // a short skirt over bare legs ends where its cloth ends
  const lowestHere = lowestOf(part, high, Uint8Array.from(label, (l) => (l === TOP || l === BOTTOM ? 1 : 0)), crotch)
  if (lowestHere > hem - 0.05) hem = Math.min(hem, lowestHere)
  let skirt = crotch - hem > (lowestHere > hem - 0.05 ? HANGS - 0.02 : HANGS)
  let dress = false
  let legwear = false
  // an open coat spans both legs as well, but the trousers show in it up to the crotch
  const coat = skirt ? overTrousers({ best, pixels, size, lab, groups, part, high }, hem, crotch, chest) : null
  if (coat) {
    skirt = false
    hem = crotch
    coat.forEach((g, k) => {
      if (g >= 0) best[k] = g ? BOTTOM : TOP
    })
    tidy(best, pixels, at, size, high)
  }
  if (skirt) {
    // below the hem begins what is worn on the legs. The last centimetres between the two are found in the picture
    const legs = pixels.map((i, k): number => (best[k] > BOTTOM ? -1 : part[i] === 3 || part[i] === 4 ? (high[i] > hem + BORDER ? 0 : high[i] < hem - BORDER ? 1 : 2) : part[i] < 0 ? 2 : 0))
    legwear = legs.filter((g) => g === 1).length > 150
    if (legwear) hem = Math.min(hem, corner(legs, pixels, at, size, groups, (k) => (part[pixels[k]] === 3 || part[pixels[k]] === 4) && high[pixels[k]] > hem - CORNER, high))
    const divided = legwear ? divide(legs, 2, groups, pixels, size, lab) : null
    // a top of another colour above it makes it a skirt
    const above = pixels.map((i, k) => (best[k] > BOTTOM || divided?.[k] === 1 ? -1 : part[i] === 1 || part[i] === 2 || high[i] > chest ? 0 : high[i] >= 0 && high[i] < crotch + 0.03 ? 1 : 2))
    const waist = bareWaist(label, part, high, crotch, chest)
    const upper = waist === null ? divide(above, 0.55, groups, pixels, size, lab) : Int8Array.from(above, (g, k) => (g < 0 ? -1 : part[pixels[k]] !== 1 && part[pixels[k]] !== 2 && high[pixels[k]] < waist ? 1 : 0))
    dress = !upper
    best.forEach((g, k) => {
      if (g > BOTTOM) return
      best[k] = divided?.[k] === 1 ? LEGS : upper?.[k] === 1 ? BOTTOM : TOP
    })
    if (upper) levelWaist(best, pixels, high, part, size)
    if (dress && enough[BOTTOM] && !legwear && crotch - hem < DRESS) dress = false
    tidy(best, pixels, at, size, high)
  }

  // an open shirt that is no darker than the top in it is a garment of its own
  const outer = dress || legwear ? null : openShirt({ best, pixels, size, lab, groups, part, high })
  outer?.forEach((g, k) => {
    if (g === 0) best[k] = OUTER
  })
  // both hang from the shoulders
  if (outer && !best.includes(BOTTOM)) skirt = false

  const names: Piece[] = [...(dress ? (['dress'] as const) : (['top', 'bottom'] as const)), 'shoes', ...(legwear ? (['legs'] as const) : []), ...(outer ? (['outer'] as const) : [])]
  const pieceOf = (g: number) => (g === OUTER ? names.length - 1 : (dress ? [0, 0, 1, 2] : [0, 1, 2, 3])[g])
  const planes = names.map(() => plane(size, size))
  const total = names.map(() => 0)
  pixels.forEach((i, k) => {
    planes[pieceOf(best[k])].data[i] = 1
    total[pieceOf(best[k])]++
  })
  // follow the edges of the picture at full resolution
  const shares = planes.map((p) => resizePlane(p, view.size, view.size))
  refine(view, shares, pixels, size)
  const { clothes, other, bodySkin, faceSkin } = view.classes
  for (let i = 0; i < view.size * view.size; i++) {
    let sum = 0
    for (const s of shares) sum += s.data[i] = Math.max(0, s.data[i])
    const yes = clothes.data[i] + other.data[i]
    // hair and background hide cloth, only skin ends it
    const own = smoothstep(0.35, 0.65, yes / Math.max(0.05, yes + bodySkin.data[i] + faceSkin.data[i]))
    for (const s of shares) s.data[i] = sum > 0.05 ? (s.data[i] / sum) * own : 0
  }
  const garments = names.flatMap((name, g) => (total[g] > 60 ? [{ id: `photo:${name}`, ...SLOTS[name], share: shares[g] }] : []))
  const hanging = garments.findIndex((g) => g.id === `photo:${dress ? 'dress' : best.includes(BOTTOM) ? 'bottom' : 'top'}`)
  return { garments, skirt: skirt ? hanging : -1, hem }
}

/** How far the corner of an open coat may hang below the hem that spans both legs, in metres. */
const CORNER = 0.2

/**
 * One side of a coat often hangs lower than the hem that spans both legs, in front of a knee. What joins the skirt there in
 * colours that the skirt has and the legs have not may be either (2 in `legs`). Returns the lowest height it reaches.
 */
export function corner(legs: number[], pixels: number[], at: Int32Array, size: number, groups: Uint8Array, near: (k: number) => boolean, high: Float32Array): number {
  const [skirt, below] = histograms(groups, Int8Array.from(legs, (g) => (g === 2 ? -1 : g)), 2)
  const seen = new Uint8Array(legs.length)
  const front: number[] = []
  legs.forEach((g, k) => {
    if (g !== 0 && g !== 2) return
    seen[k] = 1
    front.push(k)
  })
  const heights: number[] = []
  for (let q = 0; q < front.length; q++)
    for (const d of [1, -1, size, -size]) {
      const j = at[pixels[front[q]] + d]
      if (j === undefined || j < 0 || seen[j] || legs[j] !== 1 || !near(j) || skirt[groups[j]] < 2 * below[groups[j]]) continue
      seen[j] = 1
      legs[j] = 2
      heights.push(high[pixels[j]])
      front.push(j)
    }
  return heights.length < 60 ? Infinity : heights.sort((a, b) => a - b)[Math.floor(heights.length * 0.03)]
}

/** Share of the width of the trunk in the middle of the chest, where an open shirt shows what is worn in it. */
const MIDDLE = 0.17
/** Share of the sleeves in colours that the middle hardly has: a print also has some of those. How far these are from it, in hue and in lightness alone. */
const FOREIGN = 0.4
const HUE = 10
const PALER = 24
/** How much lighter (Lab x 0.6) the inner one may be. */
const LIGHTER = 4
/** Fewest pixels that tell the colours of each, and the least share of the trunk that the open shirt has to cover beside the arms. */
const TELLING = 200
const FLAPS = 0.04
/** Share of the middle that may have the colours of the sleeves: chains, a collar. */
const STRAY = 0.15

/** Share of the shins in colours that arms and chest hardly have, the least share of those on the thighs, and that of the bands of the thighs that show them. */
const OWN = 0.35
const SHOWS = 0.12
const ALONG = 0.7

/**
 * A long coat worn open over trousers: the colour of the shins goes on beside the coat up to the crotch, which that of tights
 * below a skirt never does. Returns 0 for the coat, 1 for the trousers and -1 for all else, or null.
 */
export function overTrousers({ best, pixels, size, lab, groups, part, high }: Opened, hem: number, crotch: number, chest: number): Int8Array | null {
  const leg = (i: number) => part[i] === 3 || part[i] === 4
  const must = pixels.map((i, k): number => (best[k] > BOTTOM ? -1 : part[i] === 1 || part[i] === 2 || high[i] > chest ? 0 : leg(i) && high[i] < hem - BORDER ? 1 : 2))
  const count = (g: number) => must.reduce((n, m) => n + (m === g ? 1 : 0), 0)
  if (count(0) < TELLING || count(1) < TELLING) return null
  const [above, below] = histograms(groups, Int8Array.from(must, (g) => (g === 2 ? -1 : g)), 2)
  const own = below.map((v, g) => (above[g] < 0.25 * v ? 1 : 0))
  if (below.reduce((sum, v, g) => sum + own[g] * v, 0) < OWN) return null
  const bands = Array.from({ length: 8 }, () => [0, 0])
  pixels.forEach((i, k) => {
    if (must[k] !== 2 || !leg(i) || high[i] < hem || high[i] > crotch - 0.02) return
    const band = bands[Math.min(7, Math.floor(((high[i] - hem) / (crotch - 0.02 - hem)) * 8))]
    band[0]++
    if (own[groups[k]]) band[1]++
  })
  const [all, shown] = [0, 1].map((n) => bands.reduce((sum, band) => sum + band[n], 0))
  if (shown < SHOWS * all || bands.filter(([n, yes]) => yes > 0.5 * SHOWS * n && yes > 2).length < ALONG * bands.length) return null
  const sure = must.map((g, k): number => (g !== 2 || part[pixels[k]] < 0 ? g : above[groups[k]] > 4 * below[groups[k]] ? 0 : leg(pixels[k]) && below[groups[k]] > 4 * above[groups[k]] ? 1 : 2))
  return divide(sure, 1, groups, pixels, size, lab)
}

interface Opened {
  best: ArrayLike<number>
  pixels: number[]
  size: number
  lab: Float32Array
  groups: Uint8Array
  part: Int8Array
  high: Float32Array
}

/**
 * A printed shirt worn open over a plain top: sleeves and sides are of one cloth, the middle of the chest is of another from the
 * neck to the hem. Returns 0 for the open shirt, 1 for the top in it and -1 for all else, or null. The pale shirt in a dark
 * jacket is told apart later, by its light (`bake/inner.ts`).
 */
export function openShirt({ best, pixels, size, lab, groups, part, high }: Opened): Int8Array | null {
  const ends = Array.from({ length: size }, () => [size, -1])
  part.forEach((p, i) => {
    if (p !== TRUNK) return
    const row = ends[Math.floor(i / size)]
    row[0] = Math.min(row[0], i % size)
    row[1] = Math.max(row[1], i % size)
  })
  const must = pixels.map((i, k): number => {
    if (best[k] !== TOP) return -1
    if (part[i] === 1 || part[i] === 2) return 0
    const [left, right] = ends[Math.floor(i / size)]
    return part[i] === TRUNK && Math.abs((i % size) - (left + right) / 2) < MIDDLE * (right - left) ? 1 : 2
  })
  const count = (g: number) => must.reduce((n, m) => n + (m === g ? 1 : 0), 0)
  if (count(0) < TELLING || count(1) < TELLING) return null
  const [sleeve, core] = histograms(groups, Int8Array.from(must, (g) => (g === 2 ? -1 : g)), 2)
  const strange = sleeve.map((v, g) => (core[g] < 0.25 * v ? 1 : 0))
  if (sleeve.reduce((sum, v, g) => sum + strange[g] * v, 0) < FOREIGN) return null
  const mean = (g: number, some: (k: number) => boolean) => {
    const sum = [0, 0, 0, 0]
    must.forEach((m, k) => {
      if (m !== g || !some(k)) return
      sum[3]++
      for (let c = 0; c < 3; c++) sum[c] += lab[pixels[k] * 3 + c]
    })
    return sum.map((v) => v / Math.max(1, sum[3]))
  }
  const [whole, middle, odd] = [mean(0, () => true), mean(1, () => true), mean(0, (k) => strange[groups[k]] > 0)]
  if (middle[0] * 0.6 > whole[0] * 0.6 + LIGHTER) return null
  // other light makes cloth lighter, but gives it hardly another hue
  if (spreadOf(must, 0, pixels, lab, strange, groups) < HUE && Math.hypot(odd[1] - middle[1], odd[2] - middle[2]) < HUE && (odd[0] - middle[0]) * 0.6 < PALER) return null
  // a print on the chest ends above the hem, where the cloth of the sleeves shows again
  const heights = pixels.flatMap((i, k) => (must[k] === 1 ? [high[i]] : []))
  const [low, top] = heights.reduce(([a, b], h) => [Math.min(a, h), Math.max(b, h)], [Infinity, -Infinity])
  const bands = Array.from({ length: 8 }, () => [0, 0])
  pixels.forEach((i, k) => {
    if (must[k] !== 1) return
    const band = bands[Math.min(7, Math.floor(((high[i] - low) / Math.max(1e-6, top - low)) * 8))]
    band[core[groups[k]] > sleeve[groups[k]] ? 1 : 0]++
  })
  if (bands.some(([no, yes], n) => n < 4 && no > yes) || bands.reduce((sum, [no]) => sum + no, 0) > STRAY * count(1)) return null
  // the fitted arm covers a little of the top beside it
  const sure = must.map((g, k): number => (g === 0 && core[groups[k]] > sleeve[groups[k]] ? 2 : g === 1 && sleeve[groups[k]] > core[groups[k]] ? 2 : g))
  const side = divide(sure, 1, groups, pixels, size, lab)
  if (!side) return null
  const trunk = pixels.reduce((n, i, k) => n + (part[i] === TRUNK && best[k] === TOP ? 1 : 0), 0)
  const flaps = pixels.reduce((n, i, k) => n + (part[i] === TRUNK && side[k] === 0 ? 1 : 0), 0)
  return flaps < FLAPS * trunk ? null : side
}

/** How far the colours of some pixels lie from their mean, without lightness: a print has many hues. */
function spreadOf(must: number[], g: number, pixels: number[], lab: Float32Array, some: ArrayLike<number>, groups: Uint8Array): number {
  let [n, a, b, all] = [0, 0, 0, 0]
  must.forEach((m, k) => {
    if (m !== g || !some[groups[k]]) return
    const [x, y] = [lab[pixels[k] * 3 + 1], lab[pixels[k] * 3 + 2]]
    n++
    a += x
    b += y
    all += x * x + y * y
  })
  return n ? Math.sqrt(Math.max(0, all / n - (a / n) ** 2 - (b / n) ** 2)) : 0
}

const alike = (a: Float64Array, b: Float64Array) => a.reduce((s, v, g) => s + Math.sqrt(v * b[g]), 0)

/** A waistband runs level around the body. Where the skirt seems to climb far above it, the top lies in shadow. */
function levelWaist(best: Uint8Array | number[], pixels: number[], high: Float32Array, part: Int8Array, size: number): void {
  const reach = new Float32Array(size).fill(-1)
  best.forEach((g, k) => {
    const i = pixels[k]
    if (g === BOTTOM && part[i] === TRUNK) reach[i % size] = Math.max(reach[i % size], high[i])
  })
  const sorted = [...reach.filter((h) => h > 0)].sort((a, b) => a - b)
  const most = sorted[Math.floor(sorted.length * 0.4)] + 0.025
  best.forEach((g, k) => {
    if (g === BOTTOM && high[pixels[k]] > most) best[k] = TOP
  })
}

/** Height at rest of a bare strip between a short top and a skirt, or null when cloth covers the whole trunk. */
function bareWaist(label: Int8Array, part: Int8Array, high: Float32Array, crotch: number, chest: number): number | null {
  const step = 0.01
  const count = Math.max(0, Math.floor((chest - crotch - 0.03) / step))
  const cloth = new Uint32Array(count)
  const all = new Uint32Array(count)
  part.forEach((p, i) => {
    const k = Math.floor((high[i] - crotch - 0.03) / step)
    if (p !== TRUNK || k < 0 || k >= count) return
    all[k]++
    if (label[i] === TOP || label[i] === BOTTOM) cloth[k]++
  })
  let [from, best, run] = [0, 0, 0]
  for (let k = 0; k < count; k++) {
    run = all[k] > 5 && cloth[k] < 0.45 * all[k] ? run + 1 : 0
    if (run > best) [best, from] = [run, k + 1 - run]
  }
  return best < 2 ? null : crotch + 0.03 + (from + best / 2) * step
}

/**
 * Divides pixels that must be 0 or 1 and those that may be either (2); -1 stays out. Returns null when the colours of
 * both kinds are more alike than `most`, or when one kind is missing.
 */
function divide(must: number[], most: number, groups: Uint8Array, pixels: number[], size: number, lab: Float32Array): Int8Array | null {
  const mine: number[] = []
  must.forEach((g, k) => {
    if (g >= 0) mine.push(k)
  })
  const seed = Int8Array.from(mine, (k) => (must[k] === 2 ? -1 : must[k]))
  if ([0, 1].some((g) => seed.filter((s) => s === g).length < 60)) return null
  const own = Uint8Array.from(mine, (k) => groups[k])
  const [a, b] = histograms(own, seed, 2)
  if (alike(a, b) > most) return null
  const places = mine.map((k) => pixels[k])
  const here = new Int32Array(size * size).fill(-1)
  places.forEach((i, k) => (here[i] = k))
  const side = walk(places, here, size, lab, seed, [0, 1], (k, g) => 0.002 + (g ? b : a)[own[k]])
  const out = new Int8Array(must.length).fill(-1)
  mine.forEach((k, j) => (out[k] = side[j]))
  return out
}

/**
 * Small islands (a red stripe on black trousers below a red top) go to the piece around them. `high` is the height of
 * each pixel at rest: a bit of the top that an arm cuts off is still the top, as long as it lies no lower than the rest.
 */
export function tidy(best: Uint8Array, pixels: number[], at: Int32Array, size: number, high: Float32Array): void {
  const n = pixels.length
  const total = [0, 0, 0, 0]
  for (let k = 0; k < n; k++) total[best[k]]++
  const heights = pixels.flatMap((i, k) => (best[k] === TOP && high[i] > 0 ? [high[i]] : [])).sort((a, b) => a - b)
  const hem = heights[Math.floor(heights.length * 0.04)] ?? 0
  const seen = new Uint8Array(n)
  for (let k = 0; k < n; k++) {
    if (seen[k]) continue
    const own = best[k]
    const island = [k]
    const beside = [0, 0, 0, 0]
    seen[k] = 1
    for (let q = 0; q < island.length; q++)
      for (const d of [1, -1, size, -size]) {
        const j = at[pixels[island[q]] + d]
        if (j === undefined || j < 0) continue
        if (best[j] !== own) beside[best[j]]++
        else if (!seen[j]) {
          seen[j] = 1
          island.push(j)
        }
      }
    const most = beside.indexOf(Math.max(...beside))
    const cutOff = own === TOP && island.length > 30 && island.filter((j) => high[pixels[j]] > 0 && high[pixels[j]] < hem - 0.02).length < 0.1 * island.length
    if (beside[most] > 0 && !cutOff && island.length < 0.12 * total[own]) for (const j of island) best[j] = most
  }
}

/** Guided filter on the part of the view that has clothes. */
function refine(view: View, shares: Plane[], pixels: number[], size: number): void {
  let [x0, y0, x1, y1] = [size, size, 0, 0]
  for (const i of pixels) {
    x0 = Math.min(x0, i % size)
    x1 = Math.max(x1, i % size)
    y0 = Math.min(y0, (i / size) | 0)
    y1 = Math.max(y1, (i / size) | 0)
  }
  ;[x0, y0] = [Math.max(0, x0 * 2 - 24), Math.max(0, y0 * 2 - 24)]
  const width = Math.min(view.size, x1 * 2 + 26) - x0
  const height = Math.min(view.size, y1 * 2 + 26) - y0
  const guide = rgba(width, height)
  const parts = shares.map(() => plane(width, height))
  for (let y = 0; y < height; y++) {
    const o = (y0 + y) * view.size + x0
    guide.data.set(view.image.data.subarray(o * 4, (o + width) * 4), y * width * 4)
    parts.forEach((p, k) => p.data.set(shares[k].data.subarray(o, o + width), y * width))
  }
  guidedFilter(guide, parts, 5, 1e-4)
  for (let y = 0; y < height; y++) parts.forEach((p, k) => shares[k].data.set(p.data.subarray(y * width, (y + 1) * width), (y0 + y) * view.size + x0))
}

/** Height of the shoulders: the top of the trunk without the neck. */
function chestOf(height: Float32Array, partOf: Uint8Array): number {
  let top = 0
  for (let t = 0; t < partOf.length; t++) if (partOf[t] === TRUNK) top = Math.max(top, height[t])
  return top
}

function histograms(groups: Uint8Array, member: Int8Array, pieces: number): Float64Array[] {
  const out = Array.from({ length: pieces }, () => new Float64Array(COLOURS).fill(0.5))
  const total = new Float64Array(pieces).fill(COLOURS * 0.5)
  for (let k = 0; k < member.length; k++)
    if (member[k] >= 0) {
      out[member[k]][groups[k]]++
      total[member[k]]++
    }
  return out.map((h, g) => h.map((v) => v / total[g]))
}

/** Length of the pieces of an arm that are judged on their own, in metres of height at rest, and the share of cloth on a sleeve. */
const PIECE = 0.03
const SLEEVE = 0.5

/**
 * Pixels of cloth on an arm that wears a sleeve there. Beside a bare arm the fitted one covers a little of the trousers behind
 * it: that is no sleeve, and would make the hip a part of the top.
 */
export function sleeves(part: Int8Array, high: Float32Array, cloth: Uint8Array): Uint8Array {
  const all = new Map<number, [number, number]>()
  const pieceOf = (i: number) => (part[i] === 1 || part[i] === 2 ? Math.floor(high[i] / PIECE) * 2 + part[i] - 1 : null)
  part.forEach((_, i) => {
    const piece = pieceOf(i)
    if (piece === null) return
    const [n, worn] = all.get(piece) ?? [0, 0]
    all.set(piece, [n + 1, worn + cloth[i]])
  })
  return Uint8Array.from(part, (_, i) => {
    const [n, worn] = (cloth[i] && all.get(pieceOf(i) ?? NaN)) || [1, 0]
    return worn > SLEEVE * n ? 1 : 0
  })
}

/** Lowest cloth on the legs, at rest. */
function lowestOf(part: Int8Array, high: Float32Array, cloth: Uint8Array, crotch: number): number {
  const heights: number[] = []
  for (let i = 0; i < part.length; i++) if (cloth[i] && (part[i] === 3 || part[i] === 4) && high[i] < crotch - 0.04) heights.push(high[i])
  if (heights.length < 60) return crotch
  heights.sort((a, b) => a - b)
  return heights[Math.floor(heights.length * 0.03)]
}

/**
 * How far down cloth hangs across both legs, as a height at rest. Along a row of the picture the surface of a skirt
 * turns steadily from one side to the other, while trousers turn back at the crease between the legs.
 */
export function hemOf(view: Pick<View, 'size' | 'normals'>, label: Int8Array, part: Int8Array, high: Float32Array, size: number, crotch: number): { hem: number } {
  const turn = new Float32Array(size)
  const calm = new Float32Array(size)
  const worn = (i: number) => label[i] === TOP || label[i] === BOTTOM
  let hem = crotch
  let missed = 0
  // hands in front of one thigh leave a single trouser leg to be seen, which turns as steadily as a skirt
  const both = (y: number) => {
    const seen = [0, 0]
    for (let i = y * size; i < (y + 1) * size; i++) if (worn(i) && (part[i] === 3 || part[i] === 4)) seen[part[i] - 3]++
    return Math.min(seen[0], seen[1]) > Math.max(3, 0.15 * Math.max(seen[0], seen[1]))
  }
  const sides = Uint8Array.from({ length: size }, (_, y) => (both(y) ? 1 : 0))
  const frontal = sides.includes(1)
  for (let y = 0; y < size && missed < 0.025; y++) {
    if (frontal && !sides[y]) continue
    let left = size
    let right = -1
    let level = 0
    let legs = 0
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      if (!worn(i)) continue
      if (part[i] !== 3 && part[i] !== 4) continue
      level += high[i]
      legs++
      left = Math.min(left, x)
      right = Math.max(right, x)
    }
    if (legs < 8) continue
    level /= legs
    if (level > crotch - 0.015) continue
    let holes = 0
    for (let x = left; x <= right; x++) {
      if (!worn(y * size + x)) holes++
      turn[x] = view.normals.data[(y * 2 * view.size + x * 2) * 3]
    }
    const reach = Math.max(2, Math.round((right - left) * 0.09))
    for (let x = left; x <= right; x++) {
      let sum = 0
      let n = 0
      for (let d = -reach; d <= reach; d++)
        if (x + d >= left && x + d <= right) {
          sum += turn[x + d]
          n++
        }
      calm[x] = sum / n
    }
    let most = -1
    let drop = 0
    for (let x = left; x <= right; x++) {
      most = Math.max(most, calm[x])
      drop = Math.max(drop, most - calm[x])
    }
    if (holes <= 3 && drop < 0.4) {
      hem = Math.min(hem, level)
      missed = 0
    } else missed = Math.max(missed, hem - level)
  }
  return { hem }
}

/** Chance that a walk from each pixel first reaches the seeds of each piece. Returns the likeliest piece per pixel. */
function walk(pixels: number[], at: Int32Array, size: number, lab: Float32Array, seed: Int8Array, labels: number[], prior: (k: number, g: number) => number): Uint8Array {
  const n = pixels.length
  const steps = [1, size, size + 1, size - 1]
  const to = new Int32Array(n * 4).fill(-1)
  const weight = new Float32Array(n * 4)
  const diagonal = new Float64Array(n)
  const PRIOR = 0.004
  pixels.forEach((i, k) => {
    for (let d = 0; d < 4; d++) {
      const j = at[i + steps[d]]
      if (j === undefined || j < 0) continue
      const o = pixels[j] * 3
      const e = (lab[i * 3] - lab[o]) ** 2 + (lab[i * 3 + 1] - lab[o + 1]) ** 2 + (lab[i * 3 + 2] - lab[o + 2]) ** 2
      const w = (Math.exp(-e / (2 * 5 * 5)) + 1e-4) * (d > 1 ? 0.5 : 1)
      to[k * 4 + d] = j
      weight[k * 4 + d] = w
      diagonal[k] += w
      diagonal[j] += w
    }
  })
  const own = labels.map((g) => Float64Array.from({ length: n }, (_, k) => (PRIOR * prior(k, g)) / labels.reduce((s, h) => s + prior(k, h), 0)))
  const fixed = Uint8Array.from(seed, (s) => (s >= 0 ? 1 : 0))
  for (let k = 0; k < n; k++) diagonal[k] += PRIOR + 1e-9
  const apply = (x: Float64Array, out: Float64Array) => {
    for (let k = 0; k < n; k++) out[k] = diagonal[k] * x[k]
    for (let k = 0; k < n; k++)
      for (let d = 0; d < 4; d++) {
        const j = to[k * 4 + d]
        if (j < 0) continue
        const w = weight[k * 4 + d]
        out[k] -= w * x[j]
        out[j] -= w * x[k]
      }
  }
  const chance = labels.map((g, l) => {
    const x = Float64Array.from(seed, (s) => (s === g ? 1 : s >= 0 ? 0 : 0.5))
    const q = new Float64Array(n)
    apply(x, q)
    const r = new Float64Array(n)
    const p = new Float64Array(n)
    let rz = 0
    for (let k = 0; k < n; k++) {
      if (fixed[k]) continue
      r[k] = own[l][k] - q[k]
      p[k] = r[k] / diagonal[k]
      rz += r[k] * p[k]
    }
    const goal = rz * 1e-8
    for (let it = 0; it < 500 && rz > goal && rz > 1e-14; it++) {
      apply(p, q)
      let pq = 0
      for (let k = 0; k < n; k++) if (!fixed[k]) pq += p[k] * q[k]
      const alpha = rz / pq
      let next = 0
      for (let k = 0; k < n; k++) {
        if (fixed[k]) continue
        x[k] += alpha * p[k]
        r[k] -= alpha * q[k]
        next += (r[k] * r[k]) / diagonal[k]
      }
      const beta = next / rz
      rz = next
      for (let k = 0; k < n; k++) p[k] = fixed[k] ? 0 : r[k] / diagonal[k] + beta * p[k]
    }
    return x
  })
  return Uint8Array.from({ length: n }, (_, k) => {
    let g = 0
    for (let l = 1; l < labels.length; l++) if (chance[l][k] > chance[g][k]) g = l
    return labels[g]
  })
}

/**
 * Which clothes a person wears. The networks only say "cloth"; here it is divided into a top, a bottom, shoes
 * or a dress. Each spreads from where it must be (chest, shins, soles) through the picture and stops at
 * edges, helped by the colours it has at its starting place (random walks with priors, Grady 2006).
 */
import type { GarmentSlot, ScanGarment } from '@/avatar/types'
import { guidedFilter, plane, resizePlane, rgba, srgbToLinear, linearToLab, type Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import type { View } from '@/photo/types'
import { cluster } from '@/bake/light'
import { TRUNK } from '@/bake/unroll'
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
  /** Cloth hangs across both legs, as in skirts and dresses. */
  skirt: boolean
  /** Lowest point of cloth on the legs at rest, in metres. */
  hem: number
}

const [CLOTHES, OTHER] = [MATERIALS.indexOf('clothes'), MATERIALS.indexOf('other')]
const TOP = 0
const BOTTOM = 1
const SHOES = 2
const COLOURS = 14

export const SLOTS: Record<'top' | 'bottom' | 'shoes' | 'dress', { label: string; slot: GarmentSlot; layer: number }> = {
  shoes: { label: 'Shoes from the photo', slot: 'shoes', layer: 1 },
  bottom: { label: 'Bottom from the photo', slot: 'bottom', layer: 2 },
  top: { label: 'Top from the photo', slot: 'top', layer: 3 },
  dress: { label: 'Dress from the photo', slot: 'dress', layer: 3 },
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
  const hem = hemOf(part, high, cloth, crotch)

  const pixels: number[] = []
  const at = new Int32Array(count).fill(-1)
  for (let i = 0; i < count; i++)
    if (cloth[i]) {
      at[i] = pixels.length
      pixels.push(i)
    }
  const n = pixels.length
  if (n < 200) return { garments: [], skirt: false, hem: 0 }

  // where each piece must be
  const seed = new Int8Array(n).fill(-1)
  const shin = Math.min(crotch - 0.05, Math.max(0.55, hem + 0.35 * (crotch - hem)))
  const chest = crotch + 0.62 * (chestOf(height, partOf) - crotch)
  const have = [0, 0, 0]
  pixels.forEach((i, k) => {
    const p = part[i]
    const h = high[i]
    if (p >= 5 && h < 0.05) seed[k] = SHOES
    else if ((p === 3 || p === 4) && h > Math.max(0.22, hem) && h < shin) seed[k] = BOTTOM
    else if (p === 1 || p === 2 || (p === TRUNK && h > chest)) seed[k] = TOP
    if (seed[k] >= 0) have[seed[k]]++
  })
  const enough = have.map((h) => h > 40)
  for (let k = 0; k < n; k++) if (seed[k] >= 0 && !enough[seed[k]]) seed[k] = -1
  const labels = [TOP, BOTTOM, SHOES].filter((g) => enough[g])
  if (!labels.length) return { garments: [], skirt: false, hem }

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
    return colours[g][groups[k]] * (0.002 + (p < 0 ? 0.3 : p === 1 || p === 2 ? (g === TOP ? 1 : 0) : place))
  }
  const best = labels.length === 1 ? new Uint8Array(n).fill(labels[0]) : walk(pixels, at, size, lab, seed, labels, likely)

  // cloth on the lower legs that ends below bare thighs belongs to the shoes: boots, long socks
  if (enough[BOTTOM]) {
    let hips = 0
    pixels.forEach((i, k) => {
      if (best[k] === BOTTOM && high[i] > crotch - 0.12) hips++
    })
    if (hips < 30) {
      best.forEach((g, k) => {
        if (g === BOTTOM) best[k] = SHOES
      })
      enough[BOTTOM] = false
    }
  }
  tidy(best, pixels, at, size)
  const label = new Int8Array(count).fill(-1)
  pixels.forEach((i, k) => (label[i] = best[k]))
  const skirt = [BOTTOM, TOP].some((g) => enough[g] && spansLegs(view, label, g, part, high, size, crotch))

  // same colours on both sides of the border and nothing between the legs: one piece
  let dress = false
  if (skirt && enough[TOP] && enough[BOTTOM]) {
    const band = new Int8Array(n).fill(-1)
    pixels.forEach((i, k) => {
      if (best[k] === SHOES) return
      for (let d = 1; d <= 8; d++) {
        const up = at[i - d * size]
        const down = at[i + d * size]
        if (best[k] === BOTTOM && up >= 0 && best[up] === TOP) band[k] = BOTTOM
        if (best[k] === TOP && down >= 0 && best[down] === BOTTOM) band[k] = TOP
      }
    })
    const [a, b] = histograms(groups, band, 2)
    dress = a.reduce((s, v, g) => s + Math.sqrt(v * b[g]), 0) > 0.72
  }

  const names = dress ? (['dress', 'shoes'] as const) : (['top', 'bottom', 'shoes'] as const)
  const pieceOf = (g: number) => (dress ? (g === SHOES ? 1 : 0) : g)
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
  return { garments, skirt, hem }
}

/** Small islands (a red stripe on black trousers below a red top) go to the piece around them. */
function tidy(best: Uint8Array, pixels: number[], at: Int32Array, size: number): void {
  const n = pixels.length
  const total = [0, 0, 0]
  for (let k = 0; k < n; k++) total[best[k]]++
  const seen = new Uint8Array(n)
  for (let k = 0; k < n; k++) {
    if (seen[k]) continue
    const own = best[k]
    const island = [k]
    const beside = [0, 0, 0]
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
    if (beside[most] > 0 && island.length < 0.12 * total[own]) for (const j of island) best[j] = most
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

/** Lowest cloth on the legs, at rest. */
function hemOf(part: Int8Array, high: Float32Array, cloth: Uint8Array, crotch: number): number {
  const heights: number[] = []
  for (let i = 0; i < part.length; i++) if (cloth[i] && (part[i] === 3 || part[i] === 4) && high[i] < crotch - 0.04) heights.push(high[i])
  if (heights.length < 60) return crotch
  heights.sort((a, b) => a - b)
  return heights[Math.floor(heights.length * 0.03)]
}

/**
 * Whether a piece hangs across both legs. Along a row of the picture the surface of a skirt turns steadily
 * from one side to the other, while trousers turn back at the crease between the legs.
 */
function spansLegs(view: View, label: Int8Array, piece: number, part: Int8Array, high: Float32Array, size: number, crotch: number): boolean {
  const drops: number[] = []
  const turn = new Float32Array(size)
  const calm = new Float32Array(size)
  for (let y = 0; y < size; y++) {
    let left = size
    let right = -1
    let level = 0
    let legs = 0
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      if (label[i] !== piece) continue
      if (part[i] === 3 || part[i] === 4) {
        level += high[i]
        legs++
      }
      left = Math.min(left, x)
      right = Math.max(right, x)
    }
    if (legs < 8 || level / legs > crotch - 0.03) continue
    let holes = 0
    for (let x = left; x <= right; x++) {
      if (label[y * size + x] !== piece) holes++
      turn[x] = view.normals.data[(y * 2 * view.size + x * 2) * 3]
    }
    if (holes > 3) {
      drops.push(1)
      continue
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
    drops.push(drop)
  }
  drops.sort((a, b) => a - b)
  if (drops.length < 8) return false
  return drops[drops.length >> 1] < 0.4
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

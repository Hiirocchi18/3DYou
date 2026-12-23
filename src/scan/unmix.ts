/**
 * Colours of the parts of an eye. In a photo of a whole person an eye is a few pixels large, so that the white, the
 * iris, lashes and lids run into each other. The parts are drawn with the blur of the photo, and then the colours are
 * solved for that explain its pixels best.
 */
import { IRIS_SIZE, lidShade, SHADED } from '@/body/eyes'
import { luminance } from '@/core/image'
import { solveSPD } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'

type Point = [number, number]

export interface EyePlace {
  /** The opening between the lids, closed, in pixels. */
  opening: Point[]
  /** Middle of the iris and its radius. */
  iris: Point
  radius: number
}

export interface EyeParts {
  /** White, iris and pupil as they would be without the shade of the lids. */
  white: Vec3
  iris: Vec3
  pupil: Vec3
  /** The edge of the upper lid with its lashes, and the skin above it. */
  lashes: Vec3
  above: Vec3
  /** Share of the differences between the pixels that the parts do not explain. */
  error: number
  /** Blur of the photo in pixels. */
  blur: number
  /** The brightest reflection on the iris: its place from the middle of the iris, in radii, and its light times its size in pixels. */
  glint: { at: Point; power: Vec3 } | null
}

type Solved = Omit<EyeParts, 'glint'> & {
  /** What the parts do not explain, per pixel, and how large this usually is. */
  off: Float64Array
  usual: number
}

/** White, iris, pupil, lashes with the shade below them, skin above, skin below. */
const PARTS = 6
const BLURS = [0.45, 0.7, 1, 1.4, 2, 2.8]
const ROUNDS = 5
/** How many pixels the usual colour of a part weighs as much as. Lashes and skin can have any. */
const TRUST = [0.7, 1.5, 5, 0.5, 0, 0]
/** Share of the light that the deepest shade below a lid keeps away. */
const TAKEN = 1 - luminance(...SHADED)
/** Radius of an iris in pixels that is enough to see its colour. Larger ones are looked at in coarser steps. */
const PLENTY = 14

/** Signed distance to a closed outline, positive inside, whether the nearest edge is an upper one, and the distances to upper and lower edges. */
function depthIn(ring: Point[], x: number, y: number): { depth: number; above: boolean; upper: number; lower: number } {
  const middle = ring.reduce((sum, p) => sum + p[1], 0) / ring.length
  let [upper, lower] = [Infinity, Infinity]
  let odd = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j]
    const [bx, by] = ring[i]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd
    const [dx, dy] = [bx - ax, by - ay]
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
    const d = Math.hypot(x - ax - t * dx, y - ay - t * dy)
    if (ay + t * dy < middle) upper = Math.min(upper, d)
    else lower = Math.min(lower, d)
  }
  const least = Math.min(upper, lower)
  return { depth: odd ? least : -least, above: upper < lower, upper, lower }
}

/** Blurs maps that lie next to each other in one array. */
function blurred(map: Float64Array, width: number, height: number, sigma: number): Float64Array {
  const reach = Math.ceil(3 * sigma)
  const kernel = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-0.5 * ((i - reach) / sigma) ** 2))
  const sum = kernel.reduce((s, k) => s + k, 0)
  const rows = new Float64Array(map.length)
  const out = new Float64Array(map.length)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let k = -reach; k <= reach; k++) {
        const from = (y * width + Math.min(width - 1, Math.max(0, x + k))) * PARTS
        const w = kernel[k + reach] / sum
        for (let p = 0; p < PARTS; p++) rows[(y * width + x) * PARTS + p] += w * map[from + p]
      }
  for (let y = 0; y < height; y++)
    for (let k = -reach; k <= reach; k++) {
      const from = Math.min(height - 1, Math.max(0, y + k)) * width * PARTS
      const w = kernel[k + reach] / sum
      for (let i = 0; i < width * PARTS; i++) out[y * width * PARTS + i] += w * rows[from + i]
    }
  return out
}

/** JPEG keeps colours at half the resolution of the brightness: so many pixels of blur more. */
const COLOUR_BLUR = 0.95

/** `colour` gives the light at a place of the photo. `usual` are the colours to expect where the photo tells little. */
export function unmixEye(colour: (x: number, y: number) => Vec3, { opening, iris, radius: r }: EyePlace, usual: { white: Vec3; iris: Vec3; pupil: Vec3 }): EyeParts {
  // a pixel of the photo is cut into so many, or several pixels are taken as one
  const step = Math.max(1, Math.round(r / PLENTY))
  const cuts = r / step < 7 ? 4 : 2
  const margin = Math.max(1.5, 0.75 * r)
  const x0 = Math.floor(Math.min(...opening.map((p) => p[0])) - margin)
  const y0 = Math.floor(Math.min(...opening.map((p) => p[1])) - margin)
  const width = Math.ceil((Math.max(...opening.map((p) => p[0])) + margin - x0) / step)
  const height = Math.ceil((Math.max(...opening.map((p) => p[1])) + margin - y0) / step)
  const w = width * cuts
  // what does not depend on the place of the iris
  const lids = new Uint8Array(w * height * cuts)
  const light = new Float32Array(lids.length).fill(1)
  const far = new Uint8Array(width * height)
  const place = (x: number, y: number): Point => [x0 + ((x + 0.5) / cuts) * step, y0 + ((y + 0.5) / cuts) * step]
  for (let y = 0; y < height * cuts; y++)
    for (let x = 0; x < w; x++) {
      const { depth, above, upper, lower } = depthIn(opening, ...place(x, y))
      if (depth > 0) light[y * w + x] = 1 - lidShade((upper * IRIS_SIZE) / r, (lower * IRIS_SIZE) / r) * TAKEN
      lids[y * w + x] = above && depth > -0.22 * r && depth < 0.2 * r ? 3 : depth <= 0 ? (above ? 4 : 5) : 0
      if (depth < -margin) far[Math.floor(y / cuts) * width + Math.floor(x / cuts)] = 1
    }
  // brightness, and how much stronger red and blue are
  const split = ([red, green, blue]: Vec3): Vec3 => {
    const l = 0.2126 * red + 0.7152 * green + 0.0722 * blue
    return [l, red - l, blue - l]
  }
  const joined = ([l, red, blue]: Vec3): Vec3 => [l + red, l - (0.2126 * red + 0.0722 * blue) / 0.7152, l + blue].map((v) => Math.max(0, v)) as Vec3
  const pixels: number[] = []
  const values: number[] = []
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (far[y * width + x]) continue
      const rgb: Vec3 = [0, 0, 0]
      for (let j = 0; j < step; j++)
        for (let i = 0; i < step; i++) {
          const one = colour(x0 + x * step + i + 0.5, y0 + y * step + j + 0.5)
          for (let c = 0; c < 3; c++) rgb[c] += one[c] / (step * step)
        }
      pixels.push(y * width + x)
      values.push(...split(rgb))
    }
  const count = pixels.length
  const mean = [0, 1, 2].map((c) => values.reduce((sum, v, i) => (i % 3 === c ? sum + v : sum), 0) / count)
  const spread = values.reduce((sum, v, i) => sum + (v - mean[i % 3]) ** 2, 0) || 1
  const expected = [usual.white, usual.iris, usual.pupil, usual.pupil].map(split)

  const solve = (blur: number, [cx, cy]: Point): Solved => {
    const drawn = new Float64Array(lids.length * PARTS)
    for (let i = 0; i < lids.length; i++) {
      const [x, y] = place(i % w, Math.floor(i / w))
      const d = Math.hypot(x - cx, y - cy) / r
      if (lids[i]) drawn[i * PARTS + lids[i]] = 1
      else drawn[i * PARTS + (d < 0.36 ? 2 : d < 1 ? 1 : 0)] = light[i]
    }
    const shares = [blur, Math.hypot(blur, COLOUR_BLUR)].map((sigma) => {
      const soft = blurred(drawn, w, height * cuts, (Math.hypot(sigma, 0.29) / step) * cuts)
      const out = new Float64Array(count * PARTS)
      pixels.forEach((at, i) => {
        const [x, y] = [(at % width) * cuts, Math.floor(at / width) * cuts]
        for (let j = 0; j < cuts; j++) for (let k = 0; k < cuts; k++) for (let p = 0; p < PARTS; p++) out[i * PARTS + p] += soft[((y + j) * w + x + k) * PARTS + p] / (cuts * cuts)
      })
      return out
    })
    const weights = new Float64Array(count).fill(1)
    const parts = new Float64Array(PARTS * 3)
    const off = new Float64Array(count * 3)
    let [error, middle] = [0, 0]
    for (let round = 0; round < ROUNDS; round++) {
      for (let c = 0; c < 3; c++) {
        const share = shares[c ? 1 : 0]
        const a = new Float64Array(PARTS * PARTS)
        const b = new Float64Array(PARTS)
        for (let i = 0; i < count; i++)
          for (let p = 0; p < PARTS; p++) {
            const s = weights[i] * share[i * PARTS + p]
            b[p] += s * values[i * 3 + c]
            for (let q = 0; q < PARTS; q++) a[p * PARTS + q] += s * share[i * PARTS + q]
          }
        for (let p = 0; p < PARTS; p++) {
          a[p * PARTS + p] += TRUST[p] + 1e-3
          b[p] += TRUST[p] * (expected[p]?.[c] ?? 0) + 1e-3 * mean[c]
        }
        const x = solveSPD(a, b)
        if (x) for (let p = 0; p < PARTS; p++) parts[p * 3 + c] = c ? x[p] : Math.max(0, x[p])
      }
      for (let i = 0; i < count; i++)
        for (let c = 0; c < 3; c++) {
          const share = shares[c ? 1 : 0]
          let sum = 0
          for (let p = 0; p < PARTS; p++) sum += share[i * PARTS + p] * parts[p * 3 + c]
          off[i * 3 + c] = values[i * 3 + c] - sum
        }
      const sizes = Float64Array.from({ length: count }, (_, i) => Math.hypot(off[i * 3], off[i * 3 + 1], off[i * 3 + 2]))
      middle = sizes.slice().sort()[count >> 1] + 1e-4
      error = 0
      // lamps and sky that the eye mirrors are no colour of its own
      for (let i = 0; i < count; i++) {
        weights[i] = 1 / (1 + (sizes[i] / ((off[i * 3] > 0 ? 1.5 : 3) * middle)) ** 2)
        error += (weights[i] * sizes[i] ** 2) / spread
      }
    }
    const of = (p: number) => joined([parts[p * 3], parts[p * 3 + 1], parts[p * 3 + 2]])
    return { white: of(0), iris: of(1), pupil: of(2), lashes: of(3), above: of(4), error, blur, off, usual: middle }
  }

  let best = solve(BLURS[0], iris)
  for (const blur of BLURS.slice(1)) {
    if (blur > 0.6 * r) break
    const next = solve(blur, iris)
    if (next.error < best.error) best = next
  }
  // the network that finds irises can be off by a pixel
  let at = iris
  let least = best.error
  for (const move of [0.34, 0.17])
    for (let tries = 0, found = true; found && tries < 2; tries++) {
      found = false
      const from = at
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const to: Point = [from[0] + dx * move * r, from[1] + dy * move * r]
        const next = solve(best.blur, to)
        const cost = next.error * (1 + 0.4 * (Math.hypot(to[0] - iris[0], to[1] - iris[1]) / r) ** 2)
        if (cost < least * 0.985) [best, least, at, found] = [next, cost, to, true]
      }
    }

  // on the iris, whatever is much lighter than its parts is a reflection
  const { off, usual: noise, ...parts } = best
  const floor = Math.max(4 * noise, 0.08 * split(parts.white)[0])
  const shiny = pixels.flatMap((pixel, i) => {
    const [x, y] = [x0 + ((pixel % width) + 0.5) * step, y0 + (Math.floor(pixel / width) + 0.5) * step]
    return off[i * 3] > floor && Math.hypot(x - at[0], y - at[1]) < 0.85 * r && depthIn(opening, x, y).depth > 0 ? [{ x, y, i, light: off[i * 3] }] : []
  })
  if (!shiny.length) return { ...parts, glint: null }
  const top = shiny.reduce((a, b) => (b.light > a.light ? b : a))
  const spot = shiny.filter(({ x, y }) => Math.hypot(x - top.x, y - top.y) < 0.55 * r)
  const total = spot.reduce((sum, p) => sum + p.light, 0)
  const power = joined([0, 1, 2].map((c) => spot.reduce((sum, { i }) => sum + off[i * 3 + c], 0) * step * step) as Vec3)
  const middleOf = (axis: 'x' | 'y', k: 0 | 1) => (spot.reduce((sum, p) => sum + p.light * p[axis], 0) / total - at[k]) / r
  return { ...parts, glint: { at: [middleOf('x', 0), middleOf('y', 1)], power } }
}

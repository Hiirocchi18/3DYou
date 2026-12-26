/**
 * Colours of the parts of an eye. In a photo of a whole person an eye is a few pixels large, so that the white, the
 * iris, lashes and lids run into each other. The parts are drawn with the blur of the photo, and then the colours are
 * solved for that explain its pixels best.
 */
import { IRIS_SIZE, lidShade, PUPIL, SHADED } from '@/body/eyes'
import { luminance } from '@/core/image'
import { lerp, smoothstep, solveSPD } from '@/core/linalg'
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
  /** White and iris as they would be without the shade of the lids. The iris still has on it what it mirrors. */
  white: Vec3
  iris: Vec3
  /** The iris where neither lashes hang over it nor lamps and walls shine on it, if the photo is large enough to show such places. */
  calm: Vec3 | null
  /** The edge of the upper lid with its lashes, and the skin above and below the eye. */
  lashes: Vec3
  above: Vec3
  below: Vec3
  /** Share of the differences between the pixels that the parts do not explain. */
  error: number
  /** Blur of the photo in pixels. */
  blur: number
  /** Middle and radius of the iris, and the radius of the pupil as a share of it. */
  at: Point
  radius: number
  aperture: number
  /** Takes the light off that the eye mirrors. `dark` tells how certain it is that the iris is a dark one. */
  settle: (dark: number) => Settled
}

export interface Settled {
  /** The colour of the iris itself. */
  iris: Vec3
  /** The brightest reflection on the iris: its place from the middle of the iris, in radii, and its light times its size in pixels. */
  glint: { at: Point; power: Vec3 } | null
}

interface Solved {
  /** Brightness and hue of each part. */
  parts: Float64Array
  error: number
  /** What the parts do not explain, per pixel, how large this usually is, and how far a pixel was believed therefore. */
  off: Float64Array
  usual: number
  weights: Float64Array
}

/** White, iris, pupil, lashes with the shade below them, skin above, skin below. */
export const PARTS = 6
const BLURS = [0.45, 0.7, 1, 1.4, 2, 2.8]
const ROUNDS = 5
/** How many pixels the usual colour of a part weighs as much as. Lashes and skin can have any. */
const TRUST = [0.7, 1.5, 5, 0.5, 0, 0]
/** Sizes of pupils to try besides the usual one, and how much evidence these need: more, the smaller the eye is. */
const APERTURES = [0.2, 0.25, 0.36, 0.43, 0.5]
const UNLIKELY = 4
/** Colour of the white of an eye. It hardly differs between people. */
export const WHITE: Vec3 = [0.56, 0.52, 0.49]
/** What an eye mirrors of the open sky, as if it were a colour of its own. */
const SKY: Vec3 = [0.04, 0.05, 0.065]
/** Reflections lie within so many radii from the middle of the iris, and at most so far below it. */
const OUTER = 0.85
const LOWEST = 0.35
/** Share of the light that the deepest shade below a lid keeps away. */
const TAKEN = 1 - luminance(...SHADED)
/** Pixels with hardly anything but iris in them, at least so many. Sorted by brightness, those between these shares are the calm ones. */
const PURE = 0.88
const FEWEST = 12
const CALM = [0.15, 0.55]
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

/** Brightness, and how much stronger red and blue are. */
export const split = ([red, green, blue]: Vec3): Vec3 => {
  const l = luminance(red, green, blue)
  return [l, red - l, blue - l]
}
export const joined = ([l, red, blue]: Vec3): Vec3 => [l + red, l - (0.2126 * red + 0.0722 * blue) / 0.7152, l + blue].map((v) => Math.max(0, v)) as Vec3

/** The parts of an eye on the pixels of a photo: white, iris, pupil, lashes, skin above and skin below. */
export class EyeRaster {
  /** Pixels that are taken as one, and pixels of this grid in the photo. */
  readonly step: number
  readonly x0: number
  readonly y0: number
  readonly width: number
  readonly height: number
  /** Those that tell something, as numbers of the grid. */
  readonly pixels: number[] = []
  /** A pixel is cut into so many each way. */
  private readonly cuts: number
  private readonly lids: Uint8Array
  /** Light that the lids let through. */
  private readonly light: Float32Array

  /** `plenty` is the radius of an iris in pixels from which on several of them are taken as one. */
  constructor(private readonly place: EyePlace, plenty = PLENTY) {
    const { opening, radius: r } = place
    const step = (this.step = Math.max(1, Math.round(r / plenty)))
    const cuts = (this.cuts = r / step < 7 ? 4 : 2)
    const margin = Math.max(1.5, 0.75 * r)
    this.x0 = Math.floor(Math.min(...opening.map((p) => p[0])) - margin)
    this.y0 = Math.floor(Math.min(...opening.map((p) => p[1])) - margin)
    const width = (this.width = Math.ceil((Math.max(...opening.map((p) => p[0])) + margin - this.x0) / step))
    const height = (this.height = Math.ceil((Math.max(...opening.map((p) => p[1])) + margin - this.y0) / step))
    const w = width * cuts
    this.lids = new Uint8Array(w * height * cuts)
    this.light = new Float32Array(this.lids.length).fill(1)
    const far = new Uint8Array(width * height)
    for (let y = 0; y < height * cuts; y++)
      for (let x = 0; x < w; x++) {
        const { depth, above, upper, lower } = depthIn(opening, ...this.at(x, y))
        if (depth > 0) this.light[y * w + x] = 1 - lidShade((upper * IRIS_SIZE) / r, (lower * IRIS_SIZE) / r) * TAKEN
        this.lids[y * w + x] = above && depth > -0.22 * r && depth < 0.2 * r ? 3 : depth <= 0 ? (above ? 4 : 5) : 0
        if (depth < -margin) far[Math.floor(y / cuts) * width + Math.floor(x / cuts)] = 1
      }
    for (let i = 0; i < far.length; i++) if (!far[i]) this.pixels.push(i)
  }

  private at(x: number, y: number): Point {
    return [this.x0 + ((x + 0.5) / this.cuts) * this.step, this.y0 + ((y + 0.5) / this.cuts) * this.step]
  }

  /** Middle of a pixel of the grid in the photo. */
  middle(pixel: number): Point {
    return [this.x0 + ((pixel % this.width) + 0.5) * this.step, this.y0 + (Math.floor(pixel / this.width) + 0.5) * this.step]
  }

  /** Brightness and hue of each pixel, three numbers each. */
  read(colour: (x: number, y: number) => Vec3): number[] {
    const { step, x0, y0, width } = this
    return this.pixels.flatMap((pixel) => {
      const rgb: Vec3 = [0, 0, 0]
      for (let j = 0; j < step; j++)
        for (let i = 0; i < step; i++) {
          const one = colour(x0 + (pixel % width) * step + i + 0.5, y0 + Math.floor(pixel / width) * step + j + 0.5)
          for (let c = 0; c < 3; c++) rgb[c] += one[c] / (step * step)
        }
      return split(rgb)
    })
  }

  /** How much of each part is in a pixel with the blur of the photo: for the brightness, and for the colour. */
  draw(blur: number, [cx, cy]: Point, aperture: number): Float64Array[] {
    const { cuts, width, height, step, lids, pixels } = this
    const w = width * cuts
    const drawn = new Float64Array(lids.length * PARTS)
    for (let i = 0; i < lids.length; i++) {
      const [x, y] = this.at(i % w, Math.floor(i / w))
      const d = Math.hypot(x - cx, y - cy) / this.place.radius
      if (lids[i]) drawn[i * PARTS + lids[i]] = 1
      else drawn[i * PARTS + (d < aperture ? 2 : d < 1 ? 1 : 0)] = this.light[i]
    }
    return [blur, Math.hypot(blur, COLOUR_BLUR)].map((sigma) => {
      const soft = blurred(drawn, w, height * cuts, (Math.hypot(sigma, 0.29) / step) * cuts)
      const out = new Float64Array(pixels.length * PARTS)
      pixels.forEach((at, i) => {
        const [x, y] = [(at % width) * cuts, Math.floor(at / width) * cuts]
        for (let j = 0; j < cuts; j++) for (let k = 0; k < cuts; k++) for (let p = 0; p < PARTS; p++) out[i * PARTS + p] += soft[((y + j) * w + x + k) * PARTS + p] / (cuts * cuts)
      })
      return out
    })
  }
}

/** `colour` gives the light at a place of the photo. `usual` are the colours to expect where the photo tells little. */
export function unmixEye(colour: (x: number, y: number) => Vec3, place: EyePlace, usual: { white: Vec3; iris: Vec3; pupil: Vec3 }): EyeParts {
  const { opening, iris, radius: r } = place
  const raster = new EyeRaster(place)
  const { step, pixels } = raster
  const values = raster.read(colour)
  const count = pixels.length
  const mean = [0, 1, 2].map((c) => values.reduce((sum, v, i) => (i % 3 === c ? sum + v : sum), 0) / count)
  const spread = values.reduce((sum, v, i) => sum + (v - mean[i % 3]) ** 2, 0) || 1
  const expected = [usual.white, usual.iris, usual.pupil, usual.pupil].map(split)
  const draw = (blur: number, at: Point, aperture: number) => raster.draw(blur, at, aperture)
  /** `scale` is the usual difference to count the error with, on the pixels in `where`, so that several solutions can be compared. */
  const solve = (shares: Float64Array[], scale?: number, where?: Uint8Array): Solved => {
    const weights = new Float64Array(count).fill(1)
    const parts = new Float64Array(PARTS * 3)
    let off = new Float64Array(count * 3)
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
      off = left(shares, parts)
      const sizes = Float64Array.from({ length: count }, (_, i) => Math.hypot(off[i * 3], off[i * 3 + 1], off[i * 3 + 2]))
      middle = sizes.slice().sort()[count >> 1] + 1e-4
      error = 0
      // lamps and sky that the eye mirrors are no colour of its own
      const trust = (i: number, usually: number) => 1 / (1 + (sizes[i] / ((off[i * 3] > 0 ? 1.5 : 3) * usually)) ** 2)
      for (let i = 0; i < count; i++) {
        weights[i] = trust(i, middle)
        if (!where || where[i]) error += (trust(i, scale ?? middle) * sizes[i] ** 2) / spread
      }
    }
    return { parts, error, off, usual: middle, weights }
  }
  /** What the pixels have on top of the parts. */
  const left = (shares: Float64Array[], parts: Float64Array) => {
    const off = Float64Array.from(values)
    for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) for (let p = 0; p < PARTS; p++) off[i * 3 + c] -= shares[c ? 1 : 0][i * PARTS + p] * parts[p * 3 + c]
    return off
  }

  let blur = BLURS[0]
  let best = solve(draw(blur, iris, PUPIL))
  for (const next of BLURS.slice(1)) {
    if (next > 0.6 * r) break
    const other = solve(draw(next, iris, PUPIL))
    if (other.error < best.error) [best, blur] = [other, next]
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
        const next = solve(draw(blur, to, PUPIL))
        const cost = next.error * (1 + 0.4 * (Math.hypot(to[0] - iris[0], to[1] - iris[1]) / r) ** 2)
        if (cost < least * 0.985) [best, least, at, found] = [next, cost, to, true]
      }
    }

  // how wide the pupil is only shows in the iris
  const { usual: scale, error } = best
  const onIris = (i: number) => {
    const [x, y] = raster.middle(pixels[i])
    return Math.hypot(x - at[0], y - at[1]) < 0.9 * r && depthIn(opening, x, y).depth > 0
  }
  const near = Uint8Array.from(pixels, (_, i) => (onIris(i) ? 1 : 0))
  let aperture = PUPIL
  let shares = draw(blur, at, aperture)
  best = solve(shares, scale, near)
  least = best.error
  for (const next of APERTURES) {
    const from = draw(blur, at, next)
    const other = solve(from, scale, near)
    const cost = other.error * (1 + (UNLIKELY / r) * Math.log(next / PUPIL) ** 2)
    if (cost < least * 0.985) [best, least, aperture, shares] = [other, cost, next, from]
  }

  const { parts, usual: noise } = best
  const of = (p: number) => joined([parts[p * 3], parts[p * 3 + 1], parts[p * 3 + 2]])
  const [white, plain, , lashes, above, below] = [0, 1, 2, 3, 4, 5].map(of)

  const pure = pixels.flatMap((_, i) => {
    const [much, hued] = shares.map((share) => share[i * PARTS + 1] / [0, 1, 2, 3, 4, 5].reduce((sum, p) => sum + share[i * PARTS + p], 1e-6))
    return near[i] && much > PURE && hued > PURE - 0.08 ? [joined([values[i * 3], values[i * 3 + 1], values[i * 3 + 2]]).map((v) => v / Math.max(0.2, shares[0][i * PARTS + 1])) as Vec3] : []
  })
  const some = pure.sort((a, b) => luminance(...a) - luminance(...b)).slice(Math.floor(CALM[0] * pure.length), Math.ceil(CALM[1] * pure.length))
  const calm = pure.length < FEWEST ? null : ([0, 1, 2].map((c) => some.reduce((sum, rgb) => sum + rgb[c], 0) / some.length) as Vec3)

  // Something shines on every eye, a lamp or the sky, and it can only add light. So the colour of an iris is that of its
  // darker half, and the rest is what it mirrors. In a dark iris, blue is the sky, and its warmer half counts.
  const settle = (dark: number): Settled => {
    const now = parts.slice()
    const own = pixels.flatMap((_, i) => {
      const [much, hued] = [shares[0][i * PARTS + 1], shares[1][i * PARTS + 1]]
      if (much < 0.25 || hued < 0.15 || !near[i]) return []
      const [l, red, blue] = [0, 1, 2].map((c) => best.off[i * 3 + c] / (c ? hued : much) + parts[3 + c])
      return [{ l, red, blue, weight: much * hued * best.weights[i] }]
    })
    if (own.length > 6) {
      const rank = (of: (p: (typeof own)[0]) => number) => new Map([...own].sort((a, b) => of(a) - of(b)).map((p, i) => [p, i]))
      const [bright, cool] = [rank((p) => p.l), rank((p) => (p.blue - p.red) / Math.max(noise, p.l))]
      const order = (p: (typeof own)[0]) => bright.get(p)! + dark * cool.get(p)!
      const half = own.reduce((sum, p) => sum + p.weight, 0) / 2
      const sums = expected[1].map((v) => v * TRUST[1])
      let all = TRUST[1]
      for (const p of own.sort((a, b) => order(a) - order(b))) {
        const w = Math.min(p.weight, half + TRUST[1] - all)
        if (w <= 0) break
        all += w
        ;[p.l, p.red, p.blue].forEach((v, c) => (sums[c] += w * v))
      }
      sums.forEach((v, c) => (now[3 + c] = v / all))
    }
    const iris = joined([now[3], now[4], now[5]])

    // the pupil mirrors as well, so its colour counts as light on it
    for (let c = 0; c < 3; c++) now[6 + c] = expected[2][c]
    const off = left(shares, now)
    const shiny = pixels.flatMap((pixel, i) => {
      if (!near[i]) return []
      const [x, y] = raster.middle(pixel)
      // blue light counts as much as any other
      const light = joined([Math.max(0, off[i * 3]), off[i * 3 + 1], off[i * 3 + 2]]).reduce((sum, v) => sum + v / 3, 0)
      // least in the black of the pupil, where nothing else could be
      const black = shares[0][i * PARTS + 2] > 0.4
      return light > Math.max(1.5 * noise, (black ? 0.1 : 0.14) * parts[0]) ? [{ x, y, i, light }] : []
    })
    if (!shiny.length) return { iris, glint: null }
    const top = shiny.reduce((a, b) => (b.light > a.light ? b : a))
    const spot = shiny.filter(({ x, y }) => Math.hypot(x - top.x, y - top.y) < 0.55 * r)
    const total = spot.reduce((sum, p) => sum + p.light, 0)
    const power = joined([0, 1, 2].map((c) => spot.reduce((sum, { i }) => sum + off[i * 3 + c], 0) * step * step) as Vec3)
    const [x, y] = (['x', 'y'] as const).map((axis, k) => (spot.reduce((sum, p) => sum + p.light * p[axis], 0) / total - at[k]) / r)
    // light comes from above. What is bright at the lower edge is the white of the eye, or its wet lid
    return { iris, glint: y < LOWEST && Math.hypot(x, y) < OUTER ? { at: [x, y], power } : null }
  }
  return { white, iris: plain, calm, lashes, above, below, error, blur, at, radius: r, aperture, settle }
}

/**
 * Red and blue against green in irises, from dark brown over hazel and green to grey and blue, and how cool that is. The irises
 * of all people lie close to this line.
 */
const LINE: [red: number, blue: number, cool: number][] = [[2.6, 0.32, 0], [1.9, 0.4, 0], [1.35, 0.5, 0.3], [1, 0.72, 0.7], [0.86, 1.05, 1], [0.62, 1.4, 1]]
/** An iris takes in most of the light. What is brighter than `LIGHTEST` is mirrored by it, in the hue of the light; between the `BLACK` ones and darker it is dark brown. */
const LIGHTEST = 0.1
const BLACK = [0.012, 0.03]

/** The hue of a large iris: the place on the line of all irises that is nearest to what the calm parts of it show beside the white of that eye. */
export function irisHue(calm: Vec3, white: Vec3): { red: number; blue: number; cool: number } {
  const seen = calm.map((v, c) => {
    const all = (v / Math.max(1e-4, white[c])) * WHITE[c]
    return all - Math.min(SKY[c], all) / 2
  }) as Vec3
  const mirrored = Math.max(0, luminance(...seen) - LIGHTEST)
  const [r, g, b] = seen.map((v) => Math.max(0.004, v - mirrored))
  // yellow light on the white of an eye leaves no blue in the iris at all
  const [x, y] = [Math.log(r / g), Math.log(Math.max(0.3, b / g))]
  // the sky and the noise of a photo change blue most, so red tells more
  const far = (dx: number, dy: number) => dx * dx + 0.25 * dy * dy
  let best = { off: Infinity, red: 1, blue: 1, cool: 1 }
  for (let i = 1; i < LINE.length; i++) {
    const [[ax, ay], [bx, by]] = [LINE[i - 1], LINE[i]].map(([red, blue]) => [Math.log(red), Math.log(blue)])
    const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + 0.25 * (y - ay) * (by - ay)) / far(bx - ax, by - ay)))
    const at = [ax + (bx - ax) * t, ay + (by - ay) * t]
    const off = far(x - at[0], y - at[1])
    if (off < best.off) best = { off, red: Math.exp(at[0]), blue: Math.exp(at[1]), cool: LINE[i - 1][2] + (LINE[i][2] - LINE[i - 1][2]) * t }
  }
  // nearly black ones are brown, whatever little light they send back
  const black = 1 - smoothstep(BLACK[0], BLACK[1], luminance(...seen))
  const [red, blue, cool] = LINE[0].map((v, k) => lerp([best.red, best.blue, best.cool][k], v, black))
  return { red, blue, cool }
}

/** From which share of the skin's hue on something taken for the white of an eye can be skin, and up to which level beside a white in the same light. */
const REDDISH = [0.6, 0.95]
const DULL = [0.65, 0.9]

/**
 * The white that the iris of an eye is judged by. Where strong shadows lie on an eye, the wet rims of the lids can take the place of
 * its white: they are as red as skin and darker than a white would be, and a black iris beside them looks blue. Then a usual white
 * in this light counts. A white that is as red but bright lies in a photo that was tinted, like everything else in it.
 * `usual` is the white of an eye in the light that reaches the skin around it, and `skin` the colour of that in white light.
 */
export function whiteOf(white: Vec3, usual: Vec3, skin: Vec3): Vec3 {
  const hue = Math.log(white[0] / usual[0] / (white[1] / usual[1])) / Math.log(Math.max(1.1, skin[0] / skin[1]))
  const level = luminance(...white) / luminance(...usual)
  const wrong = smoothstep(REDDISH[0], REDDISH[1], hue) * (1 - smoothstep(DULL[0], DULL[1], level))
  return white.map((v, c) => lerp(v, usual[c], wrong)) as Vec3
}

/**
 * How certain it is that irises are blue, grey or green, from 0 to 1. Whatever the light: a brown one has far more red than
 * green in it. Dark ones mirror the sky, which can turn them blue. But the sky adds only a few hundredths of the light, and
 * no more green than blue.
 */
export function lightEyes(iris: Vec3, white: Vec3): number {
  const [red, green] = iris.map((v, c) => (v / Math.max(1e-4, white[c])) * WHITE[c] - SKY[c])
  return smoothstep(0, 0.03, green) * smoothstep(0.65, 0.95, green / Math.max(0.004, red))
}

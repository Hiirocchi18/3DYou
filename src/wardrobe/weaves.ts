/**
 * Close-up structure of cloth as small repeating tiles, computed instead of photographed. A tile is a normal
 * map with two extra channels, so one texture lookup draws the threads, and mip maps melt them into an even
 * tone at a distance instead of shimmering.
 */
import { rgba, type Rgba } from '@/core/image'

export interface WeaveTile {
  /** Red and green: slope across and along. Blue: thread tone, 128 neutral. Alpha: how open the point lies, for shine. */
  image: Rgba
  /** Repeats of the weave across the tile. */
  repeats: number
}

/** Height 0..1 and tone -1..1 at a point given in repeats. `n` is the number of repeats, for wrapping noise. */
type Structure = (x: number, y: number, n: number) => [height: number, tone: number]

const TAU = Math.PI * 2
const fract = (x: number) => x - Math.floor(x)
const wrap = (i: number, n: number) => ((i % n) + n) % n
const hash = (x: number, y: number, seed = 0) => {
  let h = Math.imul(x + 1013, 374761393) ^ Math.imul(y + 7919, 668265263) ^ Math.imul(seed + 97, 2147483629)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const smooth = (t: number) => t * t * (3 - 2 * t)
/** Value noise that repeats after `nx` and `ny` cells. */
const noise = (x: number, y: number, nx: number, ny: number, seed = 0) => {
  const [ix, iy] = [Math.floor(x), Math.floor(y)]
  const [fx, fy] = [smooth(x - ix), smooth(y - iy)]
  const at = (a: number, b: number) => hash(wrap(a, nx), wrap(b, ny), seed)
  return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy
}
/** Distances to the nearest and second nearest scattered point, and the id of the nearest. */
const cells = (x: number, y: number, n: number, seed = 0): [number, number, number] => {
  let [d1, d2, id] = [9, 9, 0]
  const [ix, iy] = [Math.floor(x), Math.floor(y)]
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const [cx, cy] = [wrap(ix + i, n), wrap(iy + j, n)]
      const d = Math.hypot(ix + i + 0.15 + 0.7 * hash(cx, cy, seed) - x, iy + j + 0.15 + 0.7 * hash(cx, cy, seed + 1) - y)
      if (d < d1) {
        d2 = d1
        d1 = d
        id = hash(cx, cy, seed + 2)
      } else if (d < d2) d2 = d
    }
  return [d1, d2, id]
}

/** The two legs of a knitted stitch, leaning together like the letter V. */
const stitch = (x: number, y: number): number => {
  const w = fract(x) * 2 - 1
  const a = Math.abs(w)
  const t = fract(y - a * 0.55 + 0.1)
  const leg = Math.max(0, 1 - ((a - 0.5) / 0.52) ** 2)
  return Math.sqrt(leg) * (0.45 + 0.55 * Math.sin(Math.PI * t) ** 0.7)
}

/** Diagonal float of a twill: each thread passes over two and under one. */
const twill = (x: number, y: number, slope = 1) => 0.5 + 0.5 * Math.sin(TAU * (x + y * slope))

const STRUCTURES: Record<string, { size: number; repeats: number; depth: number; at: Structure }> = {
  jersey: { size: 256, repeats: 16, depth: 1, at: (x, y, n) => [stitch(x, y * 1.25) * (0.9 + 0.1 * noise(x * 3, y * 3, n * 3, n * 3)), 0.05 * (noise(x, y, n, n) - 0.5) + 0.12 * (stitch(x, y * 1.25) - 0.6)] },
  rib: {
    size: 256, repeats: 8, depth: 2.2,
    at: (x, y, n) => {
      const ridge = 0.5 + 0.5 * Math.cos(TAU * x)
      return [ridge ** 0.6 * 0.8 + 0.2 * stitch(x * 2, y * 2), 0.5 * (ridge ** 0.7 - 0.62) + 0.1 * (noise(x * 4, y * 4, n * 4, n * 4) - 0.5)]
    },
  },
  knit: {
    size: 512, repeats: 8, depth: 3.2,
    at: (x, y, n) => {
      const s = stitch(x, y)
      const w = fract(x) * 2 - 1
      // plies twist around each leg, loose fibres blur them
      const ply = 0.5 + 0.5 * Math.sin(TAU * (y * 4 + Math.sign(w) * fract(x) * 5))
      const fuzz = noise(x * 14, y * 14, n * 14, n * 14) * 0.6 + noise(x * 30, y * 30, n * 30, n * 30, 3) * 0.4
      return [s * (0.82 + 0.13 * ply) + 0.09 * fuzz, 0.75 * (s - 0.62) + 0.22 * (fuzz - 0.5) + 0.12 * (ply - 0.5) * s]
    },
  },
  denim: {
    size: 512, repeats: 32, depth: 1.1,
    at: (x, y, n) => {
      const t = twill(x, y)
      const warp = noise(Math.floor(x * 2) + 0.5, y * 0.35, n * 2, Math.round(n * 0.35), 5)
      const weft = noise(x * 0.35, Math.floor(y * 2) + 0.5, Math.round(n * 0.35), n * 2, 6)
      // the white weft shows between the dyed warp floats
      return [t * (0.75 + 0.25 * warp), (t < 0.32 ? 0.75 * (0.32 - t) * 2.2 : -0.1) + 0.22 * (warp - 0.5) + 0.12 * (weft - 0.5)]
    },
  },
  twill: { size: 256, repeats: 16, depth: 0.9, at: (x, y, n) => [twill(x, y) * (0.85 + 0.15 * noise(x * 2, y * 0.5, n * 2, n / 2)), 0.16 * (twill(x, y) - 0.5) + 0.16 * (noise(Math.floor(x * 2) + 0.5, y * 0.25, n * 2, n / 4) - 0.5)] },
  plain: {
    size: 256, repeats: 16, depth: 0.9,
    at: (x, y, n) => {
      const over = wrap(Math.floor(x * 2) + Math.floor(y * 2), 2)
      const [a, b] = [Math.sin(Math.PI * fract(x * 2)), Math.sin(Math.PI * fract(y * 2))]
      const thread = over ? a ** 0.6 * (0.55 + 0.45 * b) : b ** 0.6 * (0.55 + 0.45 * a)
      return [thread, 0.16 * (thread - 0.6) + 0.12 * (noise(x, y, n, n) - 0.5)]
    },
  },
  linen: {
    size: 512, repeats: 32, depth: 1.2,
    at: (x, y, n) => {
      // slubs: single threads swell and thin out along their length
      const warp = 0.65 + 0.7 * noise(Math.floor(x * 2) + 0.5, y * 0.4, n * 2, Math.round(n * 0.4), 1)
      const weft = 0.65 + 0.7 * noise(x * 0.4, Math.floor(y * 2) + 0.5, Math.round(n * 0.4), n * 2, 2)
      const over = wrap(Math.floor(x * 2) + Math.floor(y * 2), 2)
      const [a, b] = [Math.sin(Math.PI * fract(x * 2)), Math.sin(Math.PI * fract(y * 2))]
      const thread = over ? Math.min(1, a * warp) * (0.6 + 0.4 * b) : Math.min(1, b * weft) * (0.6 + 0.4 * a)
      return [thread, 0.25 * (thread - 0.55) + 0.24 * ((over ? warp : weft) - 1)]
    },
  },
  wool: {
    size: 256, repeats: 16, depth: 0.9,
    at: (x, y, n) => {
      const fuzz = noise(x * 5, y * 5, n * 5, n * 5) * 0.6 + noise(x * 9 + y * 3, y * 9, n * 9, n * 9, 4) * 0.4
      return [0.55 * twill(x, y) + 0.45 * fuzz, 0.2 * (fuzz - 0.5) + 0.08 * (twill(x, y) - 0.5) + 0.05 * (noise(Math.floor(x * 2), y * 0.5, n * 2, n / 2, 9) - 0.5)]
    },
  },
  satin: { size: 256, repeats: 16, depth: 0.25, at: (x, y, n) => [0.5 + 0.35 * Math.sin(TAU * x) + 0.15 * noise(x * 2, y * 0.25, n * 2, n / 4), 0.1 * (noise(x * 2, y * 0.25, n * 2, n / 4) - 0.5)] },
  velvet: { size: 256, repeats: 32, depth: 0.7, at: (x, y, n) => [noise(x * 2, y * 2, n * 2, n * 2), 0.16 * (noise(x * 2, y * 2, n * 2, n * 2, 2) - 0.5) + 0.12 * (noise(x / 4, y / 4, n / 4, n / 4, 3) - 0.5)] },
  corduroy: {
    size: 256, repeats: 8, depth: 3,
    at: (x, y, n) => {
      const ridge = Math.abs(Math.cos(Math.PI * x)) ** 0.7
      const pile = noise(x * 8, y * 6, n * 8, n * 6)
      return [ridge * (0.88 + 0.12 * pile), 0.9 * (ridge - 0.68) + 0.2 * (pile - 0.5)]
    },
  },
  leather: {
    size: 512, repeats: 20, depth: 1.5,
    at: (x, y, n) => {
      const bend = noise(x * 0.5, y * 0.5, n / 2, n / 2, 8) * 0.9
      const [d1, d2, id] = cells(x + bend, y + bend, n)
      const crack = Math.min(1, (d2 - d1) * 3.2)
      const [p1] = cells(x * 3, y * 3, n * 3, 20)
      const pore = Math.min(1, p1 * 3)
      return [smooth(crack) * (0.8 + 0.2 * id) * (0.85 + 0.15 * pore), 0.28 * (smooth(crack) - 0.75) + 0.12 * (id - 0.5)]
    },
  },
  suede: { size: 256, repeats: 32, depth: 0.8, at: (x, y, n) => [0.5 * noise(x * 2, y * 2, n * 2, n * 2) + 0.5 * noise(x, y, n, n, 2), 0.14 * (noise(x, y, n, n, 3) - 0.5) + 0.16 * (noise(x / 4, y / 4, n / 4, n / 4, 4) - 0.5)] },
  ripstop: {
    size: 256, repeats: 32, depth: 0.7,
    at: (x, y) => {
      const line = Math.max(Math.exp(-(((fract(x / 8) - 0.5) * 8) ** 2) * 2.2), Math.exp(-(((fract(y / 8) - 0.5) * 8) ** 2) * 2.2))
      const over = wrap(Math.floor(x) + Math.floor(y), 2)
      return [0.35 + 0.15 * over + 0.5 * line, 0.05 * over + 0.12 * line]
    },
  },
  sequin: {
    size: 512, repeats: 12, depth: 1,
    at: (x, y) => {
      const row = Math.floor(y * 2)
      const cx = x + (wrap(row, 2) ? 0.5 : 0)
      const d = Math.hypot(fract(cx) - 0.5, (fract(y * 2) - 0.35) * 0.5) * 2
      const id = hash(wrap(Math.floor(cx), 12), wrap(row, 24), 5)
      const id2 = hash(wrap(Math.floor(cx), 12), wrap(row, 24), 6)
      const tilt = (fract(cx) - 0.5) * (id - 0.5) * 2.4 + (fract(y * 2) - 0.5) * (id2 - 0.5) * 2.4
      return [d < 0.92 ? 0.6 + tilt : 0, d < 0.92 ? 0.5 * (id - 0.5) : -0.85]
    },
  },
  thread: { size: 64, repeats: 4, depth: 2, at: (x, y) => { const s = 0.5 + 0.5 * Math.sin(TAU * (x * 0.5 + y)); return [s, 0.4 * (s - 0.5)] } },
  rubber: { size: 128, repeats: 16, depth: 0.4, at: (x, y, n) => [noise(x, y, n, n), 0.1 * (noise(x, y, n, n, 2) - 0.5)] },
}

/** Removes slow changes of tone, which would show the repeat of the tile on a whole garment. */
function flatten(tone: Float32Array, size: number, radius: number): void {
  let slow = tone.slice()
  for (const across of [true, false, true, false]) {
    const next = new Float32Array(slow.length)
    for (let line = 0; line < size; line++) {
      const at = (i: number) => (across ? line * size + wrap(i, size) : wrap(i, size) * size + line)
      let sum = 0
      for (let i = -radius; i <= radius; i++) sum += slow[at(i)]
      for (let i = 0; i < size; i++) {
        next[at(i)] = sum / (2 * radius + 1)
        sum += slow[at(i + radius + 1)] - slow[at(i - radius)]
      }
    }
    slow = next
  }
  for (let i = 0; i < tone.length; i++) tone[i] -= slow[i]
}

const tiles = new Map<string, WeaveTile | null>()

/** The tile of a weave, or null for smooth materials. Made on first use and kept. */
export function weaveTile(weave: string): WeaveTile | null {
  const known = tiles.get(weave)
  if (known !== undefined) return known
  const structure = STRUCTURES[weave]
  if (!structure) {
    tiles.set(weave, null)
    return null
  }
  const { size, repeats, depth, at } = structure
  const image = rgba(size, size)
  const height = new Float32Array(size * size)
  const tone = new Float32Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [h, t] = at((x / size) * repeats, (y / size) * repeats, repeats)
      height[y * size + x] = h
      tone[y * size + x] = t
    }
  flatten(tone, size, Math.round(size / 14))
  // slope per repeat, so that depth means the same on every tile size
  const steep = ((size / repeats) * depth) / 8
  const h = (x: number, y: number) => height[wrap(y, size) * size + wrap(x, size)]
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * 0.5 * steep
      const dy = (h(x, y + 1) - h(x, y - 1)) * 0.5 * steep
      const l = Math.hypot(dx, dy, 1)
      const at4 = (y * size + x) * 4
      image.data[at4] = Math.round((-dx / l) * 127 + 128)
      image.data[at4 + 1] = Math.round((-dy / l) * 127 + 128)
      image.data[at4 + 2] = Math.max(0, Math.min(255, Math.round(tone[y * size + x] * 127 + 128)))
      image.data[at4 + 3] = Math.max(0, Math.min(255, Math.round(height[y * size + x] * 255)))
    }
  const tile = { image, repeats }
  tiles.set(weave, tile)
  return tile
}

let wrinkles: Rgba | null = null
/** Soft creases of worn cloth, repeating every 36 cm. Only the slopes are used. */
export function wrinkleTile(): Rgba {
  if (wrinkles) return wrinkles
  const size = 512
  const height = new Float32Array(size * size)
  const ridge = (x: number, y: number, n: number, seed: number) => 1 - Math.abs(noise(x * n, y * n, n, n, seed) * 2 - 1)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [u, v] = [x / size, y / size]
      const bend = noise(u * 4, v * 4, 4, 4, 11) * 0.12
      const mask = noise(u * 3, v * 3, 3, 3, 12)
      height[y * size + x] = ridge(u + bend, v - bend, 5, 13) ** 3 * mask * 3.4 + ridge(u - bend, v + bend, 11, 14) ** 3 * (1 - mask) * 1.5 + noise(u * 24, v * 24, 24, 24, 15) * 0.22
    }
  const image = rgba(size, size)
  const h = (x: number, y: number) => height[wrap(y, size) * size + wrap(x, size)]
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (h(x + 2, y) - h(x - 2, y)) * 1.7
      const dy = (h(x, y + 2) - h(x, y - 2)) * 1.7
      const l = Math.hypot(dx, dy, 1)
      image.data.set([Math.round((-dx / l) * 127 + 128), Math.round((-dy / l) * 127 + 128), 255, 255], (y * size + x) * 4)
    }
  return (wrinkles = image)
}

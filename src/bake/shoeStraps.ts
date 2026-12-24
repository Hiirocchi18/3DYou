/**
 * The straps of open shoes. What the photo shows of them has torn borders, because skin and leather are alike, and holes
 * where a buckle shines. Real straps are cut with straight edges, so seen from the side each one is a band between two
 * parallel lines. The few bands that explain the photo best are the shoe.
 */
import { clamp, lerp, smoothstep } from '@/core/linalg'

interface Band {
  /** Direction across the band in the side view, and where along it the band begins and ends, in metres. */
  dz: number
  dy: number
  from: number
  to: number
}

export interface StrapView {
  width: number
  height: number
  /** Share of leather, and how well it is known. */
  cover: Float32Array
  told: Float32Array
  /** Length and height of every texel in the frame of the shoe, in turns. */
  side: Float32Array
}

/** Every texel in the side view of the shoe. The sheet is built upwards, the picture downwards. */
export function sideOf(points: Float32Array, columns: number, rows: number, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height * 2)
  for (let y = 0; y < height; y++) {
    const v = (1 - y / (height - 1)) * rows
    const r = Math.min(rows - 1, Math.floor(v))
    for (let x = 0; x < width; x++) {
      const u = (x / (width - 1)) * columns
      const c = Math.min(columns - 1, Math.floor(u))
      const at = (row: number, column: number, k: number) => points[(row * (columns + 1) + column) * 3 + k]
      for (let k = 0; k < 2; k++) out[(y * width + x) * 2 + k] = lerp(lerp(at(r, c, 2 - k), at(r, c + 1, 2 - k), u - c), lerp(at(r + 1, c, 2 - k), at(r + 1, c + 1, 2 - k), u - c), v - r)
    }
  }
  return out
}

/** Width of the slope in the cover across an edge. The mesh is cut along it, and between its points only a slope tells where. */
const SOFT = 0.012

const BIN = 0.001
const SPAN = 400
/** Straps are not narrower than this, in bins, and rarely more than this many. */
const LEAST = 7
const MOST = 5

/** Under the arch one sees the edge of the insole, up to this height over it in metres, and between these shares of the way around from the tip. */
const EDGE = 0.055
const ARCH = [0.16, 0.36] as const
/** Straps this far in front, in metres, are the ones that hold the toes. No shoe stays on without, however little of them is seen. */
const TOES = 0.12

/** The band with the largest sum of gains. */
function bestBand(z: Float32Array, y: Float32Array, gain: Float32Array): { band: Band; sum: number } {
  const bins = new Float64Array(SPAN)
  let best = { band: { dz: 1, dy: 0, from: 0, to: 0 }, sum: 0 }
  const attempt = (angle: number) => {
    const [dz, dy] = [Math.cos(angle), Math.sin(angle)]
    bins.fill(0)
    for (let i = 0; i < gain.length; i++) if (gain[i]) bins[clamp(Math.floor((z[i] * dz + y[i] * dy) / BIN + SPAN / 3), 0, SPAN - 1)] += gain[i]
    // the best run of bins that is wide enough
    let [start, before] = [0, 0]
    const total = [0]
    for (let i = 0; i < SPAN; i++) total.push(total[i] + bins[i])
    for (let end = LEAST; end <= SPAN; end++) {
      if (total[end - LEAST] < before) [before, start] = [total[end - LEAST], end - LEAST]
      const sum = total[end] - before
      if (sum > best.sum) best = { sum, band: { dz, dy, from: (start - SPAN / 3) * BIN, to: (end - SPAN / 3) * BIN } }
    }
  }
  const rough = Math.PI / 18
  for (let a = 0; a < 18; a++) attempt(a * rough)
  const middle = Math.atan2(best.band.dy, best.band.dz)
  for (let a = -4; a <= 4; a++) attempt(middle + (a * rough) / 5)
  return best
}

const inside = ({ dz, dy, from, to }: Band, z: number, y: number) => {
  const at = z * dz + y * dy
  return Math.min(at - from, to - at)
}

export interface Straps {
  /** Share of leather with clean edges. */
  cover: Float32Array
  /** How much of the leather in the photo lies on the straps, and how much there is. */
  explained: number
  wanted: number
}

/** The upper row of the leather around the ankle. Bands have no ends, so nothing else would stop those that rise at the heel. */
function topOf(width: number, height: number, cover: Float32Array, told: Float32Array): Float32Array {
  const row = new Float32Array(width)
  const known = new Float32Array(width)
  for (let u = 0; u < width; u++)
    for (let v = 0; v < 0.45 * height && !known[u]; v++) if (told[v * width + u] > 0.4 && cover[v * width + u] > 0.6) [row[u], known[u]] = [v, 1]
  // the rows are ordered from the top, and the way around closes at the heel
  const reach = Math.round(width / 24)
  return row.map((_, u) => {
    let [sum, total] = [0, 0]
    for (let d = -width >> 1; d < width >> 1; d++) {
      const at = (u + d + 2 * width) % width
      const w = known[at] * (Math.exp(-((d / reach) ** 2)) + 1e-6)
      sum += w * row[at]
      total += w
    }
    return total ? sum / total : 0
  })
}

/** The straps, or nothing when the shoe is not made of a few of them. */
export function cutStraps({ width, height, cover, told, side }: StrapView): Straps | null {
  const step = 4
  const [z, y, gain]: number[][] = [[], [], []]
  for (let v = step >> 1; v < height; v += step)
    for (let u = step >> 1; u < width; u += step) {
      const i = v * width + u
      z.push(side[i * 2])
      y.push(side[i * 2 + 1])
      const way = Math.abs(u / width - 0.5)
      const insole = way > ARCH[0] && way < ARCH[1] && side[i * 2 + 1] - side[((height - 1) * width + u) * 2 + 1] < EDGE
      // what nobody has seen is rather skin
      gain.push((insole ? 0 : 1) * Math.min(1, told[i]) * (cover[i] - 0.5) * 2 - 0.02)
    }
  const [Z, Y, G] = [Float32Array.from(z), Float32Array.from(y), Float32Array.from(gain)]
  const wanted = G.reduce((sum, v) => sum + Math.max(0, v), 0)
  if (!wanted) return null
  const free = (bands: Band[]) => G.map((v, i) => (bands.some((b) => inside(b, Z[i], Y[i]) > 0) ? 0 : v))
  let bands: Band[] = []
  while (bands.length < MOST) {
    const { band, sum } = bestBand(Z, Y, free(bands))
    if (sum < 0.03 * wanted) break
    bands.push(band)
  }
  const least = (band: Band) => {
    let [sum, at] = [0, 0]
    for (let i = 0; i < G.length; i++) if (G[i] > 0 && inside(band, Z[i], Y[i]) > 0) [sum, at] = [sum + G[i], at + G[i] * Z[i]]
    return at > TOES * sum ? 0.025 : 0.07
  }
  // the first ones were chosen without knowing the later ones
  for (let round = 0; round < 3; round++)
    bands = bands.flatMap((_, k) => {
      const { band, sum } = bestBand(Z, Y, free(bands.filter((__, n) => n !== k)))
      if (sum < (round < 2 ? 0.025 : least(band)) * wanted) return []
      bands[k] = band
      return [band]
    })
  const got = G.reduce((sum, v, i) => sum + (bands.some((b) => inside(b, Z[i], Y[i]) > 0) ? v : 0), 0)
  if (got < 0.6 * wanted) return null
  // photos rarely show the back of a heel: leather that goes on until it is out of sight closes there
  for (const b of bands) {
    if (Math.abs(b.dz) < 0.7) continue
    const behind = (i: number) => (b.dz < 0 ? Z[i] * b.dz + Y[i] * b.dy > b.to : Z[i] * b.dz + Y[i] * b.dy < b.from)
    if (G.reduce((sum, v, i) => sum + (behind(i) ? Math.max(0, -v - 0.02) : 0), 0) > 0.03 * wanted || !G.some((_, i) => behind(i) && Z[i] < 0.03)) continue
    if (b.dz < 0) b.to = 1
    else b.from = -1
  }
  const out = new Float32Array(width * height)
  const top = topOf(width, height, cover, told)
  /** The strap around the ankle is the highest one that lies level. Leather of the heel stands up behind it and never in front. */
  const ankle = bands.filter((b) => b.dy > 0.85 && b.to > 0.07).reduce<Band | null>((high, b) => (!high || b.to > high.to ? b : high), null)
  /** Corners between two straps are cut round. */
  const round = 0.008
  for (let i = 0; i < out.length; i++) {
    const [z, y] = [side[i * 2], side[i * 2 + 1]]
    const row = (Math.floor(i / width) - top[i % width]) * 0.0005
    const strap = ankle ? inside(ankle, z, y) : -1
    const free = ankle ? ankle.to + 0.02 * (1 - smoothstep(0.05, 0.1, z)) - z * ankle.dz - y * ankle.dy : 1
    let d = -1
    for (const b of bands) {
      const e = b === ankle ? strap : Math.min(inside(b, z, y), row, free)
      const near = Math.max(0, round - Math.abs(d - e)) / round
      d = Math.max(d, e) + near * near * round * 0.25
    }
    out[i] = clamp(0.5 + d / SOFT, 0, 1)
  }
  return { cover: out, explained: got / wanted, wanted }
}

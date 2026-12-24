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

const BIN = 0.001
const SPAN = 400
/** Straps are not narrower than this, in bins, and rarely more than this many. */
const LEAST = 7
const MOST = 5

/** Share of the rows that lie at the sole. */
const EDGE = 0.17

/** The band with the largest sum of gains. */
function bestBand(z: Float32Array, y: Float32Array, gain: Float32Array): { band: Band; sum: number } {
  const bins = new Float64Array(SPAN)
  let best = { band: { dz: 1, dy: 0, from: 0, to: 0 }, sum: 0 }
  const attempt = (angle: number) => {
    const [dz, dy] = [Math.cos(angle), Math.sin(angle)]
    bins.fill(0)
    for (let i = 0; i < gain.length; i++) if (gain[i]) bins[clamp(Math.floor((z[i] * dz + y[i] * dy) / BIN + SPAN / 3), 0, SPAN - 1)] += gain[i]
    // the best run of bins that is wide enough
    let [sum, start, before] = [0, 0, 0]
    const total = [0]
    for (let i = 0; i < SPAN; i++) total.push(total[i] + bins[i])
    for (let end = LEAST; end <= SPAN; end++) {
      if (total[end - LEAST] < before) [before, start] = [total[end - LEAST], end - LEAST]
      sum = total[end] - before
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

/** Share of leather with clean edges, or nothing when the shoe is not made of a few straps. */
export function cutStraps({ width, height, cover, told, side }: StrapView): Float32Array | null {
  const step = 4
  const [z, y, gain]: number[][] = [[], [], []]
  for (let v = step >> 1; v < height; v += step)
    for (let u = step >> 1; u < width; u += step) {
      const i = v * width + u
      z.push(side[i * 2])
      y.push(side[i * 2 + 1])
      // what nobody has seen is rather skin, and right above the sole one sees its upper edge
      gain.push((v > height * (1 - EDGE) ? 0 : 1) * Math.min(1, told[i]) * (cover[i] - 0.5) * 2 - 0.02)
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
  // the first ones were chosen without knowing the later ones
  for (let round = 0; round < 3; round++)
    bands = bands.flatMap((_, k) => {
      const { band, sum } = bestBand(Z, Y, free(bands.filter((__, n) => n !== k)))
      if (sum < (round < 2 ? 0.025 : 0.07) * wanted) return []
      bands[k] = band
      return [band]
    })
  const got = G.reduce((sum, v, i) => sum + (bands.some((b) => inside(b, Z[i], Y[i]) > 0) ? v : 0), 0)
  if (got < 0.6 * wanted) return null
  const out = new Float32Array(width * height)
  /** Nothing stands up over the strap around the ankle. */
  const ankle = bands.filter((b) => Math.abs(b.dy) > 0.85).reduce<Band | null>((top, b) => (!top || Math.abs(b.dy < 0 ? b.from : b.to) > Math.abs(top.dy < 0 ? top.from : top.to) ? b : top), null)
  const above = (i: number) => (!ankle ? 1 : ankle.dy > 0 ? ankle.to - side[i * 2] * ankle.dz - side[i * 2 + 1] * ankle.dy : side[i * 2] * ankle.dz + side[i * 2 + 1] * ankle.dy - ankle.from)
  /** Corners between two straps are cut round. */
  const round = 0.008
  for (let i = 0; i < out.length; i++) {
    let d = -1
    for (const b of bands) {
      const e = inside(b, side[i * 2], side[i * 2 + 1])
      const near = Math.max(0, round - Math.abs(d - e)) / round
      d = Math.max(d, e) + near * near * round * 0.25
    }
    out[i] = smoothstep(-0.001, 0.001, Math.min(d, above(i)))
  }
  return out
}

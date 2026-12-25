/**
 * Finds what is worn around a bare wrist. Everything happens on the skin of the forearm laid out flat: a watch or a bracelet
 * is a band there that crosses all of the arm that the photo shows, looks unlike the skin and has skin on both of its sides.
 * Sleeves and gloves have skin on one side only, and shadows keep the hue of the skin.
 */
import { linearToLab, luminance } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import { AROUND, CELL, ROWS } from './wristTube'

/** What the photo shows on every cell of the tube. */
export interface Shown {
  /** Linear colour against a white surface in the light of the photo. */
  colors: Float32Array
  /** How well a cell is seen, 0 for those that are not. */
  seen: Float32Array
  /** Shares of skin and of clothes and other things, as the networks see them. */
  skin: Float32Array
  things: Float32Array
  /** The part of those things that is no cloth. */
  other: Float32Array
}

/** One bracelet or watch. Edges are rows of the tube, one per column. */
export interface Band {
  top: Float32Array
  bottom: Float32Array
  /** 1 for columns whose edges the photo shows. */
  known: Uint8Array
  /** How sure it is, 0 to 1. */
  proof: number
  /** How unlike what lies beside it every cell is. */
  strange: Float32Array
}

const rows = (metres: number) => Math.round(metres / CELL)
/** Lowest and tallest band, and what has to be bare beside it. */
const THIN = rows(0.002)
const TALL = rows(0.05)
const BARE = rows(0.007)
/** Skin that may show between the parts of one thing. */
const GAP = rows(0.0025)
/** Columns that have to be seen, about a fifth of the way around. */
const WIDE = Math.round(AROUND * 0.2)
/** Rings hang aslant, by so many rows to either side at most. */
const SLANT = rows(0.016)
const STEP = rows(0.004)
/** The darkest shade on skin, and the differences in colour that are not skin whatever the networks say. */
const USUAL = { shade: 0.4, clear: [13, 22] }
/** The same next to a bracelet that was found: people wear several. */
const BESIDE = { shade: 0.75, clear: [8, 14] }

/**
 * How unlike the skin around it every cell is, 0 to 1. Skin in shade is the same skin, down to the share `shade`
 * of its usual brightness.
 */
export function strangeness({ colors, seen, skin, things }: Shown, { shade, clear } = USUAL): Float32Array {
  const out = new Float32Array(AROUND * ROWS)
  const [w, h] = [16, 10]
  const [W, H] = [AROUND / w, Math.ceil(ROWS / h)]
  // the usual skin within three centimetres along the arm and a finger's breadth around it
  const usual = new Float32Array(W * H * 3).fill(NaN)
  const lists: [number, number, number, number][][] = Array.from({ length: W * H }, () => [])
  for (let y = 0; y < ROWS; y += 2)
    for (let x = 0; x < AROUND; x += 3) {
      const i = y * AROUND + x
      if (seen[i] < 0.5 || skin[i] < 0.6) continue
      const [r, g, b] = [colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]]
      lists[((y / h) | 0) * W + ((x / w) | 0)].push([luminance(r, g, b), r, g, b])
    }
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++)
      for (const reach of [[1, 5], [2, 9], [4, 14]]) {
        const all: [number, number, number, number][] = []
        for (let q = Math.max(0, j - reach[1]); q <= Math.min(H - 1, j + reach[1]); q++) for (let p = -reach[0]; p <= reach[0]; p++) all.push(...lists[q * W + ((i + p + W) % W)])
        if (all.length < 60) continue
        all.sort((a, b) => a[0] - b[0])
        const middle = all.slice(Math.floor(all.length * 0.4), Math.ceil(all.length * 0.7))
        for (let c = 0; c < 3; c++) usual[(j * W + i) * 3 + c] = middle.reduce((sum, v) => sum + v[c + 1], 0) / middle.length
        break
      }
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < AROUND; x++) {
      const i = y * AROUND + x
      const u = (((y / h) | 0) * W + ((x / w) | 0)) * 3
      if (!seen[i] || Number.isNaN(usual[u])) continue
      const [r, g, b] = [colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]]
      const k = clamp(luminance(r, g, b) / Math.max(1e-4, luminance(usual[u], usual[u + 1], usual[u + 2])), shade, 1.25)
      const [here, there] = [linearToLab(r, g, b), linearToLab(usual[u] * k, usual[u + 1] * k, usual[u + 2] * k)]
      const far = Math.hypot(here[0] - there[0], here[1] - there[1], here[2] - there[2])
      out[i] = Math.max(smoothstep(6, 12, far) * smoothstep(0.3, 0.6, things[i]), smoothstep(clear[0], clear[1], far))
    }
  return out
}

/** Rows by which a ring that hangs aslant is lower at every column. */
function slope(a: number, b: number): Int16Array {
  return Int16Array.from({ length: AROUND }, (_, x) => Math.round(a * Math.cos((x / AROUND) * 2 * Math.PI) + b * Math.sin((x / AROUND) * 2 * Math.PI)))
}

/** The mean of a map over every row of a tube that is cut aslant, and how many cells were seen there. */
function profile(map: Float32Array, seen: Float32Array, shift: Int16Array): { value: Float32Array; count: Float32Array } {
  const value = new Float32Array(ROWS)
  const count = new Float32Array(ROWS)
  for (let x = 0; x < AROUND; x += 2)
    for (let y = 0; y < ROWS; y++) {
      const q = y + shift[x]
      if (q < 0 || q >= ROWS) continue
      const i = q * AROUND + x
      if (!seen[i]) continue
      value[y] += map[i] * seen[i]
      count[y] += seen[i]
    }
  for (let y = 0; y < ROWS; y++) if (count[y] > 0) value[y] /= count[y]
  return { value, count }
}

/** `strange` is what `strangeness` says about the same cells. */
export function findBands(shown: Shown, strange: Float32Array): Band[] {
  const left = shown.seen.slice()
  const bands = search(shown, strange, left, 0.75)
  if (!bands.length) return besideSleeve(shown, strange)
  // a dark cord on dark skin looks like a shadow, but beside another bracelet it hardly is one
  return bands.length ? [...bands, ...search(shown, strangeness(shown, BESIDE), left, 0.9)] : bands
}

/** Least share of things that are no cloth in a band that touches a sleeve, and how tall it is at least. Without them it is a cuff or a blurred hem. */
const NO_CLOTH = 0.22
const CLEAR = rows(0.0045)

/** Beads right below a sleeve have skin on one side only, but unlike a cuff the networks see something else than cloth in them. */
function besideSleeve(shown: Shown, strange: Float32Array): Band[] {
  const { seen, skin, things, other } = shown
  const sleeve = things.map((v, i) => smoothstep(0.5, 0.7, v - other[i]))
  const beside: Shown = { ...shown, skin: skin.map((v, i) => Math.max(v, sleeve[i])) }
  return search(beside, strange.map((v, i) => v * (1 - sleeve[i])), seen.slice(), 0.85).filter(({ top, bottom, known }) => {
    let [sum, all, high, columns] = [0, 0, 0, 0]
    for (let x = 0; x < AROUND; x++) {
      if (!known[x]) continue
      high += bottom[x] - top[x]
      columns++
      for (let y = top[x]; y < bottom[x]; y++) {
        sum += other[y * AROUND + x]
        all++
      }
    }
    return columns > 0 && high / columns >= CLEAR && sum > NO_CLOTH * all
  })
}

/** The clearest band first, then what remains. Cells that were looked at are taken out of `left`. */
function search({ seen, skin }: Shown, strange: Float32Array, left: Float32Array, crossing: number): Band[] {
  const bands: Band[] = []
  for (let round = 0; round < 6; round++) {
    let best: { score: number; from: number; to: number; shift: Int16Array } | null = null
    for (let a = -SLANT; a <= SLANT; a += STEP)
      for (let b = -SLANT; b <= SLANT; b += STEP) {
        const shift = slope(a, b)
        const { value, count } = profile(strange, left, shift)
        for (const [from, to] of runs(value, count)) {
          // a cut that follows the band is sharper at both ends than one across it
          let sum = 0
          for (let y = from; y < to; y++) sum += value[y] - 0.45
          for (let q = 1; q <= 4; q++) sum -= (value[from - q] ?? 0) + (value[to - 1 + q] ?? 0)
          const score = sum - 0.03 * Math.hypot(a, b)
          if (!best || score > best.score) best = { score, from, to, shift }
        }
      }
    if (!best || best.score <= 0) break
    const band = edgesOf(best, strange, seen, skin, crossing)
    for (let x = 0; x < AROUND; x++) for (let y = Math.max(0, best.from + best.shift[x] - 2); y < Math.min(ROWS, best.to + best.shift[x] + 2); y++) left[y * AROUND + x] = 0
    if (band) bands.push(band)
  }
  return bands
}

/** Rows that lie closely together and are mostly unlike skin. */
function runs(value: Float32Array, count: Float32Array): [number, number][] {
  const out: [number, number][] = []
  let from = -1
  let last = -1
  const close = () => {
    if (from > 4 && last < ROWS - 5 && last + 1 - from >= THIN && last + 1 - from <= TALL) out.push([from, last + 1])
    from = -1
  }
  for (let y = 0; y < ROWS; y++) {
    if (count[y] * 2 >= WIDE && value[y] > 0.55) {
      if (from < 0) from = y
      last = y
    } else if (from >= 0 && y - last > GAP) close()
  }
  if (from >= 0) close()
  return out
}

/** The edges of a band in every column, or null when it is no ring around a bare arm. */
function edgesOf({ from, to, shift }: { from: number; to: number; shift: Int16Array }, strange: Float32Array, seen: Float32Array, skin: Float32Array, crossing: number): Band | null {
  const [top, bottom] = [new Float32Array(AROUND).fill(NaN), new Float32Array(AROUND).fill(NaN)]
  const known = new Uint8Array(AROUND)
  const cell = (x: number, y: number) => (y < 0 || y >= ROWS ? -1 : y * AROUND + x)
  const high = to - from
  /** Columns that are seen, those with something in them, and those with skin above and below. */
  let [columns, crossed, above, below] = [0, 0, 0, 0]
  const bare = (x: number, start: number, step: number) => {
    let [good, all] = [0, 0]
    for (let q = 3; q < 3 + BARE; q++) {
      const i = cell(x, start + q * step)
      if (i < 0 || !seen[i]) continue
      all++
      if (skin[i] > 0.45 && strange[i] < 0.5) good++
    }
    return all > BARE / 3 ? good / all : NaN
  }
  let [aboveSeen, belowSeen] = [0, 0]
  for (let x = 0; x < AROUND; x++) {
    let [sum, all] = [0, 0]
    for (let y = from; y < to; y++) {
      const i = cell(x, y + shift[x])
      if (i < 0 || seen[i] < 0.5) continue
      sum += strange[i]
      all++
    }
    if (all < high * 0.6) continue
    columns++
    if (sum < all * 0.45) continue
    crossed++
    // from the middle outwards until the skin begins, further than the mean of all columns when something is broader here
    let [a, b] = [from + shift[x], to - 1 + shift[x]]
    const isThing = (y: number) => {
      const i = cell(x, y)
      return i >= 0 && seen[i] > 0 && strange[i] > 0.5
    }
    const reach = Math.max(rows(0.004), Math.round(high * 0.6))
    for (let q = 0; q < reach && isThing(a - 1); q++) a--
    for (let q = 0; q < reach && isThing(b + 1); q++) b++
    while (a < b && !isThing(a)) a++
    while (b > a && !isThing(b)) b--
    top[x] = a
    bottom[x] = b + 1
    const [up, down] = [bare(x, a, -1), bare(x, b, 1)]
    // a sleeve beside the arm has no skin next to it, and says nothing about edges
    if (Math.max(up || 0, down || 0) > 0.5) known[x] = 1
    if (!Number.isNaN(up)) {
      aboveSeen++
      if (up > 0.6) above++
    }
    if (!Number.isNaN(down)) {
      belowSeen++
      if (down > 0.6) below++
    }
  }
  if (columns < WIDE) return null
  const [across, upper, lower] = [crossed / columns, above / Math.max(1, aboveSeen), below / Math.max(1, belowSeen)]
  if (across < crossing || upper < 0.6 || lower < 0.5 || aboveSeen < 0.5 * crossed || belowSeen < 0.3 * crossed) return null
  return { top, bottom, known, proof: across * Math.min(upper, lower), strange }
}

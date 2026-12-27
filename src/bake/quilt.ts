/**
 * Composes the side of the clothes that the photo does not show from patches of the side it does show (image
 * quilting, Efros and Freeman 2001). Only the detail is copied: folds, weave and print relative to the calm
 * tone around them, so that patches of a sunlit chest do not stand out on a shaded back. Patches come from
 * plain places, keep their distance to hems, and are chosen to continue their neighbours. The result is a
 * pointer for every cell: the picture itself is read from the photo only once, at full sharpness.
 */
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { Back } from './back'
import { blur, type Look } from './look'
import { softenRim } from './rim'
import { jumps } from './sew'

/** For every cell of a roll: up to two cells to copy from, and the share of the first. */
export interface Fill {
  c1: Float32Array
  r1: Float32Array
  c2: Float32Array
  r2: Float32Array
  /** Bit 0: the first source is mirrored around the limb, bit 1: the second. */
  flips: Uint8Array
  /** 0 to 1, or -1 where nothing is known at all. */
  share: Float32Array
  /** 0 where the sources lie on the same roll, otherwise the number of the other roll plus one. */
  other: Uint8Array
}

/** Lightness, two colours and two slopes. */
const CHANNELS = 5
/** Largest distance to a hem that patches keep, in cells. */
const HEM = 14
/** Cells of the overlap that are compared with every candidate. */
const SAMPLES = 220
/** Half the width of the soft border between patches, in cells. */
const FEATHER = 4

export function emptyFill(cells: number): Fill {
  return {
    c1: new Float32Array(cells),
    r1: new Float32Array(cells),
    c2: new Float32Array(cells),
    r2: new Float32Array(cells),
    flips: new Uint8Array(cells),
    share: new Float32Array(cells).fill(-1),
    other: new Uint8Array(cells),
  }
}

/** Pointers for a whole roll. Places the photo shows point at themselves. */
export function compose(look: Look, back: Back): Fill {
  const { columns: W, rows: H } = look.roll
  const cells = W * H
  const fill = emptyFill(cells)
  const detail = new Float32Array(cells * CHANNELS)
  const tone = new Float32Array(cells * 3)
  for (let i = 0; i < cells; i++) {
    if (back.label[i] < 0) continue
    const lab = linearToLab(back.tone[i * 3], back.tone[i * 3 + 1], back.tone[i * 3 + 2])
    for (let k = 0; k < 3; k++) tone[i * 3 + k] = lab[k] * (k ? 1 : 0.4)
    if (!look.known[i]) continue
    fill.c1[i] = i % W
    fill.r1[i] = (i / W) | 0
    fill.share[i] = 1
    for (let k = 0; k < 3; k++) detail[i * CHANNELS + k] = (look.lab[i * 3 + k] - lab[k]) * (k ? 1 : 0.8)
    detail[i * CHANNELS + 3] = look.around[i] * 14
    detail[i * CHANNELS + 4] = look.along[i] * 14
  }
  const [down, up] = hems(back.label, W, H)
  for (const garment of new Set(back.label)) {
    if (garment < 0) continue
    for (const label of clothsOf(back, look.known, garment)) {
      quilt({ look, label, garment, fill, detail, tone, down, up })
      spread(look, label, fill)
    }
  }
  softenRim(look, back.label, fill, back.tone)
  return fill
}

/** Fewer cells of a second cloth than this are noise. */
const SOME = 30
/** Stands in the labels for the other cloth of the same garment. */
const OTHER = -2

/**
 * A scarf on a coat, or the shirt in an open jacket, belongs to one garment with it, but each is filled from itself: a patch of
 * the coat would lie on the scarf like a dark tile. Returns the labels for each of the two, or once those of the garment itself.
 */
export function clothsOf({ label, tone }: Pick<Back, 'label' | 'tone'>, known: ArrayLike<number>, garment: number): Int8Array[] {
  const shown: number[] = []
  for (let i = 0; i < label.length; i++) if (known[i] && label[i] === garment) shown.push(i)
  if (!shown.length) return [label]
  const usual = [0, 1, 2].map((k) => shown.map((i) => tone[i * 3 + k]).sort((a, b) => a - b)[shown.length >> 1])
  const odd = Uint8Array.from(label, (l, i) => (l === garment && jumps(tone, i * 3, usual, 0) ? 1 : 0))
  if (shown.filter((i) => odd[i]).length < SOME) return [label]
  return [0, 1].map((side) => label.map((l, i) => (l === garment && odd[i] !== side ? OTHER : l)))
}

interface Work {
  look: Look
  label: Int8Array
  garment: number
  fill: Fill
  detail: Float32Array
  tone: Float32Array
  down: Uint8Array
  up: Uint8Array
}

interface Choice {
  column: number
  row: number
  mirrored: boolean
}

function quilt({ look, label, garment, fill, detail, tone, down, up }: Work): void {
  const { roll, known, mixed, firm } = look
  const { columns: W, rows: H } = roll
  const cells = W * H
  const clean = new Uint8Array(cells)
  const done = new Uint8Array(cells)
  let shown = 0
  let first = H
  let last = -1
  for (let i = 0; i < cells; i++) {
    if (label[i] !== garment) {
      done[i] = 1
      continue
    }
    if (known[i]) {
      clean[i] = 1 - mixed[i]
      done[i] = 1
      shown++
    } else {
      const r = (i / W) | 0
      first = Math.min(first, r)
      last = Math.max(last, r)
    }
  }
  if (shown < 200 || last < 0) return
  withoutTrim(clean, tone, shown)
  const now = detail.slice()
  const busy = edgeEnergy(detail, clean, W, H)
  const calm = quantile(busy, clean, 0.4)
  keepPlain(clean, busy, W, H, shown)
  const cleanSum = sums(clean, W, H)
  const busySum = sums(busy, W, H)

  // patches as large as the plain places allow
  const sizes = [56, 46, 38, 30, 24, 18, 14]
  const across = sizes.find((size) => size <= H && 2.2 * size < W && places(cleanSum, W, H, size) > 0.03) ?? 14
  const lap = Math.max(5, Math.round(across / 3))
  const tall = Math.min(H, across)
  const recent: (Choice & { at: number; top: number })[] = []
  const wrap = (c: number) => ((c % W) + W) % W

  const samples = new Int32Array(SAMPLES * 2)
  const wanted = new Float32Array(SAMPLES * CHANNELS)
  const search = (left: number, top: number): Choice | null => {
    // finished cells to match, and the box of the open ones
    const template: number[] = []
    let [k0, k1, r0, r1] = [across, -1, tall, -1]
    for (let r = 0; r < tall; r++)
      for (let k = 0; k < across; k++) {
        const i = (top + r) * W + wrap(left + k)
        if (label[i] !== garment) continue
        if (done[i] === 1) template.push(r, k, i)
        else {
          k0 = Math.min(k0, k)
          k1 = Math.max(k1, k)
          r0 = Math.min(r0, r)
          r1 = Math.max(r1, r)
        }
      }
    if (k1 < 0) return null
    // a few hundred of them, spread evenly and in mixed order, so that a poor match shows early
    const have = template.length / 3
    const count = Math.min(SAMPLES, have)
    for (let n = 0; n < count; n++) {
      const t = Math.floor((((n * 89) % count) / count) * have) * 3
      samples[n * 2] = template[t]
      samples[n * 2 + 1] = template[t + 1]
      for (let c = 0; c < CHANNELS; c++) wanted[n * CHANNELS + c] = now[template[t + 2] * CHANNELS + c]
    }
    const middle = (top + ((r0 + r1) >> 1)) * W + wrap(left + ((k0 + k1) >> 1))
    const area = (k1 - k0 + 1) * (r1 - r0 + 1)
    let best: Choice | null = null
    let least = Infinity
    const attempt = (column: number, row: number, mirrored: boolean, plain: number) => {
      const from = column + (mirrored ? across - 1 - k1 : k0)
      const c0 = from % W
      const full = windowSum(cleanSum, W, c0, row + r0, k1 - k0 + 1, r1 - r0 + 1) / area
      if (full < plain) return
      const at = (row + ((r0 + r1) >> 1)) * W + ((from + ((k1 - k0) >> 1)) % W)
      let fixed = 18 * Math.max(0, windowSum(busySum, W, c0, row + r0, k1 - k0 + 1, r1 - r0 + 1) / (area * calm) - 1)
      fixed += 0.15 * Math.abs(row - top) + (1 - full) * 200
      fixed += 3 * (Math.abs(down[at] - down[middle]) + Math.abs(up[at] - up[middle]))
      if (fixed >= least) return
      // the same cloth: compared in the middle and towards the four corners
      let off = 0
      for (let q = 0; q < 5; q++) {
        const dc = q === 4 ? 0 : (q & 1 ? 1 : -1) * ((k1 - k0) >> 2)
        const dr = (q === 4 ? 0 : (q & 2 ? 1 : -1) * ((r1 - r0) >> 2)) * W
        const i = at - (at % W) + ((at % W) + dc + W) % W + dr
        const j = middle - (middle % W) + ((middle % W) + (mirrored ? -dc : dc) + W) % W + dr
        const [x, y, z] = [tone[i * 3] - tone[j * 3], tone[i * 3 + 1] - tone[j * 3 + 1], tone[i * 3 + 2] - tone[j * 3 + 2]]
        off += Math.max(0, Math.sqrt(x * x + y * y + z * z) - 6)
      }
      fixed += 3 * off
      for (const q of recent) {
        if (Math.abs(wrap(q.at - left + W / 2) - W / 2) + Math.abs(q.top - top) > across * 3) continue
        const near = Math.max(Math.abs(q.column - column), Math.abs(q.row - row)) / across
        if (near < 0.6) fixed += 14 * (0.6 - near)
      }
      if (fixed >= least) return
      let sum = 0
      const limit = (least - fixed) * count
      for (let n = 0; n < count; n++) {
        const r = row + samples[n * 2]
        if (r < 0 || r >= H) continue
        const k = samples[n * 2 + 1]
        let c = column + (mirrored ? across - 1 - k : k)
        if (c >= W) c -= W
        const j = (r * W + c) * CHANNELS
        const o = n * CHANNELS
        const d0 = wanted[o] - detail[j]
        const d1 = wanted[o + 1] - detail[j + 1]
        const d2 = wanted[o + 2] - detail[j + 2]
        const d3 = wanted[o + 3] - (mirrored ? -detail[j + 3] : detail[j + 3])
        const d4 = wanted[o + 4] - detail[j + 4]
        sum += Math.min(900, d0 * d0 + d1 * d1 + d2 * d2) + d3 * d3 + d4 * d4
        if (sum > limit) return
      }
      least = fixed + (count ? sum / count : 0)
      best = { column, row, mirrored }
    }
    // from about the same height first; when that has nothing plain, from further up or down
    for (const [reach, plain, enough] of [[12, 0.97, 45], [48, 0.95, 60], [H, 0.93, Infinity], [H, 0.6, Infinity]] as const) {
      const step = reach <= 12 ? 4 : reach <= 48 ? 8 : 12
      for (let shift = -Math.floor(reach / step) * step; shift <= reach; shift += step) {
        const row = top + shift
        if (row + r0 < 0 || row + r1 >= H) continue
        for (let column = 0; column < W; column += 3) {
          attempt(column, row, false, plain)
          attempt(column, row, true, plain)
        }
      }
      const found = best as Choice | null
      if (!found) continue
      for (const [dc, dr] of [[-1, 0], [1, 0], [0, -1], [0, 1], [0, -2], [0, 2]]) if (found.row + dr + r0 >= 0 && found.row + dr + r1 < H) attempt(wrap(found.column + dc), found.row + dr, found.mirrored, plain)
      if (least < enough) break
    }
    return best
  }

  const lay = ({ column, row, mirrored }: Choice, left: number, top: number, side: 0 | 1) => {
    // k runs from the finished side into the open
    const cell = (k: number, r: number) => (top + r) * W + wrap(left + (side === 0 ? k : across - 1 - k))
    const source = (k: number, r: number) => {
      const q = side === 0 ? k : across - 1 - k
      return { c: (column + (mirrored ? across - 1 - q : q)) % W, r: row + r }
    }
    const error = (k: number, r: number) => {
      const i = cell(k, r)
      const s = source(k, r)
      if (label[i] !== garment || done[i] !== 1 || s.r < 0 || s.r >= H) return 0
      const j = (s.r * W + s.c) * CHANNELS
      let d = 0.5
      for (let c = 0; c < CHANNELS; c++) d += Math.abs(now[i * CHANNELS + c] - (c === 3 && mirrored ? -detail[j + 3] : detail[j + c]))
      return d
    }
    // finished cells at the side and at the top of the window
    const beside = Array.from({ length: tall }, (_, r) => {
      let k = 0
      while (k < across && done[cell(k, r)]) k++
      return k
    })
    const above = Array.from({ length: across }, (_, k) => {
      let r = 0
      while (r < tall && done[cell(k, r)]) r++
      return r
    })
    const cutSide = cut(tall, (r) => (beside[r] >= across ? -1 : beside[r]), lap, (r, k) => error(k, r))
    const cutTop = cut(across, (k) => (above[k] >= tall ? -1 : above[k]), lap, (k, r) => error(k, r))
    for (let r = 0; r < tall; r++)
      for (let k = 0; k < across; k++) {
        const i = cell(k, r)
        if (label[i] !== garment || firm[i]) continue
        const s = source(k, r)
        const j = s.r * W + s.c
        if (s.r < 0 || s.r >= H || !clean[j]) {
          // nothing to take here: the cells around it will do
          done[i] ||= 2
          continue
        }
        // distance behind the seam, in cells
        const depth = Math.min(k - cutSide[r], r - cutTop[k])
        const share = done[i] === 1 ? smoothstep(-FEATHER, FEATHER, depth) : 1
        if (share <= 0) continue
        if (share < 1) {
          if (fill.share[i] < 0.5) {
            fill.c1[i] = fill.c2[i]
            fill.r1[i] = fill.r2[i]
            fill.flips[i] = fill.flips[i] >> 1
          }
          fill.c2[i] = s.c
          fill.r2[i] = s.r
          fill.flips[i] = (fill.flips[i] & 1) | (mirrored ? 2 : 0)
          fill.share[i] = 1 - share
        } else {
          fill.c1[i] = s.c
          fill.r1[i] = s.r
          fill.flips[i] = mirrored ? 1 : 0
          fill.share[i] = 1
        }
        if (share > 0.5) for (let c = 0; c < CHANNELS; c++) now[i * CHANNELS + c] = c === 3 && mirrored ? -detail[j * CHANNELS + 3] : detail[j * CHANNELS + c]
        done[i] = 1
      }
  }

  const place = (left: number, top: number, side: 0 | 1) => {
    const best = search(left, top)
    if (best) {
      lay(best, left, top, side)
      recent.push({ ...best, at: left, top })
      if (recent.length > 24) recent.shift()
    }
    for (let r = 0; r < tall; r++) for (let k = 0; k < across; k++) done[(top + r) * W + wrap(left + k)] ||= 2
  }

  for (let top = Math.min(first, H - tall); ; top += tall - lap) {
    top = Math.min(top, H - tall)
    for (let guard = 0; guard < 120; guard++) {
      // the longest open stretch of this band, closed from both ends
      const span = longest(Array.from({ length: W }, (_, c) => {
        for (let r = 0; r < tall; r++) if (!done[(top + r) * W + c]) return true
        return false
      }))
      if (!span) break
      place(span.start - lap, top, 0)
      if (span.count > across - lap) place(span.start + span.count + lap - across, top, 1)
    }
    if (top >= H - tall || top + tall > last) break
  }
}

/** The cheapest line through an overlap: for every row the last cell of the finished side that is kept. */
function cut(length: number, end: (r: number) => number, lap: number, error: (r: number, k: number) => number): Float64Array {
  const out = new Float64Array(length).fill(-1)
  const ends = Array.from({ length }, (_, r) => end(r))
  const valid = ends.map((e) => e >= 0)
  const cost = Array.from({ length }, () => new Float64Array(lap + 1).fill(Infinity))
  const from = Array.from({ length }, () => new Int8Array(lap + 1))
  const place = (r: number, o: number) => ends[r] - 1 - o
  let last = -1
  for (let r = 0; r < length; r++) {
    if (!valid[r]) continue
    for (let o = 0; o <= lap; o++) {
      const k = place(r, o)
      if (k < -1) continue
      const own = k < 0 ? 0.2 : error(r, k)
      if (last < 0) {
        cost[r][o] = own
        continue
      }
      for (let p = 0; p <= lap; p++) {
        const slide = Math.abs(place(last, p) - k)
        const v = cost[last][p] + own + (slide > 2 ? (slide - 2) * 6 : slide * 0.5)
        if (v < cost[r][o]) {
          cost[r][o] = v
          from[r][o] = p
        }
      }
    }
    last = r
  }
  if (last < 0) return out
  let o = cost[last].indexOf(Math.min(...cost[last]))
  for (let r = last; r >= 0; r--) {
    if (!valid[r]) continue
    out[r] = place(r, o)
    o = from[r][o]
  }
  // rows that are finished all along take over the line of the nearest open row
  let near = NaN
  for (let r = length - 1; r >= 0; r--) {
    if (valid[r]) near = out[r]
    else if (!Number.isNaN(near)) out[r] = near
  }
  for (let r = 0; r < length; r++) {
    if (valid[r]) near = out[r]
    else if (out[r] === -1 && !Number.isNaN(near)) out[r] = near
  }
  return out
}

function longest(open: boolean[]): { start: number; count: number } | null {
  const n = open.length
  if (open.every(Boolean)) return { start: 0, count: n }
  let best: { start: number; count: number } | null = null
  for (let c = 0; c < n; c++) {
    if (!open[c] || open[(c + n - 1) % n]) continue
    let count = 1
    while (open[(c + count) % n]) count++
    if (!best || count > best.count) best = { start: c, count }
  }
  return best
}

/** Cells to the next garment below and above, up to HEM. The ends of a roll are no hems: the cloth goes on there. */
function hems(label: Int8Array, W: number, H: number): [Uint8Array, Uint8Array] {
  const down = new Uint8Array(W * H).fill(HEM)
  const up = new Uint8Array(W * H).fill(HEM)
  const change = (a: number, b: number) => label[a] !== label[b] && label[a] > -2 && label[b] > -2
  for (let i = W * (H - 1) - 1; i >= 0; i--) down[i] = change(i, i + W) ? 0 : Math.min(HEM, down[i + W] + 1)
  for (let i = W; i < W * H; i++) up[i] = change(i, i - W) ? 0 : Math.min(HEM, up[i - W] + 1)
  return [down, up]
}

/** Seams, pocket edges, prints: how much the detail changes from cell to cell. */
function edgeEnergy(detail: Float32Array, clean: Uint8Array, W: number, H: number): Float32Array {
  const out = new Float32Array(W * H)
  for (let r = 0; r < H - 2; r++)
    for (let c = 0; c < W; c++) {
      const i = r * W + c
      const x = r * W + ((c + 2) % W)
      const y = i + 2 * W
      if (!clean[i] || !clean[x] || !clean[y]) continue
      out[i] = Math.abs(detail[x * CHANNELS] - detail[i * CHANNELS]) + Math.abs(detail[y * CHANNELS] - detail[i * CHANNELS])
    }
  return blur(out, W, H, 1)
}

/** Distance in tone (lightness counts less) from which on cloth is a trim, and the largest share that one has of a garment. */
const FAR = 12
const TRIM = 0.08

/** Takes out narrow collars, cuffs and badges of another colour. A second cloth, as the shirt in a jacket, stays. */
function withoutTrim(clean: Uint8Array, tone: Float32Array, shown: number): void {
  const middle = [0, 1, 2].map((k) => quantile(Float32Array.from(clean, (_, i) => tone[i * 3 + k]), clean, 0.5))
  const far: number[] = []
  clean.forEach((yes, i) => {
    if (yes && Math.hypot(...middle.map((m, k) => tone[i * 3 + k] - m)) > FAR) far.push(i)
  })
  if (far.length < TRIM * shown) for (const i of far) clean[i] = 0
}

/** Takes out buttons, zips, pockets and prints: they sit in one place and must not turn up again on the back. */
function keepPlain(clean: Uint8Array, busy: Float32Array, W: number, H: number, shown: number): void {
  const usual = quantile(busy, clean, 0.5)
  const calm = blur(busy, W, H, 1)
  // when hardly anything is plain the pattern is the cloth itself: stripes, checks, knitwear
  for (const factor of [2.2, 3.2, 4.8]) {
    const marked = blur(calm.map((b, i) => (clean[i] && b > factor * usual + 1 ? 1 : 0)), W, H, 4)
    let left = 0
    for (let i = 0; i < marked.length; i++) if (clean[i] && marked[i] < 0.08) left++
    if (left < shown * 0.4) continue
    for (let i = 0; i < marked.length; i++) if (marked[i] >= 0.08) clean[i] = 0
    return
  }
}

/** Share of all windows of a size that hold nothing but plain cloth. */
function places(sum: Float64Array, W: number, H: number, size: number): number {
  let good = 0
  let all = 0
  for (let r = 0; r + size <= H; r += 4)
    for (let c = 0; c < W; c += 4) {
      all++
      if (windowSum(sum, W, c, r, size, size) > 0.97 * size * size) good++
    }
  return all ? good / all : 0
}

function quantile(values: Float32Array, where: Uint8Array, share: number): number {
  const list = Float64Array.from(values.filter((_, i) => where[i] > 0)).sort()
  return Math.max(0.3, list[Math.floor(list.length * share)] ?? 1)
}

/** Summed areas over the picture laid out twice side by side, so that windows may cross the back. */
function sums(values: ArrayLike<number>, W: number, H: number): Float64Array {
  const w = 2 * W + 1
  const out = new Float64Array(w * (H + 1))
  for (let r = 0; r < H; r++) {
    let row = 0
    for (let c = 0; c < 2 * W; c++) {
      row += values[r * W + (c % W)]
      out[(r + 1) * w + c + 1] = out[r * w + c + 1] + row
    }
  }
  return out
}

function windowSum(sum: Float64Array, W: number, c: number, r: number, across: number, tall: number): number {
  const w = 2 * W + 1
  return sum[(r + tall) * w + c + across] - sum[r * w + c + across] - sum[(r + tall) * w + c] + sum[r * w + c]
}

/** Cells without a pointer continue the one of the nearest cell that has one, or repeat it. */
export function spread({ roll, known }: Look, label: Int8Array, fill: Fill): void {
  const { columns: W, rows: H } = roll
  let front: number[] = []
  for (let i = 0; i < W * H; i++) if (label[i] >= 0 && fill.share[i] >= 0) front.push(i)
  while (front.length) {
    const next: number[] = []
    for (const i of front) {
      const c = i % W
      const r = (i / W) | 0
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (r + dr < 0 || r + dr >= H) continue
        const j = (r + dr) * W + ((c + dc + W) % W)
        if (label[j] !== label[i] || fill.share[j] >= 0) continue
        const second = fill.share[i] < 0.5
        const mirrored = second ? fill.flips[i] >> 1 : fill.flips[i] & 1
        const [sc, sr] = second ? [fill.c2[i], fill.r2[i]] : [fill.c1[i], fill.r1[i]]
        const to = (sc + (mirrored ? -dc : dc) + W) % W
        const further = sr + dr >= 0 && sr + dr < H && known[(sr + dr) * W + to] && label[(sr + dr) * W + to] === label[i]
        fill.c1[j] = further ? to : sc
        fill.r1[j] = further ? sr + dr : sr
        fill.flips[j] = mirrored
        fill.other[j] = fill.other[i]
        fill.share[j] = 1
        next.push(j)
      }
    }
    front = next
  }
}

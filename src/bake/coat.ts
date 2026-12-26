/**
 * Coats, open jackets and long cardigans hang from the shoulders and the hips and stand open in front. Painted onto the
 * legs they would look like a leotard, so below the hips they get a tube of their own, as a skirt does (`fitSkirt`), which
 * is cut open where the photo shows what is worn under it. The clothes below it are made as if there were no coat.
 */
import { smoothstep } from '@/core/linalg'
import type { FoundGarment } from '@/fit/garments'
import { isLeg, TRUNK } from '@/fit/shell'
import { apart, usualTones, type Back } from './back'
import type { Look } from './look'
import { CELL } from './unroll'

/** How far below the crotch a garment has to reach to hang as a coat, in metres. */
const REACH = 0.01
/** Fewest cells of it on the legs, and the least difference to what is worn there. */
const SHOWN = 160
const TWINS = 24
/** Rows over which the edge of an opening is evened out, and those that a single look at it may miss. */
const CALM = 24
/** Share of the rows of an opening whose edges are measured, and the most columns per row that they lean below. */
const STEADY = 0.7
const LEANS = 0.25
/** Fewest cells in a row that make an opening. */
const WIDE = 4
/** Distance over which the drawn edge is certain, in cells. */
const SURE = 7
/** Columns beside an opening in which its coat has to be seen, and how much further out it hangs otherwise, as a share of the way around. */
const BESIDE = 14
const ASIDE = 0.09

export interface Coat {
  garment: number
  /** Its lowest seen point at rest, in metres. */
  hem: number
}

/** The top that the photo shows hanging in front of or beside the legs, or null. */
export function coatIn(looks: Look[], garments: Pick<FoundGarment, 'slot'>[], crotch: number): Coat | null {
  const usual = usualTones(looks, garments.length)
  const bottom = garments.findIndex((g) => g.slot === 'bottom')
  if (bottom < 0) return null
  let best: Coat | null = null
  let most = SHOWN
  garments.forEach(({ slot }, garment) => {
    if (slot !== 'top' || apart(usual[garment], usual[bottom]) < TWINS) return
    const heights: number[] = []
    for (const { roll, known, label } of looks) {
      if (!isLeg(roll.part)) continue
      const { columns, rows, high, low } = roll
      for (let i = 0; i < known.length; i++) if (known[i] && label[i] === garment) heights.push(high - ((high - low) * (((i / columns) | 0) + 0.5)) / rows)
    }
    if (heights.length < most) return
    const hem = heights.sort((a, b) => a - b)[Math.floor(heights.length * 0.02)]
    if (hem > crotch - REACH) return
    most = heights.length
    best = { garment, hem }
  })
  return best
}

/** Takes the coat off the legs, so that the trousers go on below it, or an open shirt off everything. Changes `looks`. */
export function underCoat(looks: Look[], garment: number, everywhere = false): void {
  for (const { roll, known, firm, mixed, label, hint, torn } of looks) {
    if (!isLeg(roll.part) && !everywhere) continue
    for (let i = 0; i < known.length; i++) {
      if (hint?.[i] === garment + 1) hint[i] = 0
      if (torn?.[i] === garment + 1) torn[i] = 0
      if (label[i] !== garment) continue
      label[i] = -1
      known[i] = firm[i] = mixed[i] = 0
    }
  }
}

/** Columns per row by which an edge leans, at most as much as flaps that somebody pushes aside. */
function straight(values: number[], from: number, to: number): number {
  const n = Math.max(1, to - from)
  let [mean, top, all] = [0, 0, 0]
  for (let r = from; r < to; r++) mean += values[r] / n
  for (let r = from; r < to; r++) {
    const d = r - (from + to - 1) / 2
    top += d * (values[r] - mean)
    all += d * d
  }
  return all ? Math.min(LEANS, Math.max(-LEANS, top / all)) : 0
}

/** Left and right edge of the opening per row, in columns, or null where nothing below the coat was ever seen. */
export function openingOf(open: Uint8Array, W: number, H: number, from: number): { left: Float32Array; right: Float32Array } | null {
  const found: ([number, number] | null)[] = Array.from({ length: H }, (_, r) => {
    if (r < from) return null
    const columns: number[] = []
    for (let c = W >> 3; c < W - (W >> 3); c++) if (open[r * W + c]) columns.push(c)
    // what shows through once is noise
    return columns.length < WIDE ? null : [columns[Math.floor(columns.length * 0.03)], columns[Math.ceil(columns.length * 0.97) - 1] + 1]
  })
  const rows = found.flatMap((f, r) => (f ? [r] : []))
  if (rows.length < CALM) return null
  const [left, right] = [0, 1].map((side) => {
    const near = found.map((_, r) => {
      // rows that show nothing take the closest ones that do
      const list = rows.filter((q) => Math.abs(q - r) <= CALM)
      const few = list.length > 4 ? list : [...rows].sort((a, b) => Math.abs(a - r) - Math.abs(b - r)).slice(0, 9)
      return few.map((q) => found[q]![side]).sort((a, b) => a - b)[few.length >> 1]
    })
    // at the hem the corner of the coat and what shows below it mix, so the edge goes on as straight as it came down
    const until = rows[Math.floor(rows.length * STEADY)]
    const line = straight(near, Math.max(from, rows[0]), until)
    for (let r = until; r < H; r++) near[r] = near[until - 1] + line * (r - until + 1)
    return Float32Array.from(near, (_, r) => {
      let [sum, n] = [0, 0]
      for (let q = Math.max(from, r - CALM); q <= Math.min(H - 1, r + CALM); q++) {
        const w = CALM + 1 - Math.abs(q - r)
        sum += w * near[q]
        n += w
      }
      return n ? sum / n : near[r]
    })
  })
  return { left, right }
}

/** Columns by which trousers go on below the edge of an open coat, so that a straight edge leaves no gap between the two. */
const BELOW = 16
/** Columns by which such an edge moves at most into the coat. */
const NUDGE = 10

/** Lets the trousers go on a little below the coat on the trunk, for a layer in which the coat itself is not made. */
export function goesUnder({ roll: { columns: W, rows: H, triangle }, known, firm }: Pick<Look, 'roll' | 'known' | 'firm'>, { label, tone }: Pick<Back, 'label' | 'tone'>, trousers: number, coat: number, usual: number[]): void {
  for (let r = 0; r < H; r++) {
    const here = Array.from(label.subarray(r * W, (r + 1) * W))
    for (let c = 0; c < W; c++) {
      if (here[c] !== coat || triangle[r * W + c] < 0) continue
      const near = Array.from({ length: BELOW }, (_, d) => d + 1).some((d) => here[(c + d) % W] === trousers || here[(c + W - d) % W] === trousers)
      if (!near) continue
      const i = r * W + c
      label[i] = trousers
      known[i] = firm[i] = 0
      tone.set(usual, i * 3)
    }
  }
}

/** Evens out an edge, a column per row, by the places at which it lies, from the row `first` on. Changes `list`. */
export function evenInSpace(list: Float32Array, aside: Float32Array, triangle: ArrayLike<number>, W: number, first: number): void {
  const H = list.length
  const places = Array.from(list, (c, r) => {
    const i = r * W + Math.min(W - 1, Math.max(0, Math.round(c)))
    return triangle[i] < 0 ? NaN : aside[i]
  })
  for (let r = first; r < H; r++) {
    let [sum, n] = [0, 0]
    for (let q = Math.max(first, r - CALM); q <= Math.min(H - 1, r + CALM); q++) {
      // as far down as up, or the end of a leaning edge would bend
      if (Number.isNaN(places[q]) || Math.abs(q - r) > Math.min(r - first, H - 1 - r)) continue
      const w = CALM + 1 - Math.abs(q - r)
      sum += w * places[q]
      n += w
    }
    if (!n) continue
    let [best, least] = [list[r], Infinity]
    for (let c = W >> 3; c < W - (W >> 3); c++) {
      const i = r * W + c
      if (triangle[i] < 0 || Math.abs(c - list[r]) > W / 8) continue
      const off = Math.abs(aside[i] - sum / n)
      if (off >= least) continue
      // between two cells, or the edge would have a tooth in every row
      const wide = triangle[i + 1] < 0 || triangle[i - 1] < 0 ? 0 : (aside[i + 1] - aside[i - 1]) / 2
      const step = Math.abs(wide) > 1e-5 ? (sum / n - aside[i]) / wide : 0
      ;[best, least] = [c + 0.5 + Math.min(0.5, Math.max(-0.5, step)), off]
    }
    list[r] = best
  }
}

/**
 * Opens a coat in front, with a drawn edge. `row` is the first one of its tube. Where the trunk above it already shows the trousers,
 * number `below`, the same edge goes on there, or it would have a step where the tube begins. `aside` is how far to the side each cell
 * lies in space: the columns of the trunk run together towards the crotch, those of the tube do not.
 */
export function openCoat({ roll, known, firm, open }: Pick<Look, 'roll' | 'known' | 'firm' | 'open'>, back: Back, garment: number, row: number, below = -1, usual: number[] | null = null, aside: Float32Array | null = null): boolean {
  const { columns: W, rows: H, triangle } = roll
  if (roll.part !== TRUNK || !open) return false
  const { label } = back
  const shows = (r: number) => {
    let n = 0
    for (let c = W >> 3; c < W - (W >> 3); c++) if (label[r * W + c] === below) n++
    return n >= WIDE
  }
  let first = row
  while (below >= 0 && first > 0 && shows(first - 1)) first--
  const inside = first === row ? open : open.map((yes, i) => (i < row * W ? (i >= first * W && label[i] === below ? 1 : 0) : yes))
  const edges = openingOf(inside, W, H, first)
  if (!edges) return false
  // where the photo shows nothing of the coat beside the legs, they end there and not the coat, which hangs further out
  for (const [list, way] of [[edges.left, -1], [edges.right, 1]] as const) {
    let shown = 0
    for (let r = row; r < H; r++)
      for (let d = 0; d < BESIDE; d++) {
        const i = r * W + Math.min(W - 1, Math.max(0, Math.round(list[r]) + way * (d + 2)))
        if (!known[i] || label[i] !== garment) continue
        shown++
        break
      }
    if (shown < 0.3 * (H - row)) for (let r = row; r < H; r++) list[r] += way * ASIDE * W * smoothstep(row, row + CALM, r)
  }
  if (aside && first < row) for (const list of [edges.left, edges.right]) evenInSpace(list, aside, triangle, W, first)
  const edge = (back.edge ??= { garment, inside: new Float32Array(W * H), sure: new Float32Array(W * H) })
  for (let r = first; r < H; r++)
    for (let c = 0; c < W; c++) {
      const i = r * W + c
      if (triangle[i] < 0) continue
      // positive inside the cloth
      const off = Math.max(edges.left[r] - c - 0.5, c + 0.5 - edges.right[r])
      if (r < row) {
        // the shirt in the middle of the opening stays as it is
        const to = off >= 0 && label[i] === below ? garment : off < 0 && off > -NUDGE && label[i] === garment ? below : label[i]
        if (to !== label[i]) {
          label[i] = to
          known[i] = firm[i] = 0
          if (usual && to === garment) back.tone.set(usual, i * 3)
        }
      } else if (off < 0) {
        label[i] = -1
        known[i] = firm[i] = 0
      }
      edge.inside[i] = Math.min(1, Math.max(0, 0.5 + off / 4))
      edge.sure[i] = smoothstep(SURE + 3, SURE, Math.abs(off)) * smoothstep(first, first + 0.01 / CELL, r)
    }
  return true
}

/** Fewest cells of a row that show a sleeve for certain. */
const RING = 12

/**
 * Down to where the photo shows the sleeve of a jacket on an arm, there is only that sleeve: the vest under an open jacket
 * is seen beside an arm in front of the chest, but it does not come out of the sleeve. Changes the look and its back.
 */
export function onlySleeve({ roll: { columns: W, rows: H, triangle }, known, firm, label: seen }: Pick<Look, 'roll' | 'known' | 'firm' | 'label'>, { label, tone }: Pick<Back, 'label' | 'tone'>, garment: number, tops: ReadonlySet<number>, usual: number[]): void {
  let last = -1
  for (let r = 0; r < H; r++) {
    let cells = 0
    for (let i = r * W; i < (r + 1) * W; i++) if (known[i] && seen[i] === garment) cells++
    if (cells >= RING) last = r
  }
  for (let i = 0; i < (last + 1) * W; i++) {
    if (triangle[i] < 0 || label[i] === garment || !tops.has(label[i])) continue
    label[i] = garment
    known[i] = firm[i] = 0
    tone.set(usual, i * 3)
  }
}

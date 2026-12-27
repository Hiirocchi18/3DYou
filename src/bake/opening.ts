/**
 * An open jacket stays open behind a hand, a crossed arm or the chin. Where the photo shows the shirt in it in several places,
 * what lies hidden between them is shirt as well, between two edges that run from piece to piece. The same is true of a scarf
 * that hangs down over a coat. Stripes and prints are told apart by what the photo shows between them.
 */
import { linearToLab } from '@/core/image'
import { apart, foreignOf, type Back } from './back'
import { piecesOf } from './borders'
import type { Look } from './look'

/** Fewest cells of a piece, and of the largest one. */
const FEW = 60
const MAIN = 400
/** How far from the middle of the front an opening reaches, as a share of the girth. */
const ASIDE = 0.24
/** Rows below the neckline within which the opening has to begin. */
const NECK = 36
/** Cells beside an edge in which the jacket has to show. */
const BESIDE = 14
/** Largest share of the opening that may show the jacket instead. */
const STRANGE = 0.12
/** Fewest hidden cells in a row of the opening that are worth a look. */
const THIN = 4
/** Cells of a piece that stand for all of it when distances are measured. */
const SAMPLES = 90
/** Widest shadow line in rows between the shirt and what hides it. */
const LINE = 14
/** Rows at the ends of a piece that say little about its edges. */
const CORNER = 8
/** Rows over which the edges are calmed. */
const CALM = 6
/** Difference (Lab) from the jacket from which on a hidden cell beside the opening has a trace of the shirt. */
const TRACE = 4

/** Share of the way from one piece to the next that shows the jacket where it is closed. */
const CLOSED = 0.3

type Colour = [number, number, number]

/** The least and the largest row (1) or column (0) of some cells. */
function ends(cells: number[], W: number, rows: 0 | 1): [number, number] {
  let [least, most] = [Infinity, -Infinity]
  for (const i of cells) {
    const v = rows ? Math.floor(i / W) : i % W
    if (v < least) least = v
    if (v > most) most = v
  }
  return [least, most]
}

/** Goes on with the other cloth in the middle of the trunk where it is hidden. `usual` are the middle colours of the garments. Changes the tones, marks the shirt and returns how many cells were given to it. */
export function openBehind({ roll: { columns: W, rows: H, triangle }, known, own }: Pick<Look, 'roll' | 'known' | 'own'>, back: Pick<Back, 'label' | 'tone' | 'shirt'>, usual: number[][]): number {
  const { label, tone } = back
  const foreign = foreignOf({ known, label, tone }, usual)
  const inFront = (i: number) => Math.abs((i % W) / W - 0.5) < ASIDE
  let count = 0
  for (const garment of new Set(label)) if (garment >= 0 && usual[garment]) count += open(garment, usual[garment] as Colour)
  return count

  function open(garment: number, jacket: Colour): number {
    const odd = Uint8Array.from(foreign, (v, i) => (v > 0 && label[i] === garment && inFront(i) ? 1 : 0))
    const main = piecesOf(odd, label, W, H).areas.reduce<number[]>((best, { cells }) => (cells.length > best.length ? cells : best), [])
    if (main.length < MAIN) return 0
    // narrow strips of the shirt are hard to tell from the jacket in the calm tones, but not in the photo
    const like = share(jacket, colourOf(main, tone))
    const mine = Uint8Array.from(known, (k, i) => (k && label[i] === garment && inFront(i) && (odd[i] || like(own, i) > 0.5) ? 1 : 0))
    for (const { cells } of piecesOf(mine, label, W, H).areas) if (cells.length < FEW) for (const i of cells) mine[i] = 0
    const closed = (i: number) => known[i] > 0 && label[i] === garment && !mine[i] && !odd[i]
    const shirt = down(reach(main, mine, garment), (i) => triangle[i] >= 0 && label[i] === garment, closed)
    if (shirt.length < 2) return 0

    const rows: ({ from: number; to: number } | null)[] = new Array(H).fill(null)
    mine.fill(0)
    for (const cells of shirt) for (const i of cells) mine[i] = 1
    // a pattern can have the colour of the jacket, but the jacket does not lie amid the shirt
    amid(mine)
    const isJacket = (i: number) => known[i] > 0 && label[i] === garment && !mine[i] && !odd[i]
    const beside = (r: number, c: number, way: number) => Array.from({ length: BESIDE }, (_, d) => c + way * (d + 1)).some((x) => x >= 0 && x < W && isJacket(r * W + x))
    const edges = [new Float32Array(H).fill(NaN), new Float32Array(H).fill(NaN)]
    for (const cells of shirt) {
      const spans = new Map<number, [number, number]>()
      for (const i of cells) {
        const [r, c] = [(i / W) | 0, i % W]
        const span = spans.get(r)
        spans.set(r, span ? [Math.min(span[0], c), Math.max(span[1], c)] : [c, c])
        const row = (rows[r] ??= { from: c, to: c })
        row.from = Math.min(row.from, c)
        row.to = Math.max(row.to, c)
      }
      // what hides a piece rounds off its ends
      const round = spans.size > 3 * CORNER ? CORNER : 0
      for (const [r, [from, to]] of spans) {
        if (!spans.has(r - round) || !spans.has(r + round)) continue
        if (beside(r, from, -1) && !(edges[0][r] < from)) edges[0][r] = from
        if (beside(r, to, 1) && !(edges[1][r] > to)) edges[1][r] = to
      }
    }
    const top = rows.findIndex(Boolean)
    const end = rows.findLastIndex(Boolean)
    const neck = Array.from({ length: H }, (_, r) => r).find((r) => triangle[r * W + (W >> 1)] >= 0) ?? 0
    if (top - neck > NECK) return 0

    const lines = edges.map(straight)
    const [left, right] = lines.map((line, n) => calm(beyond(line, lines[1 - n], top, end), top, end))
    if (Number.isNaN(left[top]) || Number.isNaN(right[top])) return 0
    // towards the neck it only gets wider
    for (let r = Math.min(end, neck + NECK) - 1; r >= top; r--) {
      left[r] = Math.min(left[r], left[r + 1])
      right[r] = Math.max(right[r], right[r + 1])
    }

    const [inside, strange, unseen] = [new Float64Array(H), new Float64Array(H), new Float64Array(H)]
    const hidden: number[] = []
    const besides: number[] = []
    for (let r = 0; r <= end; r++) {
      const at = Math.max(top, r)
      let [from, to] = [Math.min(left[at], rows[r]?.from ?? W), Math.max(right[at], rows[r]?.to ?? 0)]
      const middle = (from + to) / 2
      const near = (to - from) * 0.2
      // the jacket that the photo shows at the sides keeps the opening from reaching further
      for (let c = Math.floor(middle - near); c > from; c--) if (isJacket(r * W + c)) from = c + 1
      for (let c = Math.ceil(middle + near); c < to; c++) if (isJacket(r * W + c)) to = c - 1
      for (let c = 0; c < W; c++) {
        const i = r * W + c
        if (triangle[i] < 0 || label[i] !== garment) continue
        const within = c >= from && c <= to
        if (!known[i]) {
          if (within) unseen[r]++
          ;(within ? hidden : besides).push(i)
        } else if (within) (isJacket(i) ? strange : inside)[r]++
      }
    }
    // what lies further down than the hidden places says nothing about them: the two ends of a scarf hang apart
    const until = unseen.findLastIndex((n) => n >= THIN) + 2 * BESIDE
    const sum = (list: Float64Array) => list.subarray(0, until).reduce((a, b) => a + b, 0)
    if (sum(strange) > STRANGE * sum(inside)) return 0

    const samples = shirt.map((cells) => ({ colour: colourOf(cells, own), size: Math.sqrt(cells.length), some: cells.filter((_, n) => n % Math.ceil(cells.length / SAMPLES) === 0) }))
    back.shirt ??= new Uint8Array(W * H)
    for (const i of hidden) back.shirt[i] = 1
    for (const cells of shirt) for (const i of cells) back.shirt[i] = 1
    for (const i of hidden) {
      const [r, c] = [(i / W) | 0, i % W]
      let all = 0
      const sum = [0, 0, 0]
      for (const { colour, size, some } of samples) {
        const far = some.reduce((least, j) => Math.min(least, Math.hypot(((j / W) | 0) - r, (j % W) - c)), Infinity)
        const weight = size / (far + CALM) ** 2
        all += weight
        for (let k = 0; k < 3; k++) sum[k] += weight * colour[k]
      }
      for (let k = 0; k < 3; k++) tone[i * 3 + k] = sum[k] / all
    }
    // and beside it lies the jacket, without a trace of the shirt
    for (const i of besides) if (apart(tone.subarray(i * 3, i * 3 + 3), jacket) > TRACE && like(tone, i) > 0.1) tone.set(jacket, i * 3)
    return hidden.length
  }

  /** Adds the cells to a set that it encloses. */
  function amid(set: Uint8Array): void {
    const outside = new Uint8Array(W * H)
    const front: number[] = []
    const visit = (i: number) => {
      if (i < 0 || i >= W * H || set[i] || outside[i]) return
      outside[i] = 1
      front.push(i)
    }
    for (let c = 0; c < W; c++) for (const r of [0, H - 1]) visit(r * W + c)
    for (let q = 0; q < front.length; q++) {
      const row = front[q] - (front[q] % W)
      const c = front[q] % W
      for (const j of [row + ((c + 1) % W), row + ((c + W - 1) % W), front[q] - W, front[q] + W]) visit(j)
    }
    for (let i = 0; i < W * H; i++) if (!outside[i] && known[i]) set[i] = 1
  }

  /** The pieces from the top on, up to where the photo shows the jacket closed below one: a scarf ends there, and a slit further down is none. */
  function down(pieces: number[][], cloth: (i: number) => boolean, closed: (i: number) => boolean): number[][] {
    const spans = pieces.map((cells) => {
      const [top, low] = ends(cells, W, 1)
      const across = (from: number, to: number) => ends(cells.filter((i) => i >= from * W && i < (to + 1) * W), W, 0)
      return { cells, top, low, first: across(top, top + CORNER), last: across(low - CORNER, low) }
    })
    const kept: typeof spans = []
    for (const piece of spans.sort((a, b) => a.top - b.top)) {
      const above = kept.reduce<(typeof spans)[number] | null>((a, b) => (a && a.low > b.low ? a : b), null)
      if (above && piece.top > above.low + LINE) {
        let [all, shut] = [0, 0]
        for (let r = above.low + 1; r < piece.top; r++) {
          const t = (r - above.low) / (piece.top - above.low)
          const [from, to] = [0, 1].map((n) => Math.round(above.last[n] * (1 - t) + piece.first[n] * t))
          for (let c = from; c <= to; c++) {
            if (!cloth(r * W + c)) continue
            all++
            if (closed(r * W + c)) shut++
          }
        }
        if (shut > CLOSED * all) break
      }
      kept.push(piece)
    }
    return kept.map(({ cells }) => cells)
  }

  /** The pieces that belong together: from one to the next leads a way that the photo does not show, if not for the shadow line below an arm. */
  function reach(main: number[], mine: Uint8Array, garment: number): number[][] {
    const { areas, of } = piecesOf(mine, label, W, H)
    const free = Uint8Array.from(known, (k, i) => (label[i] === garment && triangle[i] >= 0 && inFront(i) && (!k || mine[i]) ? 1 : 0))
    for (let c = 0; c < W; c++)
      for (let r = 0, last = -1; r < H; r++) {
        if (!free[r * W + c]) continue
        if (last >= 0 && r - last > 1 && r - last <= LINE) for (let q = last + 1; q < r; q++) free[q * W + c] = 1
        last = r
      }
    const met = new Uint8Array(W * H)
    const found = new Set<number>()
    const queue = main.slice()
    for (const i of queue) met[i] = 1
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q]
      if (of[i] >= 0) found.add(of[i])
      for (const j of [i + 1, i - 1, i - W, i + W]) {
        if (!free[j] || met[j]) continue
        met[j] = 1
        queue.push(j)
      }
    }
    return [...found].map((n) => areas[n].cells)
  }
}

const colourOf = (cells: number[], from: Float32Array) => [0, 1, 2].map((k) => cells.map((i) => from[i * 3 + k]).sort((a, b) => a - b)[cells.length >> 1]) as Colour

/** How far a colour lies on the way from one cloth to the other. Lightness counts less. */
function share(from: Colour, to: Colour): (colours: Float32Array, i: number) => number {
  const lab = (c: ArrayLike<number>) => {
    const [l, a, b] = linearToLab(c[0], c[1], c[2])
    return [l * 0.6, a, b]
  }
  const start = lab(from)
  const way = lab(to).map((v, k) => v - start[k])
  const length = way.reduce((s, v) => s + v * v, 1e-9)
  return (colours, i) => lab(colours.subarray(i * 3, i * 3 + 3)).reduce((s, v, k) => s + (v - start[k]) * way[k], 0) / length
}

/** Fills the gaps of a line in straight stretches. */
function straight(line: Float32Array): Float32Array {
  const out = line.slice()
  let last = -1
  line.forEach((v, r) => {
    if (Number.isNaN(v)) return
    if (last >= 0) for (let q = last + 1; q < r; q++) out[q] = line[last] + ((v - line[last]) * (q - last)) / (r - last)
    last = r
  })
  return out
}

/** Where only one edge can be seen, the other one mirrors it. Beyond both of them they go on level. */
function beyond(line: Float32Array, other: Float32Array, top: number, end: number): Float32Array {
  const out = line.slice()
  const first = line.findIndex((v) => !Number.isNaN(v))
  if (first < 0) return out
  const go = (r: number, way: number) => (out[r] = out[r - way] - (Number.isNaN(other[r] - other[r - way]) ? 0 : other[r] - other[r - way]))
  for (let r = first - 1; r >= top; r--) go(r, -1)
  for (let r = line.findLastIndex((v) => !Number.isNaN(v)) + 1; r <= end; r++) go(r, 1)
  return out
}

function calm(line: Float32Array, top: number, end: number): Float32Array {
  return line.map((v, r) => {
    if (r < top || r > end) return v
    let [sum, n] = [0, 0]
    for (let q = Math.max(top, r - CALM); q <= Math.min(end, r + CALM); q++) [sum, n] = [sum + line[q], n + 1]
    return sum / n
  })
}

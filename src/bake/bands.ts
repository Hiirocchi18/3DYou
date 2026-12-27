/**
 * Bands at the ends of clothes: cuffs and collars in another colour, stripes along a hem. They keep their distance
 * from the edge all around, so what the photo shows of them tells how they go on behind, and on the other limb.
 */
import { linearToLab } from '@/core/image'
import type { Back } from './back'
import type { Look } from './look'
import { ringsFrom } from './rim'

/** Rows above the hem in which bands are looked for. */
const TALL = 48
/** The same for a collar below the neckline, and how far down a neckline can lie. */
const COLLAR = 20
const NECK = 110
/** Cells beyond an edge that still belong to its band. */
const BEYOND = 3
/** Columns on both sides over which an edge is evened out: knitted ones are jagged. */
const EVEN = 5
/** Cells at the edge that the photo mixes with the skin beside it. */
const MIXED = 3
/** Columns that have to agree, and the share of all visible ones. */
const COLUMNS = 14
const AGREE = 0.42
/** Difference in Lab from the cloth above, and among cells of one band. */
const OTHER = 13
const SAME = 15

/** Colour per row above the hem, null where it is plain cloth, and how many columns tell so. */
interface Bands {
  colour: (number[] | null)[]
  /** The usual colour (Lab) of each row, bands or not. */
  rows?: (number[] | null)[]
  columns: number
  /** Rows by which each column of this limb has them lower than the others. */
  shift: Int8Array
}

const labOf = (c: ArrayLike<number>, o = 0) => linearToLab(c[o], c[o + 1], c[o + 2])
const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(0.6 * (a[0] - b[0]), a[1] - b[1], a[2] - b[2])
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]
const middle = (colours: number[][]) => [0, 1, 2].map((k) => median(colours.map((c) => c[k])))

/** Last row of a garment per column, -1 where it reaches the end of the roll or is not there. */
export function edgeRows(label: Int8Array, garment: number, W: number): Int16Array {
  const H = label.length / W
  const raw = Array.from({ length: W }, (_, c) => {
    for (let r = H - 2; r > 0; r--) if (label[r * W + c] === garment) return label[(r + 1) * W + c] === -1 ? r : -1
    return -1
  })
  return Int16Array.from(raw, (v, c) => {
    if (v < 0) return -1
    const near = Array.from({ length: 2 * EVEN + 1 }, (_, d) => raw[(c + d - EVEN + W) % W]).filter((r) => r >= 0 && Math.abs(r - v) < 12)
    return median(near)
  })
}

/**
 * Cells of a garment by their distance from its edge: at a hem the rows above it, at the neck rings around the opening, because
 * the band of a neckline that is cut like a V does not run level. Hems begin 3 cells beyond the edge, which the even line may miss by a little.
 */
export function cellsAt({ columns: W, rows: H, triangle }: Pick<Look['roll'], 'columns' | 'rows' | 'triangle'>, label: Int8Array, garment: number, neck: boolean): [cell: number, distance: number][] {
  const out: [number, number][] = []
  if (!neck) {
    edgeRows(label, garment, W).forEach((r, c) => {
      if (r < 0) return
      for (let d = -BEYOND; d < TALL; d++) {
        const i = (r - d) * W + c
        if (i >= 0 && i < label.length && label[i] === garment) out.push([i, d])
      }
    })
    return out
  }
  // the skin that is joined to the neck, and not that beside the armholes
  const above = new Uint8Array(W * H)
  for (let c = 0; c < W; c++) {
    let r = 0
    while (r < NECK && r < H && triangle[r * W + c] < 0) r++
    for (; r < NECK && r < H && label[r * W + c] === -1; r++) above[r * W + c] = 1
  }
  const { steps, from } = ringsFrom(above, (i) => triangle[i] >= 0 && label[i] === garment, W, H, 2 * COLLAR)
  for (let i = 0; i < W * H; i++) {
    if (!steps[i]) continue
    const across = Math.abs((i % W) - (from[i] % W))
    const d = Math.round(Math.hypot(Math.min(across, W - across), Math.floor(i / W) - Math.floor(from[i] / W))) - 1
    if (d < COLLAR) out.push([i, d])
  }
  return out
}

/** Most rows by which stripes run aslant to their hem, columns from which the stripes are read first, and those on both sides that agree on a shift. */
const ASLANT = 9
const BLOCK = 5
const ALIKE = 6

/**
 * Stripes hardly ever run exactly along the hem that was measured, and a thin one gets lost when columns are compared that
 * have it in different rows. How many rows lower each column shows them than those in the middle of what the photo shows.
 */
export function slantOf(cells: [cell: number, distance: number][], { roll: { columns: W }, known, own }: Pick<Look, 'roll' | 'known' | 'own'>): Int8Array {
  const shift = new Int8Array(W)
  const seen: (number[] | undefined)[][] = Array.from({ length: W }, () => [])
  for (const [i, d] of cells) if (d >= 0 && known[i]) seen[i % W][d] = labOf(own, i * 3)
  const full = seen.flatMap((list, c) => (list.filter(Boolean).length > TALL / 2 ? [c] : []))
  if (full.length < COLUMNS) return shift
  // a few columns in the middle tell what to look for, and all of them together what it really is
  const start = full[full.length >> 1]
  let usual: (number[] | undefined)[] = Array.from({ length: TALL }, (_, d) => {
    const list = Array.from({ length: 2 * BLOCK + 1 }, (_, k) => seen[(start + k - BLOCK + W) % W][d]).filter((l) => l !== undefined)
    return list.length ? middle(list) : undefined
  })
  for (let round = 0; round < 2; round++) {
    const raw = full.map((c) => {
      let [best, least] = [0, Infinity]
      for (let s = -ASLANT; s <= ASLANT; s++) {
        let [sum, n] = [0, 0]
        for (let d = 0; d < TALL; d++) {
          const [a, b] = [seen[c][d], usual[d + s]]
          if (!a || !b) continue
          sum += Math.min(SAME, apart(a, b))
          n++
        }
        const cost = n > TALL / 3 ? sum / n + 0.05 * Math.abs(s) : Infinity
        if (cost < least) [best, least] = [s, cost]
      }
      return best
    })
    full.forEach((c, k) => (shift[c] = median(raw.slice(Math.max(0, k - ALIKE), k + ALIKE + 1))))
    usual = Array.from({ length: TALL }, (_, d) => {
      const list = full.map((c) => seen[c][d - shift[c]]).filter((l) => l !== undefined)
      return list.length ? middle(list) : undefined
    })
  }
  // behind the limb they run back to a line level with the hem
  const done = new Set(full)
  for (let c = 0; c < W; c++) {
    if (done.has(c)) continue
    for (let d = 1; d < W / 4; d++) {
      const near = [(c + d) % W, (c - d + W) % W].find((o) => done.has(o))
      if (near === undefined) continue
      shift[c] = Math.round(shift[near] * (1 - d / (W / 4)))
      break
    }
  }
  return shift
}

function bandsOf(looked: Look, label: Int8Array, garment: number, neck: boolean): Bands {
  const { roll } = looked
  const cells = cellsAt(roll, label, garment, neck)
  const straight = bandsAt(looked, cells, new Int8Array(roll.columns), neck)
  // a cuff ends with its sleeve: only stripes further up run aslant
  if (neck || straight.colour[MIXED]) return straight
  const aslant = bandsAt(looked, cells, slantOf(cells, looked), neck)
  return aslant.colour.filter(Boolean).length > straight.colour.filter(Boolean).length ? aslant : straight
}

/** Rows beside a band over which its paler parts still belong to it, and how different they are at least, as a share of the usual. */
const BESIDE = 7
const PALE = 0.5

/** Knitted and woven bands have a pattern of their own, whose pale rows alone would pass for plain cloth: what lies between or beside strong rows joins them. */
export function joinBands(colour: (number[] | null)[], usual: (number[] | null)[], plain: number[]): void {
  const strong = colour.flatMap((c, d) => (c ? [d] : []))
  usual.forEach((c, d) => {
    if (!c || colour[d]) return
    const [above, below] = [strong.some((s) => s < d && d - s <= BESIDE), strong.some((s) => s > d && s - d <= BESIDE)]
    if ((above && below) || ((above || below) && apart(labOf(c), plain) > PALE * OTHER)) colour[d] = c
  })
}

/** The same for columns that are shifted against each other. */
function bandsAt({ roll: { columns: W }, known, own, mixed }: Look, cells: [cell: number, distance: number][], shift: Int8Array, neck: boolean): Bands {
  const tall = neck ? COLLAR : TALL
  const rows: number[][][] = Array.from({ length: tall }, () => [])
  const there = Array.from({ length: tall }, () => new Set<number>())
  for (const [i, off] of cells) {
    const d = off + shift[i % W]
    // right at the edge the picture mixes with skin
    if (off < 0 || d < 0 || d >= tall || !known[i] || (mixed[i] && off < 2)) continue
    rows[d].push([own[i * 3], own[i * 3 + 1], own[i * 3 + 2]])
    there[d].add(i % W)
  }
  const columns = Math.max(...there.map((r) => r.size))
  if (columns < COLUMNS) return { colour: rows.map(() => null), columns: 0, shift }
  const plain = labOf(middle(rows.slice(neck ? tall - 6 : tall / 2).flat()))
  const colour = rows.map((list, d) => {
    if (there[d].size < Math.max(COLUMNS, 0.5 * columns)) return null
    const usual = middle(list)
    const lab = labOf(usual)
    return apart(lab, plain) > OTHER && list.filter((c) => apart(labOf(c), lab) < SAME).length > AGREE * list.length ? usual : null
  })
  if (!neck) joinBands(colour, rows.map((list, d) => (there[d].size < Math.max(COLUMNS, 0.5 * columns) ? null : middle(list))), plain)
  // the last rows before the edge belong to the band beside them
  for (let d = MIXED - 1; d >= 0; d--) colour[d] ??= colour[d + 1] && (neck || !rows[d].length) ? colour[d + 1] : null
  // garments with stripes all over have no plain cloth to tell a band from
  if (colour.filter(Boolean).length > 0.75 * tall) return { colour: colour.map(() => null), columns, shift }
  return { colour, columns, shift, rows: rows.map((list, d) => (there[d].size < COLUMNS / 2 ? null : labOf(middle(list)))) }
}

/** How many times more columns the better seen limb has to show, and most rows by which the hem of the other one was guessed wrongly. */
const BETTER = 1.5
const GUESSED = 30
/** How well its traces have to fit to the bands of the better one (1 is the same course), and how strong they have to be (Lab, squared, over all rows). */
const FITS = 0.5
const TRACE = 400

/**
 * Both limbs have the same bands. The one of which the photo shows little gets those of the other, moved to where its own
 * traces of them are: its hem is often hidden and only guessed. Rows by which they lie higher there, or null.
 */
export function movedBands(mine: (number[] | null)[], best: (number[] | null)[]): number | null {
  // how much each row differs from the plain cloth, as traces are pale where the photo shows them from the side
  const course = (rows: (number[] | null)[]) => {
    const seen = rows.filter((l) => l !== null)
    const plain = [0, 1, 2].map((k) => median(seen.map((l) => l[k])))
    return rows.map((l) => l && [(l[0] - plain[0]) / 2, l[1] - plain[1], l[2] - plain[2]])
  }
  const [a, b] = [course(mine), course(best)]
  const power = (rows: (number[] | null)[]) => rows.reduce((sum, l) => sum + (l ? l[0] ** 2 + l[1] ** 2 + l[2] ** 2 : 0), 0)
  const scale = Math.sqrt(power(a) * power(b))
  if (power(a) < TRACE || power(b) < TRACE) return null
  let [found, most]: [number | null, number] = [null, FITS]
  for (let move = -GUESSED; move <= GUESSED; move++) {
    const fit = a.reduce((sum, l, d) => sum + (l && b[d - move] ? l.reduce((s, v, k) => s + v * (b[d - move]?.[k] ?? 0), 0) : 0), 0) / scale
    if (fit > most) [found, most] = [move, fit]
  }
  return found
}

/** Share of the usual brightness beside a collar below which it lies in the shade of the chin. */
const SHADE = 0.5
/** Largest share of the cloth beside a collar that counts as such a shade. */
const LITTLE = 0.35

/**
 * The chin throws a shade on the collar, in which a dark band and the cloth beside it run together into one dark patch. The
 * photo tells nothing about the cloth there, so what lies beside it goes on.
 */
function withoutChin({ roll, known, firm, soft }: Look, { label, tone }: Back, garment: number, colour: (number[] | null)[]): void {
  const last = colour.findLastIndex(Boolean)
  const beside = cellsAt(roll, label, garment, true).filter(([i, d]) => known[i] && d > last + 1)
  if (beside.length < COLUMNS * 4 || !soft) return
  const bright = (i: number) => 0.21 * soft[i * 3] + 0.72 * soft[i * 3 + 1] + 0.07 * soft[i * 3 + 2]
  const usual = median(beside.map(([i]) => bright(i)))
  const dark = beside.filter(([i]) => bright(i) < SHADE * usual)
  if (!dark.length || dark.length > LITTLE * beside.length) return
  const plain = [0, 1, 2].map((k) => median(beside.map(([i]) => soft[i * 3 + k])))
  for (const [i] of dark) {
    known[i] = firm[i] = 0
    tone.set(plain, i * 3)
  }
}

/** Lets the bands of one garment run around both limbs of a pair, or around the neck, where the photo does not show them. */
export function runBands(looks: Look[], backs: Back[], garment: number, neck = false): void {
  const found = looks.map((look, n) => (look.known.length > 1 ? bandsOf(look, backs[n].label, garment, neck) : null))
  const best = found.reduce((a, b) => ((b?.columns ?? 0) > (a?.columns ?? 0) ? b : a), null)
  if (!best?.colour.some(Boolean)) return
  looks.forEach(({ roll, known }, n) => {
    const { label, tone } = backs[n]
    if (known.length < 2) return
    const traces = found[n]
    const moved = traces?.rows && best.rows && best.columns > BETTER * traces.columns ? movedBands(traces.rows, best.rows) : null
    const mine = moved === null && traces?.colour.some(Boolean) ? traces : null
    const { colour } = mine ?? best
    const painted = (backs[n].painted ??= new Uint8Array(known.length))
    if (neck) withoutChin(looks[n], backs[n], garment, colour)
    // the collar of a jacket ends where the shirt in it begins
    const { shirt } = backs[n]
    const open = shirt && Uint8Array.from({ length: roll.columns }, (_, c) => (Array.from({ length: NECK }, (_, r) => r * roll.columns + c).some((i) => shirt[i]) ? 1 : 0))
    for (const [i, d] of cellsAt(roll, label, garment, neck)) {
      const band = colour[Math.max(0, d + (mine?.shift[i % roll.columns] ?? 0) - (moved ?? 0))]
      if (!band || known[i] || roll.triangle[i] < 0 || (neck && open?.[i % roll.columns])) continue
      tone.set(band, i * 3)
      painted[i] = 1
    }
  })
}

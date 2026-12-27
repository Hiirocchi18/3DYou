/** Which cells of the rolled out photo belong to a garment, with a margin below the garments that lie over it. */
import type { FoundGarment } from '@/fit/garments'
import { isFoot, LEG_L, LEG_R, TRUNK } from '@/fit/shell'
import { apart, emptyBack, type Back } from './back'
import { evenEdge, evenOnBody, pastTheEnd } from './edge'
import { frayOf, type Fray } from './fray'
import type { Look } from './look'
import { emptyFill, type Fill } from './quilt'
import { ringsFrom } from './rim'
import { CELL, rowAt, type Roll, type Unrolled } from './unroll'

/** How far garments go on below the ones above them, in metres. */
const OVERLAP = 0.08
/** The same to its sides, in cells. */
const SIDE = 14
/** Height of the waist as a multiple of that of the crotch. */
const WAIST = 1.27

/** One roll of one garment: which cells it covers and where their picture comes from. */
export interface Cut {
  /** 0 outside, 1 seen or filled, 2 below another garment. */
  cover: Uint8Array
  /** Cells below the hem of the garment above. */
  under: Uint8Array
  fill: Fill
  /** The cell whose tone each cell takes, -1 where the copied place keeps its own. */
  as: Int32Array
  /** How far each cell lies inside (up to 1) or outside (down to 0) of the edge, which is at `CUT`. */
  mask: Float32Array
  /** Torn places, where each pixel decides what is cloth. */
  fray?: Fray | null
}

function copyFill(f: Fill): Fill {
  return { c1: f.c1.slice(), r1: f.r1.slice(), c2: f.c2.slice(), r2: f.r2.slice(), flips: f.flips.slice(), share: f.share.slice(), other: f.other.slice() }
}

/** Gives the coordinates on the body of the cells of a roll, once it is known which cells the garment covers. */
export type Places = (covers: Uint8Array[]) => (part: number) => Float32Array[]

/** Cells of one garment on every roll, with a margin below the garments that lie over it. */
export function cutsOf(index: number, garment: FoundGarment, all: FoundGarment[], backs: Back[], fills: Fill[], unrolled: Unrolled, looks: Look[], crotch: number, places: Places): Cut[] {
  const above = all.map((g) => g.layer > garment.layer)
  const tones: [part: number, cell: number, from: number][] = []
  const cuts = looks.map(({ roll }, part): Cut => {
    const { columns: W, rows: H } = roll
    const { label } = backs[part]
    const cover = Uint8Array.from(label, (l) => (l === index ? 1 : 0))
    const under = new Uint8Array(W * H)
    let fill = fills[part]
    // feet are rolled out along the foot: "above" means nothing there
    if (!isFoot(part)) {
      const reach = Math.round(OVERLAP / CELL)
      for (let c = 0; c < W; c++)
        for (let r = 1; r < H; r++) {
          const hem = r * W + c
          if (label[hem] !== index || label[hem - W] < 0 || !above[label[hem - W]]) continue
          if (fill === fills[part]) fill = copyFill(fill)
          for (let d = 1; d <= reach && r - d >= 0; d++) {
            const i = hem - d * W
            if (label[i] < 0 || !above[label[i]]) break
            let from = hem + (d - 1) * W
            if (from >= W * H || label[from] !== index) from = hem
            cover[i] = 2
            under[i] = d
            point(fill, i, fills[part], from)
            tones.push([part, i, from])
          }
        }
      // and to the sides, below the front edges of an open jacket
      const { steps, from: near } = ringsFrom(cover.map((v) => (v === 1 ? 1 : 0)), (i) => label[i] >= 0 && above[label[i]], W, H, SIDE)
      for (let i = 0; i < cover.length; i++) {
        if (!steps[i] || cover[i]) continue
        if (fill === fills[part]) fill = copyFill(fill)
        cover[i] = 2
        under[i] = steps[i]
        point(fill, i, fills[part], near[i])
        tones.push([part, i, near[i]])
      }
    }
    return { cover, under, fill, as: Int32Array.from(label, (_, i) => i), mask: new Float32Array(0) }
  })
  // below a dress or a long top it reaches the waist on the seat
  if (garment.slot === 'bottom' && (unrolled.skirt?.garment ?? index) === index) raise(index, above, cuts, backs, fills, looks, crotch)
  for (const [part, i, from] of tones) cuts[part].as[i] = from
  const placed = places(cuts.map(({ cover }) => cover))
  cuts.forEach((cut, part) => {
    finish(cut, looks[part], fills[part], index, () => placed(part), backs[part].edge)
    if (garment.slot !== 'shoes' && garment.slot !== 'socks') tear(cut, looks[part], backs[part].label, index)
  })
  return cuts
}

/** Torn places show their own picture, frayed rims included. */
function tear(cut: Cut, look: Look, label: Int8Array, index: number): void {
  cut.fray = cut.cover.includes(1) ? frayOf(look, label, index) : null
  if (!cut.fray) return
  const { columns: W } = look.roll
  look.torn ??= new Uint8Array(look.known.length)
  const { fill, as } = cut
  for (let i = 0; i < label.length; i++) {
    if (!cut.fray.zone[i]) continue
    look.torn[i] = index + 1
    fill.c1[i] = i % W
    fill.r1[i] = (i / W) | 0
    fill.flips[i] = fill.other[i] = 0
    fill.share[i] = 1
    as[i] = i
  }
}

/** The share of cloth around a place at which the garment ends: a millimetre inside its border, so that the border itself never shows. */
const INSIDE = 0.55
/** How far cloth is mirrored outwards over the uncertain cells at an edge, in cells. */
const REACH = 12
/** Columns to both sides of a drawn edge in which its cloth has to lie. */
const DRAWN = 12
/** How far off the border between two garments may lie, in cells. */
const OFF = 4
/** Difference (Lab) from which on cloth further inside is of another colour than that at the edge. */
const ANOTHER = 14

/**
 * The edge of a garment as an even line, and clean cloth up to it and beyond: right at the edge the picture mixes
 * cloth with skin and background, so these cells take what lies as far inside.
 */
function finish(cut: Cut, { roll, mixed, soft: calm, known, label, lab }: Look, own: Fill, index: number, places: () => Float32Array[], drawn?: Back['edge']): void {
  const { columns: W, rows: H, triangle } = roll
  if (triangle.length < 2) {
    cut.mask = new Float32Array(1)
    return
  }
  if (!cut.cover.some((v) => v)) {
    cut.mask = new Float32Array(W * H)
    return
  }
  // hems are lines, not staircases
  const open = (i: number) => triangle[i] >= 0
  const soft = pastTheEnd(evenOnBody(cut.cover, open, places(), W, H), open, W, H)
  cut.mask = evenEdge(soft, open, W, H, INSIDE)
  // a drawn edge ends with the cloth: below the hem there is nothing to draw
  const beyond = (i: number) => {
    const row = i - (i % W)
    for (let d = 0; d <= DRAWN; d++) if (cut.cover[row + ((i + d) % W)] || cut.cover[row + ((i + W - d) % W)]) return false
    return true
  }
  if (drawn?.garment === index) cut.mask = cut.mask.map((m, i) => (drawn.sure[i] && !beyond(i) ? m + (drawn.inside[i] - m) * drawn.sure[i] : m))
  // beside another garment or skin the measured border may lie a few cells off, and would show the colour of that
  const { steps: beside } = ringsFrom(known.map((k, i) => (k && label[i] !== index ? 1 : 0)), (i) => known[i] > 0 && label[i] === index, W, H, OFF)
  // below the garment above, a cell is as good as the one that it was copied from
  const doubtful = (i: number) => i >= 0 && (mixed[i] || beside[i])
  const good = Uint8Array.from(cut.cover, (v, i) => (v && !doubtful(v === 1 ? i : cut.as[i]) && cut.fill.share[i] >= 0 ? 1 : 0))
  if (!good.includes(1)) return
  const nearest = new Int32Array(W * H).fill(-1)
  const steps = new Uint8Array(W * H)
  let front: number[] = []
  good.forEach((g, i) => {
    if (!g) return
    nearest[i] = i
    front.push(i)
  })
  const wrapped = (d: number) => ((((d + W / 2) % W) + W) % W) - W / 2
  const away = (i: number, j: number) => wrapped((i % W) - (j % W)) ** 2 + (((i / W) | 0) - ((j / W) | 0)) ** 2
  // a thin stripe beside the hem hides in the average around it
  const differs = (a: number, b: number) => apart(lab.subarray(a * 3, a * 3 + 3), lab.subarray(b * 3, b * 3 + 3)) > ANOTHER
  const crosses = (j: number, n: number) => (calm[j * 3] && calm[n * 3] && apart(calm.subarray(j * 3, j * 3 + 3), calm.subarray(n * 3, n * 3 + 3)) > ANOTHER) || [j - 2 * W, j - W, j, j + W, j + 2 * W].some((k) => k >= 0 && k < W * H && known[k] && differs(k, n))
  const from = cut.fill === own ? own : copyFill(cut.fill)
  if (cut.fill === own) cut.fill = copyFill(own)
  for (let step = 1; step <= REACH && front.length; step++) {
    const next: number[] = []
    for (const i of front) {
      const row = i - (i % W)
      for (const j of [row + ((i + 1) % W), row + ((i + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= W * H || triangle[j] < 0 || good[j]) continue
        if (nearest[j] >= 0 && (steps[j] < step || away(j, nearest[j]) <= away(j, nearest[i]))) continue
        if (nearest[j] < 0) next.push(j)
        nearest[j] = nearest[i]
        steps[j] = step
      }
    }
    front = next
  }
  for (let i = 0; i < W * H; i++) {
    if (good[i] || nearest[i] < 0 || (cut.mask[i] < 0.05 && !cut.cover[i])) continue
    const n = nearest[i]
    const r = 2 * ((n / W) | 0) - ((i / W) | 0)
    const c = ((((n % W) - wrapped((i % W) - (n % W))) % W) + W) % W
    const across = r * W + c
    // mirroring stays within a narrow cuff, or the stripes above it would show up in its edge
    const twin = r >= 0 && r < H && good[across] && !crosses(across, n) ? across : n
    point(cut.fill, i, from, twin)
    cut.as[i] = cut.as[twin]
  }
}

const point = (to: Fill, i: number, from: Fill, j: number) => {
  for (const key of ['c1', 'r1', 'c2', 'r2', 'flips', 'share', 'other'] as const) to[key][i] = from[key][j]
}

/** Trousers and skirts reach the waist, even when a long top hides their upper end. */
function raise(index: number, above: boolean[], cuts: Cut[], backs: Back[], fills: Fill[], looks: Look[], crotch: number): void {
  const trunk = looks[TRUNK].roll
  const { columns: W, rows: H } = trunk
  const waist = Math.round(rowAt(trunk, WAIST * crotch))
  const { label } = backs[TRUNK]
  for (let c = 0; c < W; c++) {
    let hem = -1
    for (let r = Math.max(0, waist); r < H && hem < 0; r++) if (cuts[TRUNK].cover[r * W + c]) hem = r
    if (hem === waist) continue
    if (cuts[TRUNK].fill === fills[TRUNK]) cuts[TRUNK].fill = copyFill(fills[TRUNK])
    const { fill, cover, under } = cuts[TRUNK]
    for (let r = Math.max(0, waist); r < (hem < 0 ? H : hem); r++) {
      const i = r * W + c
      if (label[i] < 0 || !above[label[i]]) continue
      if (hem >= 0) {
        // go on mirroring what is there
        const from = Math.min(H - 1, 2 * hem - r) * W + c
        const j = cover[from] ? from : hem * W + c
        point(fill, i, fill, j)
        cuts[TRUNK].as[i] = cuts[TRUNK].as[j]
      } else {
        const leg = c >= W / 2 ? LEG_L : LEG_R
        const { columns, rows } = looks[leg].roll
        const across = Math.min(columns - 1, Math.floor(((c + 0.5) / W) * columns))
        let start = -1
        for (let q = 0; q < rows && start < 0; q++) if (backs[leg].label[q * columns + across] === index) start = q
        if (start < 0) continue
        const down = Math.min(rows - 1, start + H - r)
        const from = (backs[leg].label[down * columns + across] === index ? down : start) * columns + across
        point(fill, i, fills[leg], from)
        if (!fill.other[i]) fill.other[i] = leg + 1
        cuts[TRUNK].as[i] = -1
      }
      cover[i] = 2
      under[i] = 40
    }
  }
}

interface Leg {
  part: number
  roll: Roll
  back: Back
  fill: Fill
}

/** Share of a leg from its top at which only the trousers are left. */
const THIGH = 0.35

/** Under a skirt the photo shows nothing of the seat: what is worn on the legs goes on up to the waist, mirrored. */
export function seatOf({ columns: W, rows: H, triangle }: Roll, legs: Leg[]): { back: Back; fill: Fill } {
  if (triangle.length < 2) return { back: emptyBack(), fill: emptyFill(1) }
  const back: Back = { label: Int8Array.from(triangle, (t) => (t < 0 ? -2 : -1)), tone: new Float32Array(W * H * 3).fill(0.3) }
  const fill = emptyFill(W * H)
  for (let c = 0; c < W; c++) {
    const leg = legs[c >= W / 2 ? 0 : 1]
    const { columns, rows } = leg.roll
    if (rows < 2) continue
    const across = Math.min(columns - 1, Math.floor(((c + 0.5) / W) * columns))
    let start = 0
    while (start < rows && leg.back.label[start * columns + across] < -1) start++
    if (start >= rows || leg.back.label[start * columns + across] < 0) continue
    // a jacket hangs behind the legs and not between them: there are the trousers that go on below it
    const lower = Math.floor(Math.min(rows - 1, start + rows * THIGH))
    if (leg.back.label[lower * columns + across] >= 0 && leg.back.label[lower * columns + across] !== leg.back.label[start * columns + across]) start = lower
    const label = leg.back.label[start * columns + across]
    for (let r = 0; r < H; r++) {
      const i = r * W + c
      if (triangle[i] < 0) continue
      const down = Math.min(rows - 1, start + H - 1 - r)
      const from = (leg.back.label[down * columns + across] === label ? down : start) * columns + across
      back.label[i] = label
      for (let k = 0; k < 3; k++) back.tone[i * 3 + k] = leg.back.tone[from * 3 + k]
      point(fill, i, leg.fill, from)
      if (!fill.other[i]) fill.other[i] = leg.part + 1
    }
  }
  return { back, fill }
}

/** Fewest cells of a garment on a roll from which more of it can be made. */
const SOURCE = 200

/**
 * Nothing may be missing: a garment of which a roll shows too little to continue it, such as the last centimetre of
 * trousers below a shirt, takes its cloth from the roll that shows it best. Tones stay those of the place.
 */
export function borrow(looks: Look[], backs: Back[], fills: Fill[]): void {
  const garments = new Set(backs.flatMap(({ label }) => [...new Set(label)]).filter((g) => g >= 0))
  for (const garment of garments) {
    let best = -1
    let most = SOURCE
    backs.forEach(({ label }, part) => {
      if (isFoot(part) || fills[part].share.length < 2) return
      let n = 0
      for (let i = 0; i < label.length; i++) if (label[i] === garment && looks[part].known[i] && fills[part].share[i] >= 0) n++
      if (n > most) [best, most] = [part, n]
    })
    if (best < 0) continue
    const from = looks[best].roll
    const { label, tone } = backs[best]
    let mean: number[] | null = null
    backs.forEach((back, part) => {
      const fill = fills[part]
      if (part === best || isFoot(part) || fill.share.length < 2) return
      const { columns: W, triangle } = looks[part].roll
      for (let i = 0; i < fill.share.length; i++) {
        if (back.label[i] !== garment || fill.share[i] >= 0 || triangle[i] < 0) continue
        // the row of the other roll that is as far from the border between both, mirrored
        const across = Math.min(from.columns - 1, Math.floor((((i % W) + 0.5) / W) * from.columns))
        const j = nearestOf(label, fills[best], garment, across, ((i / W) | 0) % from.rows, from.columns)
        if (j < 0) continue
        point(fill, i, fills[best], j)
        if (!fill.other[i]) fill.other[i] = best + 1
        if (back.tone[i * 3] + back.tone[i * 3 + 1] + back.tone[i * 3 + 2] > 0.004) continue
        mean ??= meanTone(label, tone, garment)
        back.tone.set(mean, i * 3)
      }
    })
  }
}

/** The filled cell of a garment in a column that is nearest to a row, or -1. */
function nearestOf(label: Int8Array, { share }: Fill, garment: number, c: number, r: number, W: number): number {
  const H = label.length / W
  for (let d = 0; d < H; d++)
    for (const q of [r + d, r - d]) {
      const i = q * W + c
      if (q >= 0 && q < H && label[i] === garment && share[i] >= 0) return i
    }
  return -1
}

function meanTone(label: Int8Array, tone: Float32Array, garment: number): number[] {
  const sum = [0, 0, 0]
  let n = 0
  for (let i = 0; i < label.length; i++) {
    if (label[i] !== garment) continue
    n++
    for (let k = 0; k < 3; k++) sum[k] += tone[i * 3 + k]
  }
  return sum.map((v) => v / Math.max(1, n))
}

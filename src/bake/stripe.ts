/**
 * Stripes and piping down the side of a sleeve or a leg. The photo shows them at a grazing angle, if at all, and only
 * their front half: where they begin and how they run is measured there, and the other half follows on the hidden side.
 */
import { ARM_L, ARM_R, LEG_L, LEG_R, TRUNK } from '@/fit/shell'
import { smoothstep } from '@/core/linalg'
import type { Look } from './look'

/** Difference in colour (Lab, without lightness) from the usual cloth, which light alone never makes. */
const ODD = 16
/** Colours further than this from the middle of the stripe are something else. */
const SAME = 26
/** Rows in which a stripe has to show, and in which it has to show when the other limb has one. */
const ROWS = 40
const FEWER = 12
/** Widest stripe in cells. */
const WIDEST = 34

/** A stripe on one roll. Columns may lie outside 0..columns. */
export interface Stripe {
  garment: number
  /** 1 on the side where columns grow, -1 on the other one. */
  side: 1 | -1
  colour: [number, number, number]
  /** Edge towards the front per row, NaN where there is no stripe. */
  inner: Float32Array
  outer: Float32Array
  shown: number
}

const mod = (c: number, W: number) => ((c % W) + W) % W
const median = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]

/** What the photo shows at the edge of the visible part on one side: the last column, and the odd cells next to it. */
interface Rim {
  edge: Float32Array
  inner: Float32Array
}

function rimOf(look: Look, garment: number, side: 1 | -1, odd: Uint8Array): Rim {
  const { roll: { columns: W, rows: H }, known, label, hint } = look
  const edge = new Float32Array(H).fill(NaN)
  const inner = new Float32Array(H).fill(NaN)
  for (let r = 0; r < H; r++) {
    // from the middle of what is seen outwards, over small gaps
    let from = -1
    for (let d = 0; d < W / 4 && from < 0; d++) for (const c of [W / 2 + d, W / 2 - d]) if (from < 0 && known[r * W + mod(c | 0, W)] && label[r * W + mod(c | 0, W)] === garment) from = c | 0
    if (from < 0) continue
    let last = from
    let missing = 0
    for (let c = from; Math.abs(c - from) < W * 0.6 && missing < 5; c += side) {
      const i = r * W + mod(c, W)
      if ((known[i] && label[i] === garment) || hint?.[i] === garment + 1) [last, missing] = [c, 0]
      else missing++
    }
    edge[r] = last
    let depth = 0
    let strange = 0
    for (let c = last, other = 0; other < 3 && side * (c - from) > -W / 5; c -= side) {
      if (odd[r * W + mod(c, W)]) {
        depth = side * (last - c) + 1
        strange++
        other = 0
      } else other++
    }
    if (strange >= 2) inner[r] = last - side * (depth - 1)
  }
  return { edge, inner }
}

/** Marks cells of a garment in another colour than it usually has, and gives that colour. */
function oddCells({ known, label, hint, lab, own }: Look, garment: number): { odd: Uint8Array; colour: [number, number, number] } | null {
  const mine: number[] = []
  for (let i = 0; i < known.length; i++) if (known[i] && label[i] === garment) mine.push(i)
  if (mine.length < 500) return null
  const usual = [1, 2].map((k) => median(mine.map((i) => lab[i * 3 + k])))
  const odd = new Uint8Array(known.length)
  const list: number[] = []
  for (let i = 0; i < known.length; i++) {
    if (!(known[i] && label[i] === garment) && hint?.[i] !== garment + 1) continue
    if (Math.hypot(lab[i * 3 + 1] - usual[0], lab[i * 3 + 2] - usual[1]) < ODD) continue
    odd[i] = 1
    list.push(i)
  }
  if (list.length < 30) return null
  const middle = [1, 2].map((k) => median(list.map((i) => lab[i * 3 + k])))
  const [much, base] = [Math.hypot(...middle), Math.hypot(...usual)]
  // the cloth itself in a glare is paler or stronger, but of the same hue
  if (base > 12 && middle[0] * usual[0] + middle[1] * usual[1] > 0.85 * much * base) return null
  const good = list.filter((i) => {
    const [a, b] = [lab[i * 3 + 1], lab[i * 3 + 2]]
    // at the outline it mixes with what lies behind
    const same = Math.hypot(a - middle[0], b - middle[1]) < SAME || (Math.hypot(a, b) > ODD && a * middle[0] + b * middle[1] > 0.85 * much * Math.hypot(a, b))
    if (!same) odd[i] = 0
    return same
  })
  if (good.length < 30) return null
  // at the border and at grazing angles it is mixed with others: what is most colourful shows the dye
  const strong = (i: number) => Math.hypot(lab[i * 3 + 1] - usual[0], lab[i * 3 + 2] - usual[1])
  const seen = good.filter((i) => known[i])
  const pure = (seen.length > 20 ? seen : good).sort((a, b) => strong(b) - strong(a))
  const best = pure.slice(0, Math.ceil(pure.length / 2))
  return { odd, colour: [0, 1, 2].map((k) => median(best.map((i) => own[i * 3 + k]))) as [number, number, number] }
}

/** Rows around which a stripe shows nearly everywhere. Letters and folds come and go. */
function steady(inner: Float32Array): Uint8Array {
  const out = new Uint8Array(inner.length)
  for (let r = 0; r < inner.length; r++) {
    const near = Array.from(inner.subarray(Math.max(0, r - 9), r + 10))
    const there = near.filter((v) => !Number.isNaN(v))
    if (there.length < 0.7 * near.length) continue
    const middle = median(there)
    out[r] = near.filter((v) => Math.abs(v - middle) < 4).length > 0.7 * near.length ? 1 : 0
  }
  return out
}

/** Share of the difference between stripe and cloth that lies within five cells at the border of a sewn stripe. */
const CRISP = 0.82

/** The sky or a wall behind somebody tints the edge of dark cloth as well, but without a border. */
function crispness({ roll: { columns: W }, lab }: Look, side: 1 | -1, inner: Float32Array, sure: Uint8Array): number {
  const list: number[] = []
  inner.forEach((c, r) => {
    if (!sure[r] || Number.isNaN(c)) return
    const at = (d: number) => {
      const i = (r * W + mod(Math.round(c) + side * d, W)) * 3
      return [lab[i + 1], lab[i + 2]]
    }
    const apart = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])
    const plain = at(-9)
    const whole = Math.max(...[2, 4, 6, 9, 12, 16].map((d) => apart(at(d), plain)))
    list.push(apart(at(2), at(-3)) / Math.max(1, whole))
  })
  return list.length ? median(list) : 0
}

function trace(look: Look, garment: number, side: 1 | -1, odd: Uint8Array, colour: [number, number, number]): Stripe | null {
  const { columns: W, rows: H } = look.roll
  const { edge, inner } = rimOf(look, garment, side, odd)
  const sure = steady(inner)
  let [first, last, shown] = [H, -1, 0]
  for (let r = 0; r < H; r++) {
    if (!sure[r]) continue
    first = Math.min(first, r)
    last = r
    shown++
  }
  if (shown < FEWER || crispness(look, side, inner, sure) < CRISP) return null
  // an even line through what is seen
  const line = new Float32Array(H).fill(NaN)
  for (let r = first; r <= last; r++) {
    const near: number[] = []
    for (let d = 0; d < 40 && near.length < 9; d++) for (const q of d ? [r - d, r + d] : [r]) if (sure[q] && !Number.isNaN(inner[q])) near.push(inner[q])
    if (near.length) line[r] = median(near)
  }
  // above it goes on, out of sight behind what the photo shows of the plain cloth
  for (let r = first - 1; r >= 0; r--) line[r] = Number.isNaN(edge[r]) ? line[r + 1] : side * Math.max(side * line[r + 1], side * (edge[r] + side))
  even(line, 5)
  const seam = W * (0.5 + side * 0.25)
  // it lies over the side seam, and is as wide behind it as in front of it where it shows best
  const halves: number[] = []
  for (let r = first; r <= last; r++) if (sure[r]) halves.push(Math.max(side * (seam - line[r]), side * (edge[r] - line[r]) / 2 || 0))
  halves.sort((a, b) => a - b)
  const wide = Math.min(WIDEST, Math.max(8, 2 * halves[Math.floor(halves.length * 0.6)]))
  return { garment, side, colour, inner: line, outer: line.map((v) => v + side * wide), shown }
}

/** Moving average that leaves out what is missing. */
function even(line: Float32Array, radius: number): void {
  const before = line.slice()
  for (let r = 0; r < line.length; r++) {
    if (Number.isNaN(before[r])) continue
    let sum = 0
    let n = 0
    for (let q = Math.max(0, r - radius); q <= Math.min(line.length - 1, r + radius); q++)
      if (!Number.isNaN(before[q])) {
        sum += before[q]
        n++
      }
    line[r] = sum / n
  }
}

/** The stripe of one limb on the other one, which hides or hardly shows its own. */
function mirrored(stripe: Stripe, from: Look, to: Look): Stripe | null {
  const [a, b] = [from.roll, to.roll]
  const side = (0 - stripe.side) as 1 | -1
  const over = (line: Float32Array) => Float32Array.from({ length: b.rows }, (_, r) => ((a.columns - line[Math.min(a.rows - 1, Math.round((r / b.rows) * a.rows))]) / a.columns) * b.columns)
  const out: Stripe = { ...stripe, side, inner: over(stripe.inner), outer: over(stripe.outer), shown: 0 }
  const none = new Uint8Array(to.known.length)
  const { edge } = rimOf(to, stripe.garment, side, none)
  let against = 0
  let rows = 0
  for (let r = 0; r < b.rows; r++) {
    if (Number.isNaN(out.inner[r]) || Number.isNaN(edge[r])) continue
    rows++
    const hidden = side * (out.inner[r] - edge[r])
    if (hidden < -6) against++
    if (hidden < 1) out.inner[r] = edge[r] + side
    if (side * (out.outer[r] - out.inner[r]) < 5) out.outer[r] = out.inner[r] + side * 5
  }
  return rows && against < 0.5 * rows ? out : null
}

/**
 * Finds the stripes on sleeves and legs, and lets them run on over hidden and grazing cells: fills `paint` of the looks. The tails
 * of a coat (one of the `tops`) in front of the legs have none: what shows beside them are the trousers.
 */
export function drawStripes(looks: Look[], garments: number, tops: ReadonlySet<number> = new Set()): void {
  for (const [left, right] of [[LEG_L, LEG_R], [ARM_L, ARM_R]])
    for (let g = 0; g < garments; g++) {
      if (left === LEG_L && tops.has(g)) continue
      const found = [left, right].map((part, n) => {
        if (looks[part].roll.rows < 40) return null
        const cells = oddCells(looks[part], g)
        // stripes run down the outside
        return cells && trace(looks[part], g, n ? -1 : 1, cells.odd, cells.colour)
      })
      const best = found.reduce((a, b) => ((b?.shown ?? 0) > (a?.shown ?? 0) ? b : a), null)
      if (!best || best.shown < ROWS) continue
      ;[left, right].forEach((part, n) => {
        const own = found[n]
        const other = [left, right][1 - n]
        const twin = own === best ? null : mirrored(best, looks[other], looks[part])
        const stripe = own && own.shown >= (twin ? ROWS / 2 : ROWS) ? own : twin
        if (!stripe) return
        // the limb with the clearer view knows the colour
        paint(looks[part], { ...stripe, colour: best.colour })
        if (left === LEG_L) paint(looks[TRUNK], upwards({ ...stripe, colour: best.colour }, looks[TRUNK], looks[part].roll.columns))
      })
    }
}

/** Rows at the lower end of the trunk over which a stripe comes from where it lies on the leg. */
const JOIN = 45

/** The stripe of a leg with so many columns goes on along the hip up to the waist. */
function upwards(stripe: Stripe, trunk: Look, columns: number): Stripe {
  const { columns: W, rows: H } = trunk.roll
  const { side } = stripe
  const start = stripe.inner.findIndex((v) => !Number.isNaN(v))
  const seam = W * (0.5 + side * 0.25)
  const { edge } = rimOf(trunk, stripe.garment, side, new Uint8Array(trunk.known.length))
  // columns of the trunk are about as wide as those of a leg
  const wide = start < 0 ? 0 : (side * (stripe.outer[start] - stripe.inner[start])) / 2
  const inner = Float32Array.from(edge, (e, r) => (start !== 0 || r < H * 0.6 ? NaN : Number.isNaN(e) ? seam - side * wide : side * Math.max(side * (seam - side * wide), side * (e + side))))
  even(inner, 8)
  const outer = inner.map((v) => v + side * 2 * wide)
  if (start >= 0)
    for (const [line, from] of [[inner, stripe.inner[start]], [outer, stripe.outer[start]]] as const)
      for (let r = Math.max(0, H - JOIN); r < H; r++) line[r] += (seam + from - columns * (0.5 + side * 0.25) - line[r]) * smoothstep(H - JOIN, H - 1, r)
  return { ...stripe, inner, outer }
}

/** Puts the stripe on the cells that the photo does not show well, and forgets plain cloth that the photo seems to show there. */
function paint(look: Look, { garment, side, colour, inner, outer }: Stripe): void {
  const { roll: { columns: W, rows: H }, known, firm, label, lab } = look
  const into = (look.paint ??= new Float32Array(W * H * 4))
  look.painted = garment
  const sum = Math.max(1e-4, colour[0] + colour[1] + colour[2])
  for (let r = 0; r < H; r++) {
    if (Number.isNaN(inner[r])) continue
    const [a, b] = [Math.min(inner[r], outer[r]), Math.max(inner[r], outer[r])]
    for (let c = Math.floor(a) - 2; c <= Math.ceil(b) + 2; c++) {
      const i = r * W + mod(c, W)
      if (known[i] && label[i] !== garment) continue
      const share = Math.min(1, Math.max(0, Math.min(c - a, b - c) / 1.5 + 0.5))
      const own = look.own.subarray(i * 3, i * 3 + 3)
      const alike = known[i] && Math.abs(own[0] / Math.max(1e-4, own[0] + own[1] + own[2]) - colour[0] / sum) < 0.16 && lab[i * 3] > 8
      if (known[i] && (share > 0.9 ? alike : !alike)) continue
      if (known[i] && side * (c - inner[r]) < 1.5) continue
      known[i] = firm[i] = 0
      into.set([...colour, share], i * 4)
    }
  }
}

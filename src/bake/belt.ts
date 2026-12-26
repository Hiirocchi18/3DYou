/**
 * A belt is no stain of the trousers and no skin, though the networks may take it for either. It is a band of its own
 * between top and trousers: of one width, level around the waist, in one colour, with its buckle where the photo shows it.
 */
import { linearToLab } from '@/core/image'
import type { Back } from './back'
import { blur, type Glimpse, type Look } from './look'
import type { Fill } from './quilt'

export interface Belt {
  /** The garment that it is worn with. */
  garment: number
  /** First row of the band per column, and its rows. */
  top: Int16Array
  tall: number
  /** Own colour of the leather, linear. */
  colour: number[]
  /** 1 where the photo shows the belt, 2 where a loop of the trousers or a buckle crosses it. */
  seen: Uint8Array
}

/** Rows (2 mm each) that belts are wide. */
const TALL = [9, 30]
/** How far above and below the usual hem of the top a belt may begin. */
const NEAR = [26, 44]
/** Least difference (Lab) from the cloth above and below, and the largest within the leather. */
const OTHER = 15
const SAME = 17
/** Columns that have to show it: at least so many, and this share of those in view. */
const COLUMNS = 45
const MOST = 0.4
/** Largest deviation of its lower edge from a level line, in rows, and the share of columns that may break it. */
const LEVEL = 3.5

/** Rows of the waistband that have to show above a belt in the colour of the top, and how much of its surroundings they fill: more than a dot does. */
const BAND = 3
const SOLID = 0.45
/** Widest loop in columns. */
const LOOP = 14

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]
/** Folds change the lightness of cloth, not its colour. */
const apart = (a: ArrayLike<number>, o: number, b: ArrayLike<number>) => Math.hypot(0.45 * (a[o] - b[0]), a[o + 1] - b[1], a[o + 2] - b[2])

type Part = Pick<Look, 'roll' | 'known' | 'label' | 'lab'>

/** Usual colour (Lab) of a garment within rows of a roll, or null. */
function usual({ roll: { columns: W }, known, label, lab }: Part, garment: number, from: number, to: number): number[] | null {
  const mine: number[] = []
  for (let i = Math.max(0, from) * W; i < Math.min(known.length, to * W); i += 3) if (known[i] && label[i] === garment) mine.push(i)
  return mine.length < 60 ? null : [0, 1, 2].map((k) => median(mine.map((i) => lab[i * 3 + k])))
}

/** Heights in the shape of a slightly tilted ring, close to `rows` in most columns. NaN stands for unknown. */
export function levelRing(rows: Float32Array): Float32Array {
  const W = rows.length
  const at = (c: number) => [1, Math.sin((2 * Math.PI * (c + 0.5)) / W), Math.cos((2 * Math.PI * (c + 0.5)) / W)]
  const middle = median([...rows].filter((r) => !Number.isNaN(r)))
  let [a, b, d] = [middle, 0, 0]
  // the tilt counts only as far as many columns tell it, and outliers lose their say
  for (let round = 0; round < 12; round++) {
    let [n, ss, cc, r0, r1, r2] = [0, 0, 0, 0, 0, 0]
    rows.forEach((r, c) => {
      if (Number.isNaN(r)) return
      const [, x, y] = at(c)
      const off = r - (a + b * x + d * y)
      const w = 1 / (1 + (off / 2) ** 2)
      n += w
      ss += w * x * x
      cc += w * y * y
      r0 += w * (r - b * x - d * y)
      r1 += w * x * (r - a - d * y)
      r2 += w * y * (r - a - b * x)
    })
    a = r0 / Math.max(1e-6, n)
    b = r1 / (ss + 0.1 * n + 1e-6)
    // front and back trade against the height, so this one is held back more
    d = r2 / (cc + 0.6 * n + 1e-6)
  }
  return Float32Array.from(rows, (_, c) => {
    const [, x, y] = at(c)
    return a + b * x + d * y
  })
}

/** Looks for a belt on the trunk. */
export function readBelt(trunk: Part, legs: Part[], { open, own }: Glimpse, tops: number[], garment: number): Belt | null {
  const { roll: { columns: W, rows: H }, known, label } = trunk
  if (garment < 0 || !open.length || H < 100) return null
  // where the top usually ends
  const ends: number[] = []
  for (let c = 0; c < W; c++) {
    let last = -1
    for (let r = H >> 1; r < H; r++) if (known[r * W + c] && tops.includes(label[r * W + c])) last = r
    if (last >= 0 && open[Math.min(H - 1, last + 6) * W + c]) ends.push(last)
  }
  if (ends.length < COLUMNS) return null
  const hem = median(ends)
  const [from, to] = [Math.max(0, hem - NEAR[0]), Math.min(H, hem + NEAR[1] + TALL[1])]
  const cloth = legs.map((leg) => usual(leg, garment, 0, leg.roll.rows)).find(Boolean) ?? usual(trunk, garment, hem + NEAR[1], H)
  const uppers = tops.map((g) => usual(trunk, g, hem - 90, hem - 8)).filter((c) => c !== null)
  if (!cloth || !uppers.length) return null
  // colours over a few threads
  const mask = Float32Array.from(open, (o) => (o ? 1 : 0))
  const amount = blur(mask, W, H, 1)
  const calm = [0, 1, 2].map((k) => blur(mask.map((m, i) => m * own[i * 3 + k]), W, H, 1))
  const lab = new Float32Array(W * H * 3)
  for (let i = from * W; i < to * W; i++) if (open[i]) lab.set(linearToLab(calm[0][i] / amount[i], calm[1][i] / amount[i], calm[2][i] / amount[i]), i * 3)
  const kind = new Uint8Array(W * H)
  for (let i = from * W; i < to * W; i++) if (open[i]) kind[i] = apart(lab, i * 3, cloth) < OTHER ? 1 : uppers.some((u) => apart(lab, i * 3, u) < OTHER) ? 2 : 3
  // a belt may have the colour of the top. Then the waistband that shows between the two tells them apart
  const line = blur(Float32Array.from(kind, (k) => (k === 1 ? 1 : 0)), W, H, 8, 1)
  let alike = 0
  for (let c = 0; c < W; c++)
    for (let r = from, dark = 0, below = false; r < to; r++) {
      const i = r * W + c
      dark = kind[i] === 1 && line[i] > SOLID ? dark + 1 : 0
      if (dark >= BAND) below = true
      if (!below || kind[i] !== 2) continue
      kind[i] = 3
      alike++
    }
  // the longest run of another colour in every column, with trousers right below it
  const bottoms = new Float32Array(W).fill(NaN)
  const heights: number[] = []
  let shown = 0
  for (let c = 0; c < W; c++) {
    let [best, end, run, gap, all] = [0, -1, 0, 0, 0]
    for (let r = from; r < to; r++) {
      const k = kind[r * W + c]
      if (k) all++
      if (k === 3) {
        run += 1 + gap
        gap = 0
        if (run > best) [best, end] = [run, r]
      } else if (k === 0 || run === 0 || ++gap > 2) run = gap = 0
    }
    if (all < (to - from) * 0.6) continue
    shown++
    if (best < TALL[0] || best > TALL[1] || kind[Math.min(H - 1, end + 4) * W + c] !== 1) continue
    bottoms[c] = end + 1
    heights.push(best)
  }
  if (heights.length < COLUMNS || heights.length < MOST * shown) return null
  const ring = levelRing(bottoms)
  const sure = bottoms.map((r, c) => (Math.abs(r - ring[c]) < LEVEL * 2 ? r : NaN))
  const kept = sure.filter((r) => !Number.isNaN(r)).length
  if (kept < COLUMNS || kept < 0.6 * heights.length) return null
  // where many columns agree the waist may curve more than a ring does
  const bend = Float32Array.from(ring, (_, c) => {
    const near: number[] = []
    for (let d = -10; d <= 10; d++) {
      const j = (c + d + W) % W
      if (!Number.isNaN(sure[j])) near.push(sure[j] - ring[j])
    }
    return near.length > 6 ? median(near) : NaN
  })
  const edge = carried(bend).map((b, c) => ring[c] + b)
  const tall = heights.sort((a, b) => a - b)[Math.floor(heights.length * 0.7)]
  const top = Int16Array.from(edge, (r) => Math.max(1, Math.round(r - tall)))
  // the leather is the most common of its colours, what else crosses it is the buckle
  if (alike > COLUMNS * TALL[0]) for (let c = 0; c < W; c++) for (let r = top[c]; r < top[c] + tall; r++) if (kind[r * W + c] === 2) kind[r * W + c] = 3
  const inside: number[] = []
  for (let c = 0; c < W; c++) for (let r = top[c] + 2; r < top[c] + tall - 2; r++) if (kind[r * W + c] === 3) inside.push(r * W + c)
  if (inside.length < COLUMNS * 4) return null
  const leather = common(inside, lab, W)
  const like = inside.filter((i) => apart(lab, i * 3, leather) < SAME)
  // a bare strip of skin is no belt
  if (like.length < 0.35 * inside.length || like.filter((i) => open[i] === 2).length > 0.8 * like.length) return null
  const colour = [0, 1, 2].map((k) => median(like.map((i) => own[i * 3 + k])))
  const seen = new Uint8Array(W * H)
  const strange = new Uint8Array(W)
  const dark = new Uint8Array(W)
  for (let c = 0; c < W; c++) {
    let [other, all, cloths] = [0, 0, 0]
    for (let r = top[c] + 2; r < top[c] + tall - 2; r++) {
      const i = r * W + c
      if (!kind[i]) continue
      all++
      if (kind[i] === 1) cloths++
      if (kind[i] === 1 || (kind[i] === 3 && apart(lab, i * 3, leather) >= SAME)) other++
    }
    strange[c] = all > (tall - 4) * 0.6 && other > 0.6 * all ? 1 : 0
    dark[c] = strange[c] && cloths > 0.8 * all ? 1 : 0
  }
  // what is as wide as a hand and looks like the trousers is no loop: something hangs in front of the belt there
  for (let c = 0; c < W; c++) {
    if (!dark[c] || dark[(c + W - 1) % W]) continue
    let n = 1
    while (n < W && dark[(c + n) % W]) n++
    if (n > LOOP) for (let d = 0; d < n; d++) strange[(c + d) % W] = 0
  }
  for (let c = 0; c < W; c++)
    for (let r = top[c]; r < top[c] + tall; r++) {
      const i = r * W + c
      if (kind[i] === 0 || kind[i] === 2) continue
      if (strange[c]) seen[i] = 2
      else if (kind[i] === 3 && apart(lab, i * 3, leather) < SAME * 1.3) seen[i] = 1
    }
  return { garment, top, tall, colour, seen }
}

/** Fills gaps from both sides around the ring and lets the values fade out where there is a long one. */
function carried(values: Float32Array): Float32Array {
  const W = values.length
  const out = new Float32Array(W)
  for (let c = 0; c < W; c++) {
    let [sum, weight] = [0, 0]
    for (let d = 0; d < 70; d++)
      for (const j of d ? [(c + d) % W, (c + W - d) % W] : [c]) {
        if (Number.isNaN(values[j])) continue
        const w = d ? 1 / d ** 2 : 4
        sum += w * values[j] * (1 - d / 70)
        weight += w
      }
    out[c] = weight ? sum / weight : 0
  }
  return out
}

/** The colour that reaches furthest around the waist: a large buckle has more cells than the leather that is in view. */
function common(cells: number[], lab: Float32Array, W: number): number[] {
  const step = Math.max(1, Math.floor(cells.length / 400))
  const some = cells.filter((_, n) => n % step === 0)
  const like = (i: number) => some.filter((j) => apart(lab, i * 3, lab.subarray(j * 3, j * 3 + 3)) < 11)
  const reach = (list: number[]) => {
    const columns = list.map((j) => j % W).sort((a, b) => a - b)
    return new Set(columns.map((c) => c >> 2)).size + 0.1 * (columns[Math.floor(columns.length * 0.95)] - columns[Math.floor(columns.length * 0.05)])
  }
  let [best, most] = [some, -1]
  for (let n = 0; n < some.length; n += 4) {
    const near = like(some[n])
    const wide = near.length < 0.12 * some.length ? 0 : reach(near)
    if (wide > most) [best, most] = [near, wide]
  }
  return [0, 1, 2].map((k) => median(best.map((i) => lab[i * 3 + k])))
}

/** Rows around the belt in which its colours and shadows mix with the cloth. */
const MARGIN = 2

/** Takes the belt out of what the photo tells about the clothes, so that it stains neither of them. */
export function hideBelt({ roll: { columns: W, rows: H }, known, firm, label, hint }: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'hint'>, { top, tall, seen, garment }: Belt): void {
  for (let c = 0; c < W; c++)
    for (let r = Math.max(0, top[c] - MARGIN); r < Math.min(H, top[c] + tall + MARGIN + 1); r++) {
      const i = r * W + c
      // the top may hang over it
      if (label[i] >= 0 && label[i] !== garment && !seen[i]) continue
      known[i] = firm[i] = 0
      if (hint) hint[i] = 0
    }
}

/** Columns that the leather is copied from: nothing but belt from edge to edge. */
function whole({ top, tall, seen }: Belt, W: number): number[] {
  const list: number[] = []
  for (let c = 0; c < W; c++) {
    let n = 0
    for (let r = top[c]; r < top[c] + tall; r++) if (seen[r * W + c] === 1) n++
    if (n > 0.85 * tall) list.push(c)
  }
  return list
}

/** Loops and buckles cross the belt. What is odd in less than this share of a column is cloth that reaches into the level band. */
const CROSS = 0.55

function withoutBites({ top, tall, seen }: Belt, W: number): void {
  for (let c = 0; c < W; c++) {
    const odd: number[] = []
    for (let i = top[c] * W + c; i < Math.min(seen.length, (top[c] + tall) * W); i += W) if (seen[i] === 2) odd.push(i)
    if (odd.length < CROSS * tall) for (const i of odd) seen[i] = 0
  }
}

/** Columns of leather are even that differ less than this (in logs) from its usual colour. */
const EVEN = 0.06

/** Puts the belt around the finished trousers. Changes all three. */
export function wearBelt(look: Look, { label, tone, painted }: Back, fill: Fill, belt: Belt): void {
  const { glimpse } = look
  withoutBites(belt, look.roll.columns)
  if (glimpse)
    belt.seen.forEach((s, i) => {
      if (!s) return
      for (let k = 0; k < 3; k++) {
        look.own[i * 3 + k] = look.soft[i * 3 + k] = glimpse.own[i * 3 + k]
        look.lit[i * 3 + k] = glimpse.lit[i * 3 + k]
      }
      look.around[i] = look.along[i] = 0
    })
  const { roll: { columns: W, rows: H, triangle }, known, mixed, own, lit, soft, along } = look
  const { top, tall, seen, garment, colour } = belt
  const sources = whole(belt, W)
  // the shirt covers the belt only where the photo says so
  const cover = Array.from({ length: W }, (_, c) => {
    for (let r = top[c]; r < Math.min(H, top[c] + tall); r++) if (known[r * W + c] && label[r * W + c] !== garment && label[r * W + c] >= 0) return true
    return false
  })
  const usualCloth = [0, 1, 2].map((k) => median(Array.from(label.keys()).filter((i) => label[i] === garment && tone[i * 3] > 0 && i % 5 === 0).map((i) => tone[i * 3 + k])) ?? colour[k])
  for (let c = 0; c < W; c++) {
    // no shirt hangs out below it
    if (!cover[c]) {
      const below = Math.min(H, top[c] + tall)
      let cloth = below
      while (cloth < H && !(label[cloth * W + c] === garment && fill.share[cloth * W + c] >= 0)) cloth++
      for (let r = below; r < H; r++) {
        const i = r * W + c
        if (known[i] || triangle[i] < 0 || label[i] === garment) continue
        label[i] = garment
        tone.set(usualCloth, i * 3)
        // the cloth further down goes on up to the belt
        const j = [2 * cloth - r, cloth].map((q) => q * W + c).find((q) => q < label.length && label[q] === garment && fill.share[q] >= 0)
        if (j !== undefined) for (const list of [fill.c1, fill.r1, fill.c2, fill.r2, fill.flips, fill.share, fill.other]) list[i] = list[j]
      }
    }
    for (let r = top[c]; r < Math.min(H, top[c] + tall); r++) {
      const i = r * W + c
      if (triangle[i] < 0) continue
      if (known[i] && label[i] !== garment && label[i] >= 0) continue
      label[i] = garment
      mixed[i] = 0
      tone.set(colour, i * 3)
      if (painted) painted[i] = 1
      if (!seen[i]) continue
      at(fill, i, i, W)
      if (seen[i] === 2) {
        tone.set([0, 1, 2].map((k) => own[i * 3 + k]), i * 3)
        soft.set([0, 1, 2].map((k) => own[i * 3 + k]), i * 3)
      }
    }
  }
  // one colour from end to end: what is left of the light in the leather goes back to the light
  for (let c = 0; c < W; c++) {
    let [n, sum] = [0, [0, 0, 0]]
    for (let d = -5; d <= 5; d++)
      for (let r = top[c] + 1; r < top[c] + tall - 1; r++) {
        const i = r * W + ((c + d + W) % W)
        if (seen[i] !== 1) continue
        n++
        sum = sum.map((v, k) => v + own[i * 3 + k])
      }
    if (!n) continue
    for (let r = top[c]; r < Math.min(H, top[c] + tall); r++) {
      const i = r * W + c
      if (seen[i] !== 1) continue
      for (let k = 0; k < 3; k++) {
        const photo = own[i * 3 + k] * lit[i * 3 + k]
        own[i * 3 + k] = Math.min(1, own[i * 3 + k] * Math.min(3, Math.max(0.33, colour[k] / Math.max(1e-3, sum[k] / n))))
        lit[i * 3 + k] = photo / Math.max(1e-4, own[i * 3 + k])
        soft[i * 3 + k] = colour[k]
      }
    }
  }
  for (let i = 0; i < seen.length; i++) if (seen[i] && label[i] === garment) known[i] = 1
  // behind and below arms the leather goes on, without the dark sides of loops and buckle, which would come again and again
  const off = sources.map((c) => {
    const cells = Array.from({ length: tall }, (_, d) => (top[c] + d) * W + c).filter((i) => seen[i] === 1)
    return Math.max(...[0, 1, 2].map((k) => Math.abs(Math.log(Math.max(1e-4, cells.reduce((n, i) => n + own[i * 3 + k], 0) / cells.length) / Math.max(1e-4, colour[k])))))
  })
  const most = Math.max(EVEN, median([...off]) ?? 0)
  const calm = sources.filter((_, n) => off[n] <= most)
  for (let c = 0; c < W; c++) {
    if (!calm.length) break
    let leather = 0
    for (let r = top[c]; r < top[c] + tall; r++) if (seen[r * W + c] === 1) leather++
    const from = leather > 0.4 * tall ? c : mirrored(c, calm)
    for (let d = 0; d < tall; d++) {
      const i = (top[c] + d) * W + c
      if (i >= label.length || triangle[i] < 0 || label[i] !== garment || seen[i]) continue
      const j = nearestSeen(belt, from, d, W)
      if (j >= 0) at(fill, i, j, W)
    }
  }
  // an edge that stands out from the cloth
  for (let c = 0; c < W; c++)
    for (const [d, slope] of [[0, -0.55], [1, -0.3], [tall - 2, 0.3], [tall - 1, 0.55]] as const) {
      const i = (top[c] + d) * W + c
      if (i < label.length && label[i] === garment && seen[i] !== 2) along[i] = slope
    }
}

/** The seen column whose leather a column takes: back and forth through all of them, so that neighbours stay neighbours. */
function mirrored(c: number, sources: number[]): number {
  const n = sources.length
  const k = ((c % (2 * n)) + 2 * n) % (2 * n)
  return sources[k < n ? k : 2 * n - 1 - k]
}

function nearestSeen({ top, tall, seen }: Belt, c: number, d: number, W: number): number {
  for (let step = 0; step < tall; step++)
    for (const e of [d + step, d - step]) if (e >= 0 && e < tall && seen[(top[c] + e) * W + c] === 1) return (top[c] + e) * W + c
  return -1
}

function at(fill: Fill, i: number, j: number, W: number): void {
  fill.c1[i] = j % W
  fill.r1[i] = (j / W) | 0
  fill.share[i] = 1
  fill.flips[i] = 0
  fill.other[i] = 0
}

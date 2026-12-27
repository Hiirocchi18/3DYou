/**
 * Clean borders between garments on the rolled out clothes. Scraps of one garment that the photo seems to show inside
 * another one come from fingers, straps and small errors of the fit. Left alone, each of them would pull the hem on the
 * hidden side after it.
 */
import { apart } from './back'
import { isArm, isLeg, LEG_L, LEG_R, TRUNK, type Shell } from '@/fit/shell'
import { blur, type Look } from './look'
import type { Unrolled } from './unroll'

/** Areas below this share of the largest one of the same garment, and below this many cells, are scraps. */
const SCRAP = 0.1
const FEW = 420
/** Bare skin in the middle of the trunk up to this many cells is a finger or a hand. */
const FINGERS = 1600

/** Rows within which cloth begins above and below a bare waist, those in which the two garments are looked for, and the share of the columns with both that show it at least. */
const NEXT = 12
const NEARBY = 45
const ALONG = 0.5

/** Forgets what cannot be: small islands of a garment or of skin. */
export function withoutIslands({ roll, known, firm, label }: Pick<Look, 'roll' | 'known' | 'firm' | 'label'>): void {
  const { columns: W, rows: H } = roll
  const { areas } = piecesOf(known, label, W, H)
  const largest = new Map<number, number>()
  for (const { label: l, cells } of areas) largest.set(l, Math.max(largest.get(l) ?? 0, cells.length))
  for (const { label: l, cells, top } of areas) {
    // the neck of the trunk is bare, and trousers have holes
    const scrap = l < 0 ? (roll.part === TRUNK ? top > 25 && cells.length < FINGERS && !isWaist(cells, known, label, W) : cells.length < 60) : cells.length < FEW && cells.length < SCRAP * largest.get(l)!
    if (scrap) for (const i of cells) known[i] = firm[i] = 0
  }
}

/** Whether skin is the bare strip between a short top and the trousers: it goes along with their borders, while fingers cover a few columns of them. */
function isWaist(cells: number[], known: Uint8Array, label: Int8Array, W: number): boolean {
  const ends = new Map<number, [number, number]>()
  for (const i of cells) {
    const [from, to] = ends.get(i % W) ?? [i, i]
    ends.set(i % W, [Math.min(from, i), Math.max(to, i)])
  }
  const cloth = (from: number, way: number, rows: number) => {
    for (let k = 1, i = from + way * W; k <= rows && i >= 0 && i < known.length; k++, i += way * W) if (known[i] && label[i] >= 0) return label[i]
    return -1
  }
  const pairs = [...ends.values()].map(([from, to]) => `${cloth(from, -1, NEXT)} ${cloth(to, 1, NEXT)}`).filter((pair) => !pair.includes('-') && pair.split(' ')[0] !== pair.split(' ')[1])
  if (pairs.length < 0.6 * ends.size) return false
  const middle = cells.map((i) => (i / W) | 0).sort((a, b) => a - b)[cells.length >> 1]
  let both = 0
  for (let c = 0; c < W; c++) if (pairs.includes(`${cloth(middle * W + c, -1, NEARBY)} ${cloth(middle * W + c, 1, NEARBY)}`)) both++
  return pairs.length > ALONG * both
}

/** Share of the usual light below which pale cloth lies in deep shadow, how pale that is, and the largest share of the cloth on a roll that something in front of it covers. */
const DEEPEST = 0.52
const PALE = 0.3
const PART = 0.15
/** Rise of the light within a centimetre at the side of a thing. The shadow on a round leg ends softly. */
const JUMP = 1.7

/**
 * A rail or a bag at the side of pale trousers can be taken for a piece of them. What lies in half of the light around it
 * or less, has a sharp border and reaches the edge of what the photo shows is something else.
 */
export function withoutThings({ roll: { columns: W, rows: H }, known, firm, label, hint, own, lit, drawn }: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'hint' | 'own' | 'lit' | 'drawn'>, garment: number): void {
  if (!drawn) return
  const bright = (i: number) => (own[i * 3] * lit[i * 3] + own[i * 3 + 1] * lit[i * 3 + 1] + own[i * 3 + 2] * lit[i * 3 + 2]) / Math.max(1e-3, drawn[i * 3] + drawn[i * 3 + 1] + drawn[i * 3 + 2])
  const mine = Array.from(known.keys()).filter((i) => known[i] && label[i] === garment)
  const [usual, dye] = [bright, (i: number) => own[i * 3 + 1]].map((of) => mine.map(of).sort((a, b) => a - b)[mine.length >> 1] ?? 0)
  if (dye < PALE) return
  const dark = Uint8Array.from(known, (k, i) => ((k ? label[i] === garment : hint?.[i] === garment + 1) && bright(i) < DEEPEST * usual ? 1 : 0))
  for (const { cells } of piecesOf(dark, new Int8Array(dark.length), W, H).areas) {
    const open = cells.filter((i) => [i - (i % W) + ((i + 1) % W), i - (i % W) + ((i + W - 1) % W)].some((j) => !known[j])).length
    if (cells.length < 25 || cells.length > PART * mine.length || open < Math.sqrt(cells.length)) continue
    let [sides, sharp] = [0, 0]
    for (const i of cells)
      for (const way of [-1, 1]) {
        const at = (d: number) => i - (i % W) + (((i % W) + way * d + W) % W)
        if (dark[at(1)] || !known[at(1)] || !known[at(3)] || label[at(3)] !== garment) continue
        sides++
        if (bright(at(3)) > JUMP * bright(dark[at(-2)] ? at(-2) : i)) sharp++
      }
    if (sharp < 0.6 * sides) continue
    for (const i of cells)
      for (let dr = -3; dr <= 3; dr++)
        for (let dc = -3; dc <= 3; dc++) {
          const j = i + dr * W - (i % W) + (((i % W) + dc + W) % W)
          if (j < 0 || j >= known.length || (known[j] && label[j] !== garment)) continue
          known[j] = firm[j] = 0
          if (hint) hint[j] = 0
        }
  }
}

/** Tallest band on a forearm that can be a watch, in rows, and the rows above it that have to be bare. */
const WATCH = 45
const BARE = 24

/** Watches and bracelets are no clothes: a band below bare skin on an arm belongs to the skin, or it would become a sleeve. */
export function withoutWatches({ roll, known, label }: Pick<Look, 'roll' | 'known' | 'label'>): void {
  if (!isArm(roll.part)) return
  const { columns: W, rows: H } = roll
  for (const { label: l, cells, top } of piecesOf(known, label, W, H).areas) {
    if (l < 0 || cells.reduce((r, i) => Math.max(r, (i / W) | 0), 0) - top > WATCH) continue
    // the first cell of every column, and what lies above it
    const first = new Map<number, number>()
    for (const i of cells) first.set(i % W, Math.min(first.get(i % W) ?? H, (i / W) | 0))
    let [bare, all] = [0, 0]
    for (const [c, r] of first)
      for (let q = r - 1; q >= Math.max(0, r - BARE); q--) {
        if (!known[q * W + c]) continue
        all++
        if (label[q * W + c] < 0) bare++
      }
    if (all > 3 * first.size && bare > 0.8 * all) for (const i of cells) label[i] = -1
  }
}

/** Cells that a wrong border may lie inside another garment. */
const ASTRAY = 26
/** Garments whose colours differ less than this are not told apart by colour. */
const TWINS = 24

/**
 * At its lower end the bulge of a jumper can be taken for a piece of the skirt. What borders on a garment, looks just like it
 * and nothing like its own one, is a part of that garment.
 */
export function sortBorder(looks: Pick<Look, 'roll' | 'known' | 'label' | 'lab'>[], garments: number, shoes = -1): void {
  const usual = Array.from({ length: garments }, (_, g) =>
    [0, 1, 2].map((k) => {
      const list: number[] = []
      for (const { known, label, lab } of looks) for (let i = 0; i < known.length; i += 5) if (known[i] && label[i] === g) list.push(lab[i * 3 + k])
      return Float64Array.from(list).sort()[list.length >> 1] ?? NaN
    }),
  )
  const off = (lab: Float32Array, i: number, g: number) => Math.hypot(0.7 * (lab[i * 3] - usual[g][0]), lab[i * 3 + 1] - usual[g][1], lab[i * 3 + 2] - usual[g][2])
  for (const { roll: { columns: W, rows: H }, known, label, lab } of looks) {
    let front: number[] = []
    for (let i = 0; i < known.length; i++) if (known[i] && label[i] >= 0 && label[i] !== shoes) front.push(i)
    for (let step = 0; step < ASTRAY && front.length; step++) {
      const next: number[] = []
      for (const i of front) {
        const g = label[i]
        const row = i - (i % W)
        for (const j of [row + ((i + 1) % W), row + ((i + W - 1) % W), i - W, i + W]) {
          if (j < 0 || j >= W * H || !known[j] || label[j] < 0 || label[j] === g || label[j] === shoes) continue
          if (!(Math.hypot(...usual[g].map((v, k) => v - usual[label[j]][k])) > TWINS) || off(lab, j, g) > 0.35 * off(lab, j, label[j])) continue
          label[j] = g
          next.push(j)
        }
      }
      front = next
    }
  }
}

/** Largest highlight, as a share of the garment that it looks like. */
const GLARE = 0.06

/**
 * A highlight on trousers can look like the white top. What seems to be a second piece of a garment, below the first one
 * and below bare skin, belongs to the garment beside it. Large pieces are what crossed arms cut off.
 */
export function rename({ roll, known, label }: Pick<Look, 'roll' | 'known' | 'label'>): void {
  const { columns: W, rows: H } = roll
  if (roll.part !== TRUNK) return
  const { areas, of } = piecesOf(known, label, W, H)
  areas.forEach(({ label: l, cells, top }, n) => {
    if (l < 0 || cells.length < 60) return
    const main = areas.reduce((a, b) => (b.label === l && b.cells.length > a.cells.length ? b : a), areas[n])
    if (main === areas[n] || cells.length > GLARE * main.cells.length) return
    const last = main.cells.reduce((r, i) => Math.max(r, (i / W) | 0), 0)
    if (top < last + 20) return
    const beside = new Map<number, number>()
    for (const i of cells) {
      const row = i - (i % W)
      for (const d of [1, W - 1]) {
        const j = row + ((i + d) % W)
        if (known[j] && of[j] !== n && label[j] >= 0) beside.set(label[j], (beside.get(label[j]) ?? 0) + 1)
      }
    }
    const [next, count] = [...beside].reduce((a, b) => (b[1] > a[1] ? b : a), [-1, 0])
    if (count > 20) for (const i of cells) label[i] = next
  })
}

/** The same for the legs: a garment that is seen on the trunk, but not at its lower end, does not begin again further down. */
export function renameLegs(looks: Look[]): void {
  const trunk = looks[TRUNK]
  const { columns: W, rows: H } = trunk.roll
  const all = new Set<number>()
  const low = new Set<number>()
  trunk.known.forEach((k, i) => {
    if (!k || trunk.label[i] < 0) return
    all.add(trunk.label[i])
    if (i > (H - 40) * W) low.add(trunk.label[i])
  })
  if (!low.size) return
  for (const { known, label } of [looks[LEG_L], looks[LEG_R]]) {
    const counts = new Map<number, number>()
    known.forEach((k, i) => k && low.has(label[i]) && counts.set(label[i], (counts.get(label[i]) ?? 0) + 1))
    const main = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), [-1, 0])[0]
    if (main >= 0) known.forEach((k, i) => k && all.has(label[i]) && !low.has(label[i]) && (label[i] = main))
  }
}

/** Connected cells of one label. */
export function piecesOf(known: Uint8Array, label: Int8Array, W: number, H: number): { areas: { label: number; cells: number[]; top: number }[]; of: Int32Array } {
  const of = new Int32Array(known.length).fill(-1)
  const areas: { label: number; cells: number[]; top: number }[] = []
  for (let start = 0; start < known.length; start++) {
    if (!known[start] || of[start] >= 0) continue
    const cells = [start]
    of[start] = areas.length
    for (let q = 0; q < cells.length; q++) {
      const i = cells[q]
      const c = i % W
      for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= W * H || of[j] >= 0 || !known[j] || label[j] !== label[start]) continue
        of[j] = areas.length
        cells.push(j)
      }
    }
    areas.push({ label: label[start], cells, top: (start / W) | 0 })
  }
  return { areas, of }
}

/** Radii in cells of the rounds in which borders are evened out. */
const ROUNDS = [9, 7, 5, 4]
/** How much a guess counts against what the photo shows. */
const GUESS = 0.3

/** Draws the borders on the hidden side as calm curves that end where the seen ones do. */
export function evenLabels({ roll: { columns: W, rows: H, triangle }, known, mixed }: Pick<Look, 'roll' | 'known' | 'mixed'>, label: Int8Array): void {
  const kinds = [...new Set(label)].filter((l) => l > -2)
  if (kinds.length < 2) return
  const sure = Uint8Array.from(known, (k, i) => (k && !mixed[i] ? 1 : 0))
  for (const radius of ROUNDS) {
    const most = new Float32Array(label.length)
    const next = label.slice()
    for (const l of kinds) {
      const share = blur(Float32Array.from(label, (v, i) => (v === l ? (sure[i] ? 1 : GUESS) : 0)), W, H, radius)
      for (let i = 0; i < share.length; i++) {
        if (label[i] < -1 || triangle[i] < 0 || share[i] <= most[i]) continue
        most[i] = share[i]
        next[i] = l
      }
    }
    for (let i = 0; i < next.length; i++) if (!sure[i]) label[i] = next[i]
  }
}

/** Rows that a hem keeps to the lower end of the trunk, where a line can still be cut into it. */
const ABOVE = 9
const DEEP = 30

interface Rolled {
  look: Pick<Look, 'roll' | 'known'>
  back: { label: Int8Array; tone: Float32Array }
}

/** For every column of the trunk the leg that follows below its last row (0 left, 1 right) and the column there. */
export type Seam = { leg: Uint8Array; column: Int32Array }

/** Reads from the shared points of the mesh how trunk and legs meet. Columns between two points take the nearest one. */
export function seamOf({ triangles, partOf }: Pick<Shell, 'triangles' | 'partOf'>, { corners, rolls }: Pick<Unrolled, 'corners' | 'rolls'>): Seam {
  const W = rolls[TRUNK].columns
  const own = new Map<number, number>()
  for (let t = 0; t < partOf.length; t++) if (partOf[t] === TRUNK) for (let k = 0; k < 3; k++) own.set(triangles[t * 3 + k], corners[(t * 3 + k) * 2])
  const leg = new Uint8Array(W)
  const column = new Int32Array(W).fill(-1)
  for (let t = 0; t < partOf.length; t++) {
    if (!isLeg(partOf[t])) continue
    for (let k = 0; k < 3; k++) {
      const c = own.get(triangles[t * 3 + k])
      if (c === undefined) continue
      const at = ((Math.floor(c) % W) + W) % W
      const { columns } = rolls[partOf[t]]
      leg[at] = partOf[t] - LEG_L
      column[at] = ((Math.floor(corners[(t * 3 + k) * 2]) % columns) + columns) % columns
    }
  }
  const met = column.slice()
  if (!met.some((c) => c >= 0)) return { leg, column: column.fill(0) }
  for (let c = 0; c < W; c++)
    for (let d = 1; met[c] < 0 && column[c] < 0; d++)
      for (const q of [(c + d) % W, (c + W - (d % W)) % W])
        if (met[q] >= 0) {
          leg[c] = leg[q]
          column[c] = met[q]
        }
  return { leg, column }
}

/** Fewest cells of a jacket on the legs that tell how far down it reaches, and the most rows it may miss at the end of the trunk. */
const REACHES = 25
const MISSING = 45
const FEW_LEFT = 1500
/** Share of the way round a leg to both sides of its inner line that a jacket leaves out. */
const BETWEEN = 0.1

/**
 * A jacket that the photo shows further down than the trunk reaches goes around at that height. Without this it would end
 * wherever the arms or its own flaps hide it, in the ragged border between trunk and legs.
 */
export function dropHem({ look: { roll, known }, back: { label, tone } }: Rolled, legs: [Rolled, Rolled], seam: Seam, over: (upper: number, lower: number) => boolean, usual: number[][]): Set<number> {
  const dropped = new Set<number>()
  const { columns: W, rows: H, triangle } = roll
  const tops = new Set(label.subarray((H - MISSING) * W).filter((l, i) => l >= 0 && known[(H - MISSING) * W + i]))
  for (const g of tops) {
    // how far down the legs show it, as a height
    const heights: number[] = []
    let [shown, whole] = [0, 0]
    const others = new Map<number, number>()
    for (const { look, back } of legs) {
      const { columns, rows, high, low } = look.roll
      for (let i = 0; i < look.known.length; i++) {
        if (back.label[i] === g) heights.push(high - ((high - low) * (((i / columns) | 0) + 0.5)) / rows)
        if (look.known[i]) {
          if (back.label[i] === g) shown++
          else whole++
          if (back.label[i] >= 0 && back.label[i] !== g) others.set(back.label[i], (others.get(back.label[i]) ?? 0) + 1)
        }
      }
    }
    if (shown < REACHES || shown > whole || !others.size) continue
    // a black shirt on black trousers is not told apart well enough to say where it ends
    const [main] = [...others].reduce((a, b) => (b[1] > a[1] ? b : a))
    if (apart(usual[g], usual[main]) < TWINS) continue
    dropped.add(g)
    const end = heights.sort((a, b) => a - b)[Math.floor(heights.length * 0.02)]
    const reached = legs.map(({ look }) => new Uint8Array(look.roll.columns))
    for (let c = 0; c < W; c++) {
      let last = H - 1
      while (last > 0 && triangle[last * W + c] < 0) last--
      let r = last
      while (r > last - MISSING && r > 0 && !known[r * W + c] && label[r * W + c] >= 0 && label[r * W + c] !== g && over(g, label[r * W + c])) r--
      if (label[r * W + c] !== g) continue
      for (let q = r + 1; q <= last; q++) {
        label[q * W + c] = g
        tone.set(tone.subarray((r * W + c) * 3, (r * W + c) * 3 + 3), (q * W + c) * 3)
      }
      reached[seam.leg[c]][seam.column[c]] = 1
    }
    legs.forEach(({ look, back }, side) => {
      const { columns, rows, high, low } = look.roll
      const until = Math.min(rows, Math.round(((high - end) / (high - low)) * rows))
      const wide = blur(Float32Array.from(reached[side]), columns, 1, 6, 1)
      for (let c = 0; c < columns; c++) {
        // between the legs hang the trousers and not the jacket
        if (wide[c] < 0.02 || Math.abs(c / columns - (side ? 0.75 : 0.25)) < BETWEEN) continue
        for (let r = 0; r < until; r++) {
          const i = r * columns + c
          if (look.known[i] || back.label[i] < 0 || back.label[i] === g || !over(g, back.label[i])) continue
          back.label[i] = g
          back.tone.set(usual[g], i * 3)
        }
      }
      // the few cells at its corner are no source for all of it, the trunk shows this cloth much better
      if (shown < FEW_LEFT)
        for (let i = 0; i < look.known.length; i++) {
          if (back.label[i] !== g) continue
          look.known[i] = 0
          back.tone.set(usual[g], i * 3)
        }
    })
  }
  return dropped
}

/**
 * A shirt that ends just where the legs begin would end in the ragged border between two parts of the mesh. Its hem goes
 * around at the height at which the photo shows it, and stays on the trunk. `legs` are the left and the right one, and
 * `over` tells which garment lies over which. Garments in `dropped` end on the legs.
 */
export function levelHem({ look: { roll, known }, back: { label, tone } }: Rolled, legs: [Rolled, Rolled], seam: Seam, over: (upper: number, lower: number) => boolean, dropped: ReadonlySet<number> = new Set()): void {
  const { columns: W, rows: H, triangle } = roll
  const end = Array.from({ length: W }, (_, c) => {
    for (let r = H - 1; r > 0; r--) if (triangle[r * W + c] >= 0) return r
    return 0
  })
  // what begins on the leg below every column
  const below = Array.from({ length: W }, (_, c) => {
    const { look: { roll: leg }, back } = legs[seam.leg[c]]
    for (let r = 0; r < Math.min(30, leg.rows); r++) if (back.label[r * leg.columns + seam.column[c]] > -2) return r * leg.columns + seam.column[c]
    return -1
  })
  const raw = below.map((b, c) => (b < 0 ? -2 : legs[seam.leg[c]].back.label[b]))
  // single columns where a shirt just reaches the leg would leave a comb in its hem
  const legLabel = (c: number) => {
    const near = Array.from({ length: 13 }, (_, d) => raw[(c + d - 6 + W) % W]).filter((l) => l > -2)
    const count = (l: number) => near.filter((v) => v === l).length
    return near.reduce((best, l) => (count(l) > count(best) ? l : best), near[0] ?? -2)
  }
  const under = raw.map((_, c) => legLabel(c))
  const cut: number[] = []
  const seen: (number | null)[] = new Array<null>(W).fill(null)
  for (let c = 0; c < W; c++) {
    const last = label[end[c] * W + c]
    const leg = under[c]
    if (last >= 0 && leg >= 0 && last !== leg && over(last, leg) && !dropped.has(last)) cut.push(c)
    else if (leg >= 0 && last === leg) {
      for (let r = end[c]; r > end[c] - 60 && r > 0; r--) {
        const i = (r - 1) * W + c
        if (label[i] < 0) break
        if (label[i] === leg) continue
        if (known[i]) seen[c] = r
        break
      }
    }
  }
  if (cut.length < 12) return
  const hem = new Float32Array(W)
  for (const c of cut) {
    let sum = 0
    let weight = 0
    for (const way of [-1, 1])
      for (let d = 1; d < W; d++) {
        const r = seen[(c + way * d + W) % W]
        if (r === null) continue
        sum += r / d
        weight += 1 / d
        break
      }
    // no further up than a line needs, or an open jacket would be cut off where it shows the shirt
    hem[c] = Math.max(end[c] - DEEP, Math.min(end[c] - ABOVE, weight ? sum / weight : end[c]))
  }
  for (const c of cut) {
    const { back, look } = legs[seam.leg[c]]
    // the ends of the visible hem and the hidden one meet without a step
    let sum = 0
    let n = 0
    for (let d = -8; d <= 8; d++) {
      const q = (c + d + W) % W
      const r = hem[q] || seen[q]
      if (r) {
        sum += r
        n++
      }
    }
    for (let r = Math.round(sum / n); r <= end[c]; r++) {
      const i = r * W + c
      if (triangle[i] < 0) continue
      label[i] = under[c]
      known[i] = 0
      for (let k = 0; k < 3; k++) tone[i * 3 + k] = back.tone[Math.min(look.roll.rows - 1, ((below[c] / look.roll.columns) | 0) + 6) * look.roll.columns * 3 + (below[c] % look.roll.columns) * 3 + k]
    }
  }
}

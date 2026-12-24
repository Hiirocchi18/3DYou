/**
 * Clean borders between garments on the rolled out clothes. Scraps of one garment that the photo seems to show inside
 * another one come from fingers, straps and small errors of the fit. Left alone, each of them would pull the hem on the
 * hidden side after it.
 */
import { LEG_L, LEG_R, TRUNK } from '@/fit/shell'
import { blur, type Look } from './look'

/** Areas below this share of the largest one of the same garment, and below this many cells, are scraps. */
const SCRAP = 0.1
const FEW = 420
/** Bare skin in the middle of the trunk up to this many cells is a finger or a hand. */
const FINGERS = 1600

/** Forgets what cannot be: small islands of a garment or of skin. */
export function withoutIslands({ roll, known, firm, label }: Pick<Look, 'roll' | 'known' | 'firm' | 'label'>): void {
  const { columns: W, rows: H } = roll
  const { areas } = piecesOf(known, label, W, H)
  const largest = new Map<number, number>()
  for (const { label: l, cells } of areas) largest.set(l, Math.max(largest.get(l) ?? 0, cells.length))
  for (const { label: l, cells, top } of areas) {
    // the neck of the trunk is bare, and trousers have holes
    const scrap = l < 0 ? (roll.part === TRUNK ? top > 25 && cells.length < FINGERS : cells.length < 60) : cells.length < FEW && cells.length < SCRAP * largest.get(l)!
    if (scrap) for (const i of cells) known[i] = firm[i] = 0
  }
}

/**
 * A highlight on trousers can look like the white top. What seems to be a second piece of a garment, below the first one
 * and below bare skin, belongs to the garment beside it.
 */
export function rename({ roll, known, label }: Pick<Look, 'roll' | 'known' | 'label'>): void {
  const { columns: W, rows: H } = roll
  if (roll.part !== TRUNK) return
  const { areas, of } = piecesOf(known, label, W, H)
  areas.forEach(({ label: l, cells, top }, n) => {
    if (l < 0 || cells.length < 60) return
    const main = areas.reduce((a, b) => (b.label === l && b.cells.length > a.cells.length ? b : a), areas[n])
    if (main === areas[n]) return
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
function piecesOf(known: Uint8Array, label: Int8Array, W: number, H: number): { areas: { label: number; cells: number[]; top: number }[]; of: Int32Array } {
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

interface Rolled {
  look: Pick<Look, 'roll' | 'known'>
  back: { label: Int8Array; tone: Float32Array }
}

/**
 * A shirt that ends just where the legs begin would end in the ragged border between two parts of the mesh. Its hem goes
 * around at the height at which the photo shows it, and stays on the trunk. `legs` are the left and the right one.
 */
export function levelHem({ look: { roll, known }, back: { label, tone } }: Rolled, legs: [Rolled, Rolled]): void {
  const { columns: W, rows: H, triangle } = roll
  const end = Array.from({ length: W }, (_, c) => {
    for (let r = H - 1; r > 0; r--) if (triangle[r * W + c] >= 0) return r
    return 0
  })
  // what begins on the leg below every column
  const below = Array.from({ length: W }, (_, c) => {
    const { look: { roll: leg }, back } = legs[c >= W / 2 ? 0 : 1]
    const across = Math.min(leg.columns - 1, Math.floor(((c + 0.5) / W) * leg.columns))
    for (let r = 0; r < Math.min(30, leg.rows); r++) if (back.label[r * leg.columns + across] > -2) return r * leg.columns + across
    return -1
  })
  const legLabel = (c: number) => (below[c] < 0 ? -2 : legs[c >= W / 2 ? 0 : 1].back.label[below[c]])
  const cut: number[] = []
  const seen: (number | null)[] = new Array<null>(W).fill(null)
  for (let c = 0; c < W; c++) {
    const last = label[end[c] * W + c]
    const leg = legLabel(c)
    if (last >= 0 && leg >= 0 && last !== leg) cut.push(c)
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
    hem[c] = Math.min(end[c] - ABOVE, weight ? sum / weight : end[c])
  }
  for (const c of cut) {
    const { back, look } = legs[c >= W / 2 ? 0 : 1]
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
      label[i] = legLabel(c)
      known[i] = 0
      for (let k = 0; k < 3; k++) tone[i * 3 + k] = back.tone[Math.min(look.roll.rows - 1, ((below[c] / look.roll.columns) | 0) + 6) * look.roll.columns * 3 + (below[c] % look.roll.columns) * 3 + k]
    }
  }
}

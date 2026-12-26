/**
 * A scarf lies on the jumper like a part of it, and only its front can be seen. Left alone, the jumper would rise behind
 * and beside it up to the ears. Instead the scarf goes on around the neck, and the jumper ends in a plain round neckline.
 */
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { TRUNK } from '@/fit/shell'
import { blur, type Look } from './look'

/** Rows from the top within which a scarf lies, and those above the armholes where the neckline runs beside the neck. */
const NECK = 90
const LINE = 15
/** Half the width of the soft border between scarf and jumper, in cells. */
const SOFT = 3
/** A scarf looks this much different from the jumper below it (Lab, lightness counts less). */
const ODD = 16
/** Rows from the throat down that a scarf covers at most. What goes on further is the shirt in an open jacket, whose collar is the jacket's. */
const LONG = 85
/** Columns beside plain cloth of the jumper in which nothing hidden is taken for the scarf. */
const ASIDE = 50

/** Row in which the armholes begin, or 0. */
export function armholes(triangle: Int32Array, W: number, H: number): number {
  for (let r = NECK >> 2; r < H; r++) for (let c = 0; c < W; c++) if (triangle[r * W + c] < 0 && triangle[(r >> 1) * W + c] >= 0) return r
  return 0
}

/**
 * Colours the hidden cells of the neck like the scarf in front of it. `usual` holds the colours of the garments, linear.
 * Returns 1 for the cells whose tone has to be met, or null when nothing but the garment itself is seen at the throat.
 */
export function aroundNeck({ roll, known, own, lab }: Pick<Look, 'roll' | 'known' | 'own' | 'lab'>, label: Int8Array, tone: Float32Array, usual: number[][]): Uint8Array | null {
  const { part, columns: W, rows: H, triangle } = roll
  if (part !== TRUNK || H <= NECK) return null
  const labs = usual.map((c) => linearToLab(c[0], c[1], c[2]))
  const odd = (i: number) => known[i] && label[i] >= 0 && Math.hypot(0.6 * (lab[i * 3] - labs[label[i]][0]), lab[i * 3 + 1] - labs[label[i]][1], lab[i * 3 + 2] - labs[label[i]][2]) > ODD
  const shoulder = armholes(triangle, W, H)
  if (!shoulder) return null
  const line = Math.max(8, shoulder - LINE)
  const cells: number[] = []
  let [cloth, columns] = [0, 0]
  for (let c = Math.round(W * 0.38); c < W * 0.62; c++) {
    let first = 0
    while (first < NECK && !(known[first * W + c] && label[first * W + c] >= 0)) first++
    if (first >= NECK) continue
    columns++
    let own = 0
    for (let r = first; r < first + 16; r++)
      if (odd(r * W + c)) {
        own++
        cells.push(r * W + c)
      }
    // a high collar, a shirt or a jacket begins in the colour of the garment somewhere, a scarf is something else throughout
    if (own > 9 && first < shoulder + SOFT) cloth++
  }
  if (columns < W * 0.12 || cloth < 0.6 * columns) return null
  const down: number[] = []
  for (let c = Math.round(W * 0.46); c < W * 0.54; c++) {
    let r = 0
    while (r < NECK && !(known[r * W + c] && label[r * W + c] >= 0)) r++
    const first = r
    // a button or a fold does not end it
    for (let miss = 0; r < H && miss < 6; r++) miss = odd(r * W + c) ? 0 : miss + 1
    down.push(r - first)
  }
  if (down.sort((a, b) => a - b)[down.length >> 1] > LONG) return null
  const colour = [0, 1, 2].map((k) => Float64Array.from(cells, (i) => own[i * 3 + k]).sort()[cells.length >> 1])
  const painted = new Uint8Array(W * H)
  // a strap or hair on the shoulder hides the jumper: beside its plain cloth there is no scarf
  const share = new Float32Array(W * H)
  for (let i = 0; i < Math.min(H, line + 8 * SOFT) * W; i++) {
    const [r, c] = [(i / W) | 0, i % W]
    let next = -1
    for (let d = 1; d < ASIDE && next < 0; d++) next = [r * W + ((c + d) % W), r * W + ((c - d + W) % W)].find((j) => known[j] && label[j] >= 0) ?? -1
    share[i] = next >= 0 && !odd(next) ? 0 : 1
  }
  const soft = blur(share, W, H, 2 * SOFT)
  for (let i = 0; i < (line + SOFT) * W; i++) {
    if (known[i] || label[i] < 0 || triangle[i] < 0 || soft[i] < 0.02) continue
    const s = soft[i] * (1 - smoothstep(-SOFT, SOFT, ((i / W) | 0) - line))
    for (let k = 0; k < 3; k++) tone[i * 3 + k] += (colour[k] - tone[i * 3 + k]) * s
    painted[i] = 1
  }
  return painted
}

/** Difference of colour (Lab) from which an end of a row is not the garment itself, the fewest rows of that, and the rows by which both ends of one band may differ. */
const FOREIGN = 25
const TALL = 15
/** The same for no more rows than a hand hides. */
const FAINT = 14
const HAND = 50
const LEVEL = 25
/** Rows above and below it in which both colours mix. */
const RIM = 8

type Ended = { label: number; near: number[]; wide: number[] } | null

/**
 * A scarf that hangs aslant reaches both sides of what the photo shows, but at different heights. It is no band of the coat
 * below it and must not run around the back like one: the hidden side of these rows gets the colour of the coat.
 */
export function withoutScarf<T extends Ended>(sides: T[][], usual: number[][], apart: (a: ArrayLike<number>, b: ArrayLike<number>) => number): void {
  const runs = sides.map((side) => {
    let [best, from]: [[number, number], number] = [[0, 0], -1]
    for (let r = 0; r <= side.length; r++) {
      const end = side[r]
      const odd = end && end.label >= 0 && usual[end.label] && apart(end.near, usual[end.label]) > FOREIGN
      if (odd && from < 0) from = r
      if (odd || from < 0) continue
      if (r - from > best[1] - best[0]) best = [from, r]
      from = -1
    }
    return best
  })
  const plain = (side: T[], r: number) => {
    const end = side[r]
    if (end && end.label >= 0 && usual[end.label]) side[r] = { ...end, near: usual[end.label], wide: usual[end.label] } as T
  }
  // where only one side shows it, it ends there as well: a scarf, or the jumper in an open coat beside a hand
  const single = (n: number, much: number) => sides[n].map((end, r) => {
    const other = sides[1 - n][r]
    if (!end || !other || end.label < 0 || end.label !== other.label || !usual[end.label]) return false
    return apart(end.near, usual[end.label]) > much && apart(other.near, usual[end.label]) < much / 2 && apart(end.near, other.near) > much
  })
  const alone = sides.map((_, n) => {
    const [sure, maybe] = [single(n, FOREIGN), single(n, FAINT)]
    let from = 0
    for (let r = 0; r <= maybe.length; r++) {
      if (maybe[r]) continue
      // light from the side differs over a greater height
      if (r - from <= HAND) sure.fill(true, from, r)
      from = r + 1
    }
    return sure
  })
  const [a, b] = runs
  const aslant = !(runs.some(([from, to]) => to - from < TALL) || (Math.abs(a[0] - b[0]) < LEVEL && Math.abs(a[1] - b[1]) < LEVEL))
  sides.forEach((side, n) => {
    for (let r = 0; r < side.length; r++) if (alone[n][r] || (aslant && r >= runs[n][0] - RIM && r < runs[n][1] + RIM)) plain(side, r)
  })
}

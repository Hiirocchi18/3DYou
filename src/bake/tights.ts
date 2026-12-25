/**
 * Lace, fishnet and thin tights let the skin shine through, and the networks then take parts of them for bare legs. Whatever
 * lies between tights is tights: they reach up to one height, and below it nothing of the leg is bare.
 */
import { isLeg } from '@/fit/shell'
import { piecesOf } from './borders'
import type { Look } from './look'

/** Fewest cells of tights on a leg, and the share of the visible rows that they have to fill somewhere near their upper end. */
const FEW = 600
const MOST = 0.35
/** Rows that are looked at together. */
const BAND = 12

/** Names the skin below the upper edge of the tights as tights. Changes `looks`. */
export function wholeTights(looks: Pick<Look, 'roll' | 'known' | 'mixed' | 'label'>[], garment: number): void {
  if (garment < 0) return
  for (const { roll, known, mixed, label } of looks) {
    if (!isLeg(roll.part)) continue
    const { columns: W, rows: H } = roll
    const tights = new Float32Array(H)
    const shown = new Float32Array(H)
    let total = 0
    for (let i = 0; i < known.length; i++) {
      if (!known[i] || (label[i] !== garment && label[i] !== -1)) continue
      shown[(i / W) | 0]++
      if (label[i] !== garment) continue
      tights[(i / W) | 0]++
      total++
    }
    if (total < FEW) continue
    // socks end where the leg above them is bare all around
    let top = H
    for (let r = 0; r < H && top === H; r++) {
      let [some, all] = [0, 0]
      for (let q = r; q < Math.min(H, r + BAND); q++) {
        some += tights[q]
        all += shown[q]
      }
      if (some > MOST * all && some > 3 * BAND) top = r
    }
    for (let i = top * W; i < known.length; i++) {
      if (!known[i] || label[i] !== -1) continue
      label[i] = garment
      mixed[i] = 0
    }
  }
}

/** Least difference (Lab, lightness counts less) between tights and the coat above them that tells them apart. */
const DIFFERENT = 12
/** Fewest cells of a corner of the coat, the largest share of the leg that it hides, and the share of its columns above which nothing of the tights shows. */
const CORNER = 50
const HIDES = 0.4
const ABOVE = 0.7
/** Cells around it in which both mix. */
const EDGE = 2

/**
 * The hem of a coat or skirt that hangs in front of a thigh is no patch on the tights. Forgets places at the upper end of the
 * tights that look like the clothes in `over` instead. Changes `looks`.
 */
export function withoutHem(looks: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'hint' | 'lab'>[], garment: number, over: number[]): void {
  const usualOf = (g: number): number[] | null => {
    const cells = looks.flatMap(({ known, label, lab }) => Array.from(known.keys()).filter((i) => i % 3 === 0 && known[i] && label[i] === g).map((i) => lab.subarray(i * 3, i * 3 + 3)))
    return cells.length < 60 ? null : [0, 1, 2].map((k) => cells.map((c) => c[k]).sort((a, b) => a - b)[cells.length >> 1])
  }
  const far = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot((a[0] - b[0]) * 0.6, a[1] - b[1], a[2] - b[2])
  const tights = usualOf(garment)
  const others = over.map(usualOf).filter((c) => c !== null)
  if (!tights || !others.some((c) => far(c, tights) > DIFFERENT)) return
  for (const { roll: { part, columns: W, rows: H }, known, firm, label, hint, lab } of looks) {
    if (!isLeg(part)) continue
    const mine = Uint8Array.from(known, (k, i) => (k && label[i] === garment ? 1 : 0))
    const all = mine.reduce((n, m) => n + m, 0)
    const odd = mine.map((m, i) => {
      const here = lab.subarray(i * 3, i * 3 + 3)
      return m && others.some((c) => far(c, tights) > DIFFERENT && far(here, c) < 0.6 * far(here, tights)) ? 1 : 0
    })
    for (const { cells } of piecesOf(odd, new Int8Array(odd.length), W, H).areas) {
      if (cells.length < CORNER || cells.length > HIDES * all) continue
      const tops = new Map<number, number>()
      for (const i of cells) tops.set(i % W, Math.min(tops.get(i % W) ?? H, Math.floor(i / W)))
      let open = 0
      for (const [c, row] of tops) {
        let above = 0
        for (let r = 0; r < row; r++) if (mine[r * W + c] && !odd[r * W + c]) above++
        if (above < 4) open++
      }
      if (open < ABOVE * tops.size) continue
      for (const i of cells)
        for (let dr = -EDGE; dr <= EDGE; dr++)
          for (let dc = -EDGE; dc <= EDGE; dc++) {
            const j = i + dr * W - (i % W) + (((i % W) + dc + W) % W)
            if (j < 0 || j >= known.length || !mine[j]) continue
            known[j] = firm[j] = 0
            if (hint) hint[j] = 0
          }
    }
  }
}

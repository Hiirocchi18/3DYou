/**
 * Lace, fishnet and thin tights let the skin shine through, and the networks then take parts of them for bare legs. Whatever
 * lies between tights is tights: they reach up to one height, and below it nothing of the leg is bare.
 */
import { isLeg } from '@/fit/shell'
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

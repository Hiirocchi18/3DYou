/**
 * A photo that ends at the belly shows two cloths side by side at its lower edge: an open jacket and the shirt in it. Below the edge
 * both of them go on down to the hem, while plain cloth would close the jacket there like an apron.
 */
import { apart } from './back'
import type { Look } from './look'

/** Difference (Lab) of two cloths of one garment, fewest rows that have to be made up, and fewest columns side by side in which they are. */
const OTHER = 20
const ROWS = 6
const WIDE = 14

/** Continues what the last visible row shows down to the hem, column by column. Changes `tone` and returns how many cells got one. */
export function goesDown({ roll: { columns: W, rows: H }, known }: Pick<Look, 'known'> & { roll: Pick<Look['roll'], 'columns' | 'rows'> }, label: Int8Array, tone: Float32Array): number {
  const at = (i: number) => tone.subarray(i * 3, i * 3 + 3)
  const last = new Int32Array(W).fill(-1)
  const end = new Int32Array(W).fill(-1)
  for (let c = W >> 2; c < (3 * W) / 4; c++) {
    let r = H - 1
    while (r >= 0 && !known[r * W + c]) r--
    if (r < H / 3 || label[r * W + c] < 0) continue
    let low = r
    while (low + 1 < H && label[(low + 1) * W + c] === label[r * W + c]) low++
    if (low - r < ROWS || apart(at(r * W + c), at((r + ((low - r) >> 1)) * W + c)) < OTHER) continue
    last[c] = r
    end[c] = low
  }
  let changed = 0
  for (let c = 0; c < W; c++) {
    if (last[c] < 0) continue
    let to = c
    while (to < W && last[to] >= 0) to++
    if (to - c >= WIDE)
      for (let q = c; q < to; q++)
        for (let r = last[q] + 1; r <= end[q]; r++, changed++) tone.copyWithin((r * W + q) * 3, (last[q] * W + q) * 3, (last[q] * W + q) * 3 + 3)
    c = to
  }
  return changed
}

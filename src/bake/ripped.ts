/**
 * The skin in a hole of ripped trousers lies in deep shade, and the networks hardly tell it from the background. A
 * place inside the person that belongs to no garment, has the tint of skin and the same trousers above and below is
 * such a hole. Without this it would be taken for hidden and closed with made-up cloth.
 */
import { isLeg } from '@/fit/shell'
import type { Look } from './look'

/** Fewest cells of a hole, and the share of them that has to look like skin and of its columns that ends in cloth at both ends. */
const HOLE = 60
const LIKE = 0.4
const CLOSED = 0.5
/** Largest difference in tint (Lab) from what surely is skin. */
const TINT = 9
/** Rows over which the cloth above and below a hole may be missing. */
const REACH = 14

/** Marks the holes as seen skin. `dim` holds the open cells that the networks have no name for. Changes `known` and `label`. */
export function openHoles(looks: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'lab' | 'dim'>[], trousers: number): void {
  if (trousers < 0) return
  const legs = looks.filter(({ roll }) => isLeg(roll.part))
  // skin of the legs tells it best, that of the arms will do
  const tints = [legs, looks].map((part) => part.flatMap(({ known, label, lab }) => Array.from(known.keys()).filter((i) => i % 5 === 0 && known[i] && label[i] === -1).map((i) => [lab[i * 3 + 1], lab[i * 3 + 2]]))).find((list) => list.length > 20)
  if (!tints) return
  const [a, b] = [0, 1].map((k) => tints.map((t) => t[k]).sort((p, q) => p - q)[tints.length >> 1])
  for (const { roll: { columns: W, rows: H }, known, firm, label, lab, dim } of legs) {
    if (!dim) continue
    const seen = new Uint8Array(dim.length)
    for (let start = 0; start < dim.length; start++) {
      if (!dim[start] || seen[start]) continue
      const cells = [start]
      seen[start] = 1
      const ends = new Map<number, [number, number]>()
      let like = 0
      for (let q = 0; q < cells.length; q++) {
        const i = cells[q]
        const [c, r] = [i % W, (i / W) | 0]
        const e = ends.get(c)
        ends.set(c, e ? [Math.min(e[0], r), Math.max(e[1], r)] : [r, r])
        if (Math.hypot(lab[i * 3 + 1] - a, lab[i * 3 + 2] - b) < TINT) like++
        for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) {
          if (j < 0 || j >= W * H || seen[j] || !(dim[j] || (known[j] && label[j] === -1))) continue
          seen[j] = 1
          cells.push(j)
        }
      }
      const cloth = (c: number, r: number, step: number) => {
        for (let q = r + step, n = 0; n < REACH && q >= 0 && q < H; q += step, n++) if (known[q * W + c]) return label[q * W + c] === trousers
        return false
      }
      let closed = 0
      for (const [c, [top, end]] of ends) if (cloth(c, top, -1) && cloth(c, end, 1)) closed++
      if (cells.length < HOLE || like < LIKE * cells.length || closed < CLOSED * ends.size) continue
      for (const i of cells) {
        if (!known[i]) firm[i] = 1
        known[i] = 1
        label[i] = -1
      }
    }
  }
}

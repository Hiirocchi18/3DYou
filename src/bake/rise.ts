/**
 * A stripe down the side of trousers begins at the waistband. Trunk and legs are rolled out one by one, and at the hip the
 * stripe has turned so far away from the camera that the photo hardly shows it, so it goes up from the leg on its own.
 */
import type { Back } from './back'
import type { Seam } from './borders'
import type { Look } from './look'

type Half = { look: Pick<Look, 'roll' | 'known'>; back: Back }

/** Rows below the upper end of a leg within which its stripe has to begin, and the fewest columns that make one. */
const BEGINS = 24
const FEWEST = 3

/** Draws the stripes at the upper ends of the `legs` on the trunk, as far up as `garment` reaches. Changes the back of the trunk. */
export function raiseStripes({ look: { roll, known }, back }: Half, legs: Half[], seam: Seam, garment: number): number {
  const { columns: W, rows: H, triangle } = roll
  const { label, tone } = back
  const from = new Int32Array(W).fill(-1)
  for (let c = 0; c < W; c++) {
    const { look, back: { painted, label: worn } } = legs[seam.leg[c]]
    if (!painted) continue
    const { columns } = look.roll
    for (let r = 0; r < BEGINS && from[c] < 0; r++) {
      const i = r * columns + seam.column[c]
      if (painted[i] && worn[i] === garment) from[c] = i
    }
  }
  if (from.filter((i) => i >= 0).length < FEWEST) return 0
  const painted = (back.painted ??= new Uint8Array(W * H))
  let drawn = 0
  for (let c = 0; c < W; c++) {
    if (from[c] < 0) continue
    const colour = legs[seam.leg[c]].back.tone.subarray(from[c] * 3, from[c] * 3 + 3)
    let r = H - 1
    while (r > 0 && triangle[r * W + c] < 0) r--
    // what the photo shows of the hip is right, stripe or not
    for (; r >= 0; r--) {
      const i = r * W + c
      if (triangle[i] < 0) continue
      if (label[i] !== garment || known[i]) break
      tone.set(colour, i * 3)
      painted[i] = 1
      drawn++
    }
  }
  return drawn
}

/**
 * An arm in front of the hip can cut a corner off the shirt. That corner touches nothing but the trousers, so it was taken
 * for a part of them, and the hem climbed around it. Its colours tell to which garment it belongs.
 */
import { linearToLab } from '@/core/image'
import { TRUNK } from '@/fit/shell'
import { blur, type Look } from './look'

/** Radius in cells over which stripes are evened out, fewest cells of a corner, and how many rows it may reach below the seen hem. */
const EVEN = 7
const CORNER = 60
const LOWER = 6
/** How much closer to the top than to the trousers its colour has to be, and how different the two are at least (Lab). */
const CLOSER = 0.6
const DIFFERENT = 24

type Part = Pick<Look, 'roll' | 'known' | 'label' | 'own' | 'mixed'>

/** Mean colour (Lab) of a garment over all that the photo shows of it: the middle one of a striped shirt is one of its stripes. */
function meanOf(looks: Part[], garment: number): number[] | null {
  const sum = [0, 0, 0]
  let n = 0
  for (const { known, label, own } of looks)
    for (let i = 0; i < known.length; i += 3) {
      if (!known[i] || label[i] !== garment) continue
      for (let k = 0; k < 3; k++) sum[k] += own[i * 3 + k]
      n++
    }
  return n < 200 ? null : linearToLab(sum[0] / n, sum[1] / n, sum[2] / n)
}

/** Gives corners of `top` that count as `bottom` back to it. Changes the labels of the trunk and returns how many cells. */
export function cornersBack(looks: Part[], top: number, bottom: number): number {
  const [a, b] = [meanOf(looks, top), meanOf(looks, bottom)]
  // lightness is a matter of light, so the hue has to tell them apart
  const far = (p: number[], q: number[]) => Math.hypot(0.4 * (p[0] - q[0]), p[1] - q[1], p[2] - q[2])
  if (!a || !b || far(a, b) < DIFFERENT) return 0
  const { roll: { columns: W, rows: H }, known, label, own, mixed } = looks[TRUNK]
  let hem = -1
  for (let i = 0; i < known.length; i++) if (known[i] && label[i] === top) hem = Math.floor(i / W)
  const mine = Float32Array.from(known, (k, i) => (k && label[i] === bottom ? 1 : 0))
  if (hem < 0 || !mine.includes(1)) return 0
  const amount = blur(mine, W, H, 1, EVEN)
  const mean = [0, 1, 2].map((k) => blur(mine.map((m, i) => m * own[i * 3 + k]), W, H, 1, EVEN))
  const like = new Uint8Array(W * H)
  for (let i = 0; i < Math.min(H, hem + LOWER) * W; i++) {
    if (!mine[i] || amount[i] < 1e-3) continue
    const colour = linearToLab(mean[0][i] / amount[i], mean[1][i] / amount[i], mean[2][i] / amount[i])
    if (far(colour, a) < CLOSER * far(colour, b)) like[i] = 1
  }
  let given = 0
  for (let start = 0; start < like.length; start++) {
    if (like[start] !== 1) continue
    const piece = [start]
    like[start] = 2
    for (let q = 0; q < piece.length; q++) {
      const c = piece[q] % W
      const row = piece[q] - c
      for (const j of [row + ((c + 1) % W), row + ((c + W - 1) % W), piece[q] - W, piece[q] + W]) {
        if (like[j] !== 1) continue
        like[j] = 2
        piece.push(j)
      }
    }
    if (piece.length < CORNER) continue
    for (const i of piece) {
      label[i] = top
      mixed[i] = 0
    }
    given += piece.length
  }
  return given
}

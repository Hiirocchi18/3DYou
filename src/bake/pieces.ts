/**
 * A scarf on a coat, or the shirt in an open jacket, ends at an edge. Where the photo does not show that edge, the colour of the
 * hidden side would fade from white to black over a hand's breadth, like a stain: it changes at once instead.
 */
import { pieceNear, type Back } from './back'
import type { Look } from './look'

/** Cells beyond what the photo shows in which such a stain can lie. */
const REACH = 44
/** Share of the foreign colour above which a hidden cell belongs to that piece, and the difference that nobody sees. */
const HALF = 0.4
const NONE = 0.01

/** Gives every hidden cell between two cloths of one garment to one of them. `usual` are the middle colours of the garments. Changes the tones and returns how many. */
export function crispPieces({ roll: { columns: W, rows: H, triangle }, known }: Pick<Look, 'roll' | 'known'>, { label, tone, painted }: Back, usual: number[][]): number {
  const from = new Int32Array(W * H).fill(-1)
  let front: number[] = []
  for (let i = 0; i < known.length; i++) if (known[i] && label[i] >= 0) front.push((from[i] = i))
  /** The piece that a known cell belongs to or borders on, or null where all around it is the usual cloth. */
  const foreign = new Map<number, number[] | null>()
  let count = 0
  for (let d = 0; d < REACH && front.length; d++) {
    const next: number[] = []
    for (const i of front) {
      const c = i % W
      for (const j of [i - c + ((c + 1) % W), i - c + ((c + W - 1) % W), i - W, i + W]) {
        if (j < 0 || j >= known.length || from[j] >= 0 || known[j] || triangle[j] < 0 || label[j] !== label[i]) continue
        from[j] = from[i]
        next.push(j)
        const own = usual[label[j]]
        if (!own || painted?.[j]) continue
        let odd = foreign.get(from[j])
        if (odd === undefined) foreign.set(from[j], (odd = pieceNear(from[j], own, { known, label, tone }, W)))
        if (!odd) continue
        const way = odd.map((v, k) => v - own[k])
        const share = way.reduce((s, v, k) => s + v * (tone[j * 3 + k] - own[k]), 0) / Math.max(1e-9, way.reduce((s, v) => s + v * v, 0))
        if (share < NONE || share > 1 - NONE) continue
        tone.set(share < HALF ? own : odd, j * 3)
        count++
      }
    }
    front = next
  }
  return count
}

/**
 * A scarf on a coat, or the shirt in an open jacket, ends at an edge. Where the photo does not show that edge, the colour of the
 * hidden side would fade from white to black over a hand's breadth, like a stain: it changes at once instead.
 */
import { foreignOf, pieceNear, type Back } from './back'
import type { Look } from './look'

/** Cells beyond what the photo shows in which such a stain can lie. */
const REACH = 44
/** Share of the foreign colour above which a hidden cell belongs to that piece, and the difference that nobody sees. */
const HALF = 0.4
const NONE = 0.01
/** Shares between which a cell that the photo shows is mixed. */
const EDGE = [0.1, 0.75]

/** Gives every hidden cell between two cloths of one garment to one of them. `usual` are the middle colours of the garments. Changes the tones and `mixed`, and returns how many. */
export function crispPieces({ roll: { columns: W, rows: H, triangle }, known, mixed }: Pick<Look, 'roll' | 'known' | 'mixed'>, { label, tone, painted }: Back, usual: number[][]): number {
  const from = new Int32Array(W * H).fill(-1)
  let front: number[] = []
  for (let i = 0; i < known.length; i++) if (known[i] && label[i] >= 0) front.push((from[i] = i))
  /** How far the tone of a cell lies on the way from the usual cloth to the piece. */
  const shareOf = (i: number, own: number[], odd: number[]) => {
    const way = odd.map((v, k) => v - own[k])
    return way.reduce((s, v, k) => s + v * (tone[i * 3 + k] - own[k]), 0) / Math.max(1e-9, way.reduce((s, v) => s + v * v, 0))
  }
  const foreign = foreignOf({ known, label, tone }, usual)
  /** The piece that a known cell belongs to or borders on, or null where all around it is the usual cloth. */
  const pieces = new Map<number, number[] | null>()
  const pieceAt = (i: number): number[] | null => {
    let odd = pieces.get(i)
    if (odd !== undefined) return odd
    const j = pieceNear(i, label, foreign, W)
    pieces.set(i, (odd = j < 0 ? null : [tone[j * 3], tone[j * 3 + 1], tone[j * 3 + 2]]))
    return odd
  }
  // the blurred edge itself is no sample of either cloth
  for (let i = 0; i < known.length; i++) {
    const own = known[i] && label[i] >= 0 ? usual[label[i]] : null
    const odd = own && pieceAt(i)
    if (!own || !odd) continue
    const share = shareOf(i, own, odd)
    if (share > EDGE[0] && share < EDGE[1]) mixed[i] = 1
  }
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
        const odd = pieceAt(from[j])
        if (!odd) continue
        const share = shareOf(j, own, odd)
        if (share < NONE || share > 1 - NONE) continue
        tone.set(share < HALF ? own : odd, j * 3)
        count++
      }
    }
    front = next
  }
  return count
}

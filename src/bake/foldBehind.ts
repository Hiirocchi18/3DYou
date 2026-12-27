/**
 * The collar of a shirt is folded over. Where it goes around behind the neck no photo shows it, but the fold ends there as it
 * does everywhere: with a level edge on the back and a little shade right below it.
 */
import type { Back } from './back'
import type { Look } from './look'

/** Rows from the upper edge of a collar to its lower one, behind the neck. */
const LEAF = 21
/** Light that is left right below the lower edge, and the rows over which its shade ends. */
const SHADE = 0.5
const SOFT = 6
/** Columns over which the edge begins beside what the photo shows, and those over which it is evened out. */
const BEGINS = 16
const LEVEL = 12

export function foldBehind({ roll: { columns: W, rows: H, triangle }, known }: Pick<Look, 'roll' | 'known'>, back: Back, tops: ReadonlySet<number>): void {
  if (!back.folded) return
  const { label, tone } = back
  const upper = Int16Array.from({ length: W }, (_, c) => {
    for (let r = 0; r < H >> 1; r++) if (tops.has(label[r * W + c])) return r
    return -1
  })
  // columns in which the photo shows a part of the collar tell themselves where it ends
  const shown = upper.map((from, c) => {
    if (from < 0) return 1
    for (let r = from; r < Math.min(H, from + LEAF + SOFT); r++) if (known[r * W + c]) return 1
    return 0
  })
  const lower = Float32Array.from(upper, (_, c) => {
    if (shown[c]) return -1
    let [sum, n] = [0, 0]
    for (let d = -LEVEL; d <= LEVEL; d++) {
      const o = upper[(c + d + W) % W]
      if (o < 0) continue
      sum += o
      n++
    }
    return sum / n + LEAF
  })
  const painted = (back.painted ??= new Uint8Array(W * H))
  lower.forEach((edge, c) => {
    if (edge < 0) return
    let aside = 1
    while (aside < BEGINS && !shown[(c + aside) % W] && !shown[(c - aside + W) % W]) aside++
    for (let r = Math.floor(edge); r < Math.min(H, edge + SOFT); r++) {
      const i = r * W + c
      if (triangle[i] < 0 || known[i] || !tops.has(label[i])) continue
      const below = Math.min(1, r + 1 - edge)
      const shade = (1 - SHADE) * (1 - Math.max(0, r - edge) / SOFT) ** 1.5 * below * (aside / BEGINS)
      for (let k = 0; k < 3; k++) tone[i * 3 + k] *= 1 - shade
      painted[i] = 1
    }
  })
}

/**
 * Arms crossed in front of an open jacket leave a piece of their sleeve on the shirt, wherever the arm of the avatar lies a
 * little beside the one in the photo. As soon as the avatar stands, that is a beige bar across its shirt. A bar in the
 * cloth of the jacket with shirt above and below it is such a sleeve, and the shirt goes on there.
 */
import { apart } from './back'
import type { Look } from './look'

/** Share of the trunk to both sides of its middle in which a shirt shows, and where the jacket is. */
const SHIRT = 0.05
const JACKET = [0.13, 0.27]
/** Least difference (Lab) between the two. */
const DIFFERENT = 25
/** Cloth is the shirt as long as it differs from it by less than this share of what it differs from the jacket: a pale strip with buttons belongs to neither. */
const SURE = 0.6
/** Least and largest height of a sleeve in cells, and the fewest columns that it crosses. */
const TALL = [8, 75]
const ACROSS = 14
/** Share of that height that has to be the cloth of the jacket: a flecked shirt has dark threads, but between them it is the shirt. */
const SOLID = 0.6
/** Cells at the edge of the sleeve that mix it with the shirt. */
const EDGE = 4

const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]

/** Hides pieces of sleeves in front of the shirt of an open jacket. Changes `known` and `firm`, and returns how many cells. */
export function withoutSleeves({ roll: { columns: W, rows: H }, known, firm, label, own }: Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'own'>, garment: number): number {
  const cells = (from: number, to: number) => {
    const out: number[] = []
    for (let i = 0; i < W * H; i += 3) {
      const aside = Math.abs((i % W) + 0.5 - W / 2) / W
      if (known[i] && label[i] === garment && aside >= from && aside < to) out.push(i)
    }
    return out
  }
  const [shirts, jackets] = [cells(0, SHIRT), cells(JACKET[0], JACKET[1])]
  if (Math.min(shirts.length, jackets.length) < 200) return 0
  const [shirt, jacket] = [shirts, jackets].map((list) => [0, 1, 2].map((k) => middle(list.map((i) => own[i * 3 + k]))))
  if (apart(shirt, jacket) < DIFFERENT) return 0
  // 1 for the cloth of the jacket and 2 for that of the shirt
  const kind = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) {
    if (!known[i] || label[i] !== garment) continue
    const colour = own.subarray(i * 3, i * 3 + 3)
    const [one, two] = [apart(colour, jacket), apart(colour, shirt)]
    kind[i] = one < two ? 1 : two < SURE * one ? 2 : 0
  }
  // a striped shirt without a jacket has its stripes at the sides as well
  const open = Uint8Array.from({ length: H }, (_, r) => {
    let sides = 0
    for (let c = Math.floor(W * (0.5 - JACKET[1])); c < W * (0.5 + JACKET[1]); c++) if (Math.abs(c + 0.5 - W / 2) / W > JACKET[0] && kind[r * W + c]) sides += kind[r * W + c] === 1 ? 1 : -1
    return sides > 5 ? 1 : 0
  })
  const bars: ([number, number] | null)[] = Array.from({ length: W }, () => null)
  for (let c = Math.floor(W * (0.5 - 0.2)); c < W * 0.7; c++) {
    let [above, top] = [-1, -1]
    // a thread of another colour is no cloth, so three cells have to agree
    const at = (r: number) => (r > 0 && r < H - 1 && kind[r * W + c] && kind[(r - 1) * W + c] === kind[r * W + c] && kind[(r + 1) * W + c] === kind[r * W + c] ? kind[r * W + c] : 0)
    for (let r = 1; r < H - 1; r++) {
      const now = at(r)
      if (now === 1 && above >= 0 && top < 0) top = r
      if (now !== 2) continue
      const tall = top < 0 ? 0 : r - top
      let solid = 0
      for (let q = top; tall && q < r; q++) if (kind[q * W + c] === 1) solid++
      if (tall >= TALL[0] && tall <= TALL[1] && solid >= SOLID * tall && open[above] && (!bars[c] || tall > bars[c]![1] - bars[c]![0])) bars[c] = [top, r]
      above = r
      top = -1
    }
  }
  let hidden = 0
  for (let c = 0; c < W; c++) {
    if (!bars[c]) continue
    let end = c
    while (end < W && bars[end]) end++
    if (end - c >= ACROSS)
      for (let q = c - EDGE; q < end + EDGE; q++) {
        const [top, low] = bars[Math.min(end - 1, Math.max(c, q))]!
        for (let r = Math.max(0, top - EDGE); r < Math.min(H, low + EDGE); r++) {
          const i = r * W + ((q + W) % W)
          if (!known[i] || label[i] !== garment) continue
          known[i] = firm[i] = 0
          hidden++
        }
      }
    c = end
  }
  return hidden
}

/**
 * The shoulders of tops without sleeves. A photo from the front shows a strap up to the ridge of the shoulder, where it
 * would end in a spike. It goes on over the ridge as far from the neck as it came, and the back narrows towards it.
 */
import type { Back } from './back'
import type { Look } from './look'

/** Least and greatest width of a strap on the shoulder in metres, and that of one which nobody saw. */
const WIDTH = [0.026, 0.045]
const USUAL = 0.034
/** Rows over which a back without sleeves narrows towards its straps, and over which it is cut out at the neck. */
const NARROW = 45
const CUT = 28
/** Rows over which the end of the seen part goes on to the ridge of the shoulder. */
const JOIN = 8
/** Rows from the end of a strap on in which its direction is read. */
const LEAD = 28

interface Strap {
  garment: number
  /** First row in which the photo shows it. */
  row: number
  half: number
  /** Distance from the middle of the body, in metres. */
  middle: (row: number) => number
  /** The same where the photo shows its end. */
  end?: number
}

/** Steepness from which on a shoulder is a neck. */
const STEEP = 0.75

/** `aside` is the distance of every cell from the middle of the body and `height` that from the ground, in metres. */
export function straps({ roll: { columns: W, rows: H, triangle }, known, firm, own }: Pick<Look, 'roll' | 'known' | 'firm' | 'own'>, { label, tone }: Pick<Back, 'label' | 'tone'>, usual: number[][], aside: Float32Array, height: Float32Array, bare: boolean[]): void {
  const front = (c: number) => Math.abs(c + 0.5 - W / 2) < W / 4
  const found = [0, 1].map((side) => {
    // the left arm of the person is on the right half
    if (!bare[1 - side]) return null
    const [from, to] = [side * (W >> 1), (side + 1) * (W >> 1)]
    let armhole = 0
    for (let r = 1; r < H >> 1 && !armhole; r++) for (let c = from; c < to; c++) if (triangle[r * W + c] < 0 && triangle[(r - 1) * W + c] >= 0 && r > 20) armhole = r
    let below = armhole
    for (let r = armhole; r < H * 0.6; r++) for (let c = from; c < to; c++) if (triangle[r * W + c] < 0) below = r
    return armhole ? { from, to, armhole, below, neck: neckOf(from, to), strap: seen(from, to, armhole) } : null
  })
  const [one, two] = found.map((f) => f?.strap ?? null)
  // hair or an arm may hide a strap. But where nobody saw one and the other shoulder is bare, the top has none
  if (!one && !two) {
    const thought = found.map((f) => f && guess(f.from, f.to, f.armhole))
    const some = thought[0] ?? thought[1]
    if (some && found.some((f) => f && bareAt(some, f.from, f.to, 0.25))) return
  }
  for (const place of found) {
    if (!place) continue
    // both straps are alike, and an arm in front of the chest hides them more often than there are none
    const other = place.strap ? null : (one ?? two)
    place.strap ??= other ?? guess(place.from, place.to, place.armhole)
  }
  // one alone may be hair that hangs down there
  const closer = one && two ? Math.max(0, Math.min(...found.map((f) => (f?.strap ? Math.min(1.6 * f.strap.half, f.neck + 0.7 * f.strap.half - f.strap.middle(f.strap.row + 4)) : 0)))) : 0
  const lying: { strap: Strap; from: number; to: number; below: number }[] = []
  for (const place of found) {
    if (!place) continue
    // where only one shoulder can be judged the other one is like it, unless the photo shows it bare
    const other = found.find((f) => f?.strap)?.strap
    if (!place.strap && other && !bareAt(other, place.from, place.to)) place.strap = other
    if (!place.strap) continue
    const { strap, neck } = place
    // a strap lies on the shoulder and does not climb the neck. But where both are seen closer to the neck, their front and back have to meet
    const least = neck + 0.7 * strap.half - 0.45 * closer
    lying.push({ strap: { ...strap, middle: (r) => Math.max(least, strap.middle(r)), end: closer > 0 ? strap.middle(strap.row + 4) : undefined }, from: place.from, to: place.to, below: place.below })
  }
  // the back is one piece: both halves of it are cut out alike
  const napes = lying.map(({ strap, from, to }) => napeOf(strap, from, to)).filter((r) => r < H)
  const nape = napes.length ? Math.max(...napes) : H
  const inner = lying.reduce((sum, { strap }) => sum + Math.max(0.02, strap.middle(0) - strap.half), 0) / Math.max(1, lying.length)
  for (const { strap, from, to, below } of lying) run(strap, from, to, below, nape, inner)

  /** How far from the middle the shoulder turns up into the neck. */
  function neckOf(from: number, to: number): number {
    const STEP = 0.005
    const ridge = new Float32Array(60)
    for (let i = 0; i < W * (H >> 1); i++) {
      const c = i % W
      const n = Math.floor(aside[i] / STEP)
      if (c >= from && c < to && triangle[i] >= 0 && n < 60) ridge[n] = Math.max(ridge[n], height[i])
    }
    for (let n = 24; n > 5; n--) if (ridge[n - 2] && ridge[n + 2] && ridge[n - 2] - ridge[n + 2] > STEEP * 4 * STEP) return n * STEP
    return 0.05
  }

  function seen(from: number, to: number, armhole: number): Strap | null {
    let [row, garment] = [H, -1]
    for (let r = 0; r < H >> 1 && row === H; r++) for (let c = from; c < to && row === H; c++) if (known[r * W + c] && label[r * W + c] >= 0) [row, garment] = [r, label[r * W + c]]
    // a top without straps ends below
    if (row > armhole + 16) return null
    const lines: [row: number, middle: number, width: number][] = []
    for (let r = row + 3; r < Math.min(H, row + LEAD); r++) {
      const across: number[] = []
      for (let c = from; c < to; c++) if (known[r * W + c] && label[r * W + c] === garment) across.push(aside[r * W + c])
      if (across.length < 4) continue
      const [a, b] = [Math.min(...across), Math.max(...across)]
      lines.push([r, (a + b) / 2, b - a])
    }
    if (lines.length < 4) return null
    const widths = lines.map((l) => l[2]).sort((a, b) => a - b)
    const half = Math.min(WIDTH[1], Math.max(WIDTH[0], widths[widths.length >> 2])) / 2
    // a straight line through the upper part, where it is no wider than a strap
    const thin = lines.filter((l) => l[2] < 3 * half)
    const [r0, m0] = [0, 1].map((k) => thin.reduce((sum, l) => sum + l[k], 0) / Math.max(1, thin.length))
    if (thin.length < 3) return { garment, row, half, middle: () => lines[0][1] }
    const slope = thin.reduce((sum, l) => sum + (l[0] - r0) * (l[1] - m0), 0) / thin.reduce((sum, l) => sum + (l[0] - r0) ** 2, 1e-6)
    return { garment, row, half, middle: (r) => m0 + slope * (Math.min(row + LEAD, Math.max(row + 4, r)) - r0) }
  }

  /** A strap where the photo shows neither one nor the bare shoulder. */
  function guess(from: number, to: number, armhole: number): Strap | null {
    let [skin, all, reach, row, garment] = [0, 0, 0, H, -1]
    for (let c = from; c < to; c++) reach = Math.max(reach, aside[Math.max(0, armhole - 6) * W + c])
    const middle = 0.62 * reach
    for (let r = armhole; r < H * 0.6; r++)
      for (let c = from; c < to; c++) {
        const i = r * W + c
        if (triangle[i] < 0 || Math.abs(aside[i] - middle) > USUAL / 2 || Math.abs(c - W / 2) > W / 4) continue
        if (label[i] >= 0 && known[i]) {
          if (row === H) [row, garment] = [r, label[i]]
        } else if (row === H) {
          all++
          if (known[i]) skin++
        }
      }
    return garment < 0 || skin > 0.4 * all ? null : { garment, row, half: USUAL / 2, middle: () => middle }
  }

  /** Whether the photo shows skin where a strap like this one would lie on the other shoulder. */
  function bareAt({ row, half, middle }: Strap, from: number, to: number, enough = 0.5): boolean {
    let [skin, shown, all] = [0, 0, 0]
    for (let r = 0; r < row; r++)
      for (let c = from; c < to; c++) {
        const i = r * W + c
        if (triangle[i] < 0 || Math.abs(c - W / 2) > W / 4 || Math.abs(aside[i] - middle(r)) > half) continue
        all++
        if (known[i]) shown++
        if (known[i] && label[i] < 0) skin++
      }
    // the ridge of the shoulder itself hardly shows
    return skin > 0.9 * shown && shown > enough * all
  }

  /** The row in which the back begins below a strap. */
  function napeOf({ garment, half, middle }: Strap, from: number, to: number): number {
    for (let r = 0; r < H >> 1; r++) for (let c = from; c < to; c++) if (!front(c) && !known[r * W + c] && label[r * W + c] === garment && Math.abs(aside[r * W + c] - middle(r)) < half) return r
    return H
  }

  function run({ garment, row, half, middle, end = Infinity }: Strap, from: number, to: number, below: number, nape: number, inner: number): void {
    const top = Math.min(row, nape)
    const white = usual[garment][0] + usual[garment][1] + usual[garment][2]
    for (let r = 0; r < H >> 1; r++)
      for (let c = from; c < to; c++) {
        const i = r * W + c
        if (triangle[i] < 0) continue
        const off = aside[i] - middle(r)
        const within = Math.abs(off) < half
        if (front(c)) {
          // hair hangs over the strap, and its shade is not a pattern
          if (within && label[i] === garment && known[i] && r < row + LEAD && own[i * 3] + own[i * 3 + 1] + own[i * 3 + 2] < 0.8 * white) {
            known[i] = firm[i] = 0
            tone.set(usual[garment], i * 3)
          }
          // where the shoulder of the photo is lower than the measured one, skin shows above the end of the strap
          // and from there it goes on to where it lies on the shoulder
          const between = off < 0 && aside[i] > end - half && r > row - 2
          if (label[i] >= 0 || !(within || between) || r > row + JOIN) continue
        } else {
          if (known[i] && label[i] >= 0) continue
          const low = nape + CUT * (1 - Math.min(1, aside[i] / inner) ** 3)
          const inside = within ? r <= Math.max(row, nape) + 4 : off < 0 ? r > low : off < half + 0.09 * (Math.max(0, r - top) / Math.max(NARROW, below - top)) ** 2
          if (!inside && !(within && label[i] >= 0) && (off < 0 ? r <= low : r < below) && label[i] === garment) {
            label[i] = -1
            known[i] = firm[i] = 0
          }
          if (!within || !inside) continue
        }
        if (label[i] >= 0) continue
        known[i] = firm[i] = 0
        label[i] = garment
        tone.set(usual[garment], i * 3)
      }
  }
}

/**
 * Polka dots and other small repeated spots. The steps that tell dye from light take each of them for a small shadow and leave
 * a pale ring around it, and the quilting blurs them. Where a garment has many of them, they are kept as they are.
 */
import { piecesOf } from './borders'
import { blur, type Look } from './look'

/** Radius in cells of the cloth that a spot is compared with, and the least difference in lightness. */
const AROUND = 16
const DARKER = 18
/** Fewest and most cells of a spot, the most it is longer than wide, and the least share of its box that it fills. */
const SIZE = [5, 420]
const LONG = 2.6
const FULL = 0.5
/** Fewest spots on a garment, and their usual difference in lightness. Folds are fewer and softer. */
const MANY = 30
const CLEAR = 26

/** The cells of the spots per look, or null for cloth without a pattern of spots. */
export function dotsOf(looks: (Pick<Look, 'roll' | 'known' | 'label' | 'lab'> | undefined)[], garment: number): (Uint8Array | null)[] | null {
  const depths: number[] = []
  const out = looks.map((look) => {
    if (!look || look.known.length < 2) return null
    const { roll: { columns: W, rows: H }, known, label, lab } = look
    const mine = Float32Array.from(known, (k, i) => (k && label[i] === garment ? 1 : 0))
    const amount = blur(mine, W, H, AROUND)
    const level = blur(mine.map((m, i) => m * lab[i * 3]), W, H, AROUND)
    const off = mine.map((m, i) => (m && amount[i] > 1e-3 ? lab[i * 3] - level[i] / amount[i] : 0))
    const dots = new Uint8Array(mine.length)
    for (const way of [-1, 1]) {
      const odd = Uint8Array.from(off, (v) => (v * way > DARKER ? 1 : 0))
      for (const { cells } of piecesOf(odd, new Int8Array(odd.length), W, H).areas) {
        if (cells.length < SIZE[0] || cells.length > SIZE[1]) continue
        const [columns, rows] = [cells.map((i) => i % W), cells.map((i) => Math.floor(i / W))]
        const [wide, tall] = [columns, rows].map((list) => list.reduce((a, b) => Math.max(a, b)) - list.reduce((a, b) => Math.min(a, b)) + 1)
        if (Math.max(wide, tall) > LONG * Math.min(wide, tall) || cells.length < FULL * wide * tall) continue
        depths.push(cells.reduce((sum, i) => sum + Math.abs(off[i]), 0) / cells.length)
        for (const i of cells) dots[i] = 1
      }
    }
    return dots
  })
  return depths.length >= MANY && depths.sort((a, b) => a - b)[depths.length >> 1] > CLEAR ? out : null
}

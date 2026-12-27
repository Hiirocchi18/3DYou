/**
 * Polka dots and other small repeated spots. The steps that tell dye from light take each of them for a small shadow and leave
 * a pale ring around it, and the quilting blurs them. Where a garment has many of them, they are kept as they are.
 */
import { piecesOf } from './borders'
import { blur, type Look } from './look'
import { ringsFrom } from './rim'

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
/** Difference in hue (a and b of Lab) of hair that lies on the cloth, fewest cells of such a thing, and cells around it that go with it. */
const TINGED = 9
const THING = 30
const RIM = 3
/** Largest share of the cloth that straps and strands of hair cover, and the most of them. */
const MOST = 0.2
const SEVERAL = 16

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

/**
 * Takes the strap of a bag and strands of hair out of what the photo shows of a dotted garment: there the pattern is
 * continued instead. On other cloth the same dark places may be folds. `dots` holds the cells of the spots per look.
 */
export function withoutStraps(looks: (Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'lab'> | undefined)[], garment: number, dots: (Uint8Array | null)[]): void {
  const parts = looks.flatMap((look, part) => {
    const own = dots[part]
    const found = look && own && thingsOn(look, garment, own)
    return found ? [{ look, ...found }] : []
  })
  const cloth = parts.reduce((sum, { cells }) => sum + cells, 0)
  const off = parts.map(({ look }) => new Uint8Array(look.known.length))
  for (const kind of [0, 1]) {
    // what comes back all over the garment is its pattern, like the squares of a plaid
    const all = parts.flatMap(({ things }) => things[kind])
    if (all.length > SEVERAL || all.reduce((sum, cells) => sum + cells.length, 0) > MOST * cloth) continue
    parts.forEach(({ things }, n) => things[kind].forEach((cells) => cells.forEach((i) => (off[n][i] = 1))))
  }
  parts.forEach(({ look: { roll: { columns: W, rows: H }, known, firm, label } }, n) => {
    if (!off[n].includes(1)) return
    const { from } = ringsFrom(off[n], (i) => known[i] > 0 && label[i] === garment, W, H, RIM)
    for (let i = 0; i < from.length; i++) if (from[i] >= 0) known[i] = firm[i] = 0
  })
}

/** What lies on the cloth of one part: hanging dark things and things of another hue, with the number of cells of the cloth. */
function thingsOn({ roll: { columns: W, rows: H }, known, label, lab }: Pick<Look, 'roll' | 'known' | 'label' | 'lab'>, garment: number, dots: Uint8Array): { cells: number; things: number[][][] } | null {
  const mine = Float32Array.from(known, (k, i) => (k && label[i] === garment && !dots[i] ? 1 : 0))
  const cloth = Array.from(mine.keys()).filter((i) => i % 3 === 0 && mine[i])
  if (cloth.length < 300) return null
  const [a, b] = [1, 2].map((k) => cloth.map((i) => lab[i * 3 + k]).sort((x, y) => x - y)[cloth.length >> 1])
  const amount = blur(mine, W, H, AROUND)
  const level = blur(mine.map((m, i) => m * lab[i * 3]), W, H, AROUND)
  // the rims of dots mix with the cloth and are left alone
  const near = blur(Float32Array.from(dots), W, H, 2)
  const tests = [
    (i: number) => level[i] / Math.max(1e-3, amount[i]) - lab[i * 3] > DARKER,
    (i: number) => near[i] < 0.05 && Math.hypot(lab[i * 3 + 1] - a, lab[i * 3 + 2] - b) > TINGED,
  ]
  const things = tests.map((odd, dyed) =>
    piecesOf(Uint8Array.from(mine, (m, i) => (m && odd(i) ? 1 : 0)), new Int8Array(mine.length), W, H).areas.map(({ cells }) => cells).filter((cells) => {
      if (cells.length < THING || cells.length > cloth.length) return false
      // a strap hangs, while the dark line above a belt lies
      return dyed || new Set(cells.map((i) => Math.floor(i / W))).size >= 1.5 * new Set(cells.map((i) => i % W)).size
    })
  )
  return { cells: 3 * cloth.length, things }
}

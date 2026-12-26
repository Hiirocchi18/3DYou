/**
 * A coat between a warm lamp on one side and a cold street on the other shows two colours, salmon and pink, and either looks like a
 * cloth of its own. But both run down the whole coat, each on its side of the body, and nobody sews a coat from two halves of
 * almost the same hue: what tells them apart is light.
 */
import { linearToLab } from '@/core/image'
import { ARM_L, ARM_R, isArm, TRUNK } from '@/fit/shell'
import { blur, type Look } from './look'

/** Least colourfulness and lightness (Lab) of cloth that has a hue. */
const COLOURED = 8
const LIGHT = 28
/** How far apart in hue two halves may be in other light, and from which difference on it is worth it (Lab a and b, and the cosine). */
const APART = [9, 40]
const HUE = 0.55
/** Least share of the coloured cloth of each half, and that of all of it which one upright line has to divide rightly. */
const SHARE = 0.14
/** The same for a single sleeve: the lamp can reach only the arm that is held towards it, or the rest is already even. */
const SLEEVE = 0.06
const ASIDE = 0.88
const MOSTLY = 0.7
/** Most that the cells of a half differ from its middle: a print does more. */
const PLAIN = 9
const CALM = 6

type Part = Pick<Look, 'roll' | 'known' | 'label' | 'hint' | 'own' | 'lit' | 'lab'>
type Colour = [number, number, number]
/** A coloured cell: where it lies across the body, 0 on the right sleeve and 1 on the left one. */
type Cell = { part: number; i: number; at: number; a: number; b: number }

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]

/** Moves the difference between both halves of a garment into the light. Changes `own`, `lit` and `lab`, and returns whether there was one. */
export function oneCoat(looks: Part[], garment: number): boolean {
  const parts = looks.filter(({ roll, known }) => (roll.part === TRUNK || isArm(roll.part)) && known.length > 1)
  // calm colours, so that the threads of a pattern count as what they look like together
  const calm = parts.map(({ roll: { columns, rows }, known, label, own }) => {
    const mask = Float32Array.from(known, (k, i) => (k && label[i] === garment ? 1 : 0))
    const amount = blur(mask, columns, rows, CALM)
    const sums = [0, 1, 2].map((k) => blur(mask.map((m, i) => m * own[i * 3 + k]), columns, rows, CALM))
    const out = new Float32Array(known.length * 3)
    for (let i = 0; i < known.length; i++) if (amount[i] > 1e-4) out.set(linearToLab(sums[0][i] / amount[i], sums[1][i] / amount[i], sums[2][i] / amount[i]), i * 3)
    return out
  })
  const cells: Cell[] = []
  parts.forEach(({ roll: { part, columns }, known, label }, p) => {
    for (let i = 0; i < known.length; i += 3) {
      if (!known[i] || label[i] !== garment) continue
      const [l, a, b] = calm[p].subarray(i * 3, i * 3 + 3)
      if (l < LIGHT || Math.hypot(a, b) < COLOURED) continue
      cells.push({ part: p, i, at: part === ARM_L ? 1 : part === ARM_R ? 0 : (i % columns) / columns, a, b })
    }
  })
  if (cells.length < 300) return false
  const middle = (list: typeof cells) => [median(list.map((c) => c.a)), median(list.map((c) => c.b))]
  const near = ({ a, b }: { a: number; b: number }, [x, y]: number[]) => Math.hypot(a - x, b - y)
  // one side against the other, or a whole sleeve against the rest: what differs most to begin with
  const starts = [(c: Cell) => c.at > 0.5, (c: Cell) => c.at === 1, (c: Cell) => c.at > 0].flatMap((first, n) => {
    const halves = [cells.filter(first), cells.filter((c) => !first(c))]
    const least = (n ? SLEEVE : SHARE) * cells.length
    if (halves.some((h) => h.length < least)) return []
    const centres = halves.map(middle)
    return [{ halves, centres, least, off: near({ a: centres[0][0], b: centres[0][1] }, centres[1]) }]
  })
  if (!starts.length) return false
  const start = starts.reduce((best, one) => (one.off > best.off ? one : best))
  let { halves, centres } = start
  for (let round = 0; round < 6; round++) {
    halves = [0, 1].map((n) => cells.filter((c) => (near(c, centres[0]) <= near(c, centres[1]) ? 0 : 1) === n))
    if (halves.some((h) => h.length < start.least)) return false
    centres = halves.map(middle)
  }
  const [p, q] = centres
  const off = Math.hypot(p[0] - q[0], p[1] - q[1])
  if (off < APART[0] || off > APART[1] || (p[0] * q[0] + p[1] * q[1]) < HUE * Math.hypot(p[0], p[1]) * Math.hypot(q[0], q[1])) return false
  if (halves.some((h, n) => median(h.map((c) => near(c, centres[n]))) > PLAIN)) return false
  // one line has to divide them, and most of either half lies on its side: two sleeves of the same dye lie on both. Along an armhole
  // that is asked more strictly, since there one sleeve stands against all the rest
  const divides = (x: number, least: number) => {
    const right = [halves[0].filter((c) => c.at > x).length, halves[1].filter((c) => c.at <= x).length]
    return right[0] + right[1] >= ASIDE * cells.length && right.every((count, n) => count >= least * halves[n].length)
  }
  if (!Array.from({ length: 13 }, (_, n) => 0.2 + n * 0.05).some((x) => divides(x, MOSTLY)) && ![0, 0.999].some((x) => divides(x, ASIDE))) return false
  // the larger half has the light that most of the photo has
  const main = halves[0].length >= halves[1].length ? 0 : 1
  const [usual, other] = [main, 1 - main].map((n) => [0, 1, 2].map((k) => median(halves[n].map((c) => Math.log(parts[c.part].own[c.i * 3 + k] + 0.003)))) as Colour)
  const bright = median(halves[1 - main].map((c) => calm[c.part][c.i * 3]))
  const way = [centres[1 - main][0] - centres[main][0], centres[1 - main][1] - centres[main][1]]
  parts.forEach(({ known, label, hint, own, lit, lab }, n) => {
    for (let i = 0; i < known.length; i++) {
      if (label[i] !== garment && (known[i] || hint?.[i] !== garment + 1)) continue
      const [l, a, b] = calm[n].subarray(i * 3, i * 3 + 3)
      if (l < 0.6 * bright) continue
      const share = Math.min(1, Math.max(0, ((a - centres[main][0]) * way[0] + (b - centres[main][1]) * way[1]) / (off * off)))
      if (!share) continue
      for (let k = 0; k < 3; k++) {
        const o = i * 3 + k
        const photo = own[o] * lit[o]
        own[o] = Math.min(0.95, Math.max(0.0015, own[o] * Math.exp((usual[k] - other[k]) * share)))
        lit[o] = photo / own[o]
      }
      lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
    }
  })
  return true
}

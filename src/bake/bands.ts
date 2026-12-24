/**
 * Bands at the ends of clothes: cuffs and collars in another colour, stripes along a hem. They keep their distance
 * from the edge all around, so what the photo shows of them tells how they go on behind, and on the other limb.
 */
import { linearToLab } from '@/core/image'
import type { Back } from './back'
import type { Look } from './look'

/** Rows above the hem in which bands are looked for. */
const TALL = 48
/** The same for a collar below the neckline, and how far down a neckline can lie. */
const COLLAR = 20
const NECK = 110
/** Columns on both sides over which an edge is evened out: knitted ones are jagged. */
const EVEN = 5
/** Columns that have to agree, and the share of all visible ones. */
const COLUMNS = 14
const AGREE = 0.5
/** Difference in Lab from the cloth above, and among cells of one band. */
const OTHER = 13
const SAME = 15

/** Colour per row above the hem, null where it is plain cloth, and how many columns tell so. */
interface Bands {
  colour: (number[] | null)[]
  columns: number
}

const labOf = (c: ArrayLike<number>, o = 0) => linearToLab(c[o], c[o + 1], c[o + 2])
const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(0.6 * (a[0] - b[0]), a[1] - b[1], a[2] - b[2])
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]
const middle = (colours: number[][]) => [0, 1, 2].map((k) => median(colours.map((c) => c[k])))

/** Last row of a garment per column, or the first one at the neck. -1 where it reaches the end of the roll or is not there. */
export function edgeRows(label: Int8Array, garment: number, W: number, neck = false): Int16Array {
  const H = label.length / W
  const raw = Array.from({ length: W }, (_, c) => {
    if (neck) {
      for (let r = 1; r < Math.min(H, NECK); r++) if (label[r * W + c] === garment) return label[(r - 1) * W + c] === -1 ? r : -1
      return -1
    }
    for (let r = H - 2; r > 0; r--) if (label[r * W + c] === garment) return label[(r + 1) * W + c] === -1 ? r : -1
    return -1
  })
  return Int16Array.from(raw, (v, c) => {
    if (v < 0) return -1
    const near = Array.from({ length: 2 * EVEN + 1 }, (_, d) => raw[(c + d - EVEN + W) % W]).filter((r) => r >= 0 && Math.abs(r - v) < 12)
    return median(near)
  })
}

function bandsOf({ roll: { columns: W }, known, own, mixed }: Look, label: Int8Array, garment: number, neck: boolean): Bands {
  const edge = edgeRows(label, garment, W, neck)
  const tall = neck ? COLLAR : TALL
  const step = neck ? W : -W
  const rows: number[][][] = Array.from({ length: tall }, () => [])
  edge.forEach((r, c) => {
    if (r < 0 || (!neck && r < tall)) return
    for (let d = 0; d < tall; d++) {
      const i = r * W + c + d * step
      // right at the edge the picture mixes with skin
      if (known[i] && label[i] === garment && !(mixed[i] && d < 2)) rows[d].push([own[i * 3], own[i * 3 + 1], own[i * 3 + 2]])
    }
  })
  const columns = Math.max(...rows.map((r) => r.length))
  if (columns < COLUMNS) return { colour: rows.map(() => null), columns: 0 }
  const plain = labOf(middle(rows.slice(neck ? tall - 6 : tall / 2).flat()))
  const colour = rows.map((list) => {
    if (list.length < Math.max(COLUMNS, 0.5 * columns)) return null
    const usual = middle(list)
    const lab = labOf(usual)
    return apart(lab, plain) > OTHER && list.filter((c) => apart(labOf(c), lab) < SAME).length > AGREE * list.length ? usual : null
  })
  // the last rows before the edge belong to the band beside them
  for (let d = 2; d >= 0; d--) colour[d] ??= colour[d + 1] && !rows[d].length ? colour[d + 1] : null
  // garments with stripes all over have no plain cloth to tell a band from
  return colour.filter(Boolean).length > 0.75 * tall ? { colour: colour.map(() => null), columns } : { colour, columns }
}

/** Lets the bands of one garment run around both limbs of a pair, or around the neck, where the photo does not show them. */
export function runBands(looks: Look[], backs: Back[], garment: number, neck = false): void {
  const found = looks.map((look, n) => (look.known.length > 1 ? bandsOf(look, backs[n].label, garment, neck) : null))
  const best = found.reduce((a, b) => ((b?.columns ?? 0) > (a?.columns ?? 0) ? b : a), null)
  if (!best?.colour.some(Boolean)) return
  looks.forEach(({ roll: { columns: W, triangle }, known }, n) => {
    const { label, tone } = backs[n]
    if (known.length < 2) return
    const { colour } = found[n]?.colour.some(Boolean) ? (found[n] ?? best) : best
    const painted = (backs[n].painted ??= new Uint8Array(known.length))
    edgeRows(label, garment, W, neck).forEach((r, c) => {
      if (r < 0) return
      // up to the very edge, which the even line may miss by a little
      for (let d = -3; d < colour.length; d++) {
        const i = r * W + c + d * (neck ? W : -W)
        const band = colour[Math.max(0, d)]
        if (!band || i < 0 || i >= known.length || known[i] || triangle[i] < 0 || label[i] !== garment) continue
        tone.set(band, i * 3)
        painted[i] = 1
      }
    })
  })
}

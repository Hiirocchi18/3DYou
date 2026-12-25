/**
 * Straps on feet that look bare. The network for materials knows closed shoes, but takes a brown strap across the toes for a part
 * of the foot, and the avatar went barefoot. A strap gives itself away: it lies across the whole foot in one colour that is not that
 * of the skin on both sides of it, and it begins and ends within a few millimetres, as no shadow and no tan does.
 */
import { SIDES, type Side } from '@/body/skeleton'
import { srgbToLinear, linearToLab } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import type { PosePoint, View } from '@/photo/types'

/** Marks of the pose network: ankle and toe. */
const MARKS: Record<Side, [number, number]> = { l: [27, 31], r: [28, 32] }
/** The network has to be this sure of a foot. */
const SURE = 0.35
/** Metres around the line from ankle to toe that belong to the foot: beside it, above the ankle and beyond the toe mark. */
const BESIDE = 0.075
const ABOVE = 0.035
const BEYOND = 0.055
/** How far apart strap and skin are at least, in Lab with less weight for light and shade. */
const APART = 7.5
const LIGHTNESS = 0.6
/** Length of a strap along the foot, in metres. */
const STRAP = [0.007, 0.075] as const
/** Metres within which the colour changes at the edge of a strap. */
const EDGE = 0.012
/** A strap that is bent or lies askew leaves its rows by this much, in metres. */
const BEND = 0.006
/** Share of a row that has to agree on what it is. */
const AGREE = 0.7
/** A foot below this many rows of pixels tells nothing. */
const ROWS = 16

interface Pixel {
  /** Index in the view, and rows along the foot. */
  at: number
  row: number
  lab: Vec3
}

export interface Strapped {
  strap: Vec3
  skin: Vec3
  /** First and last row of each strap. */
  straps: [number, number][]
}

const away = (a: Vec3, b: Vec3) => Math.hypot((a[0] - b[0]) * LIGHTNESS, a[1] - b[1], a[2] - b[2])
const middle = (list: Vec3[]): Vec3 => [0, 1, 2].map((k) => list.map((v) => v[k]).sort((a, b) => a - b)[list.length >> 1]) as Vec3

/** The straps in the rows of one foot from the ankle to the toes, or null. `metre` is the number of rows per metre. */
export function strapsAcross(rows: Vec3[][], metre: number): Strapped | null {
  const colours = rows.map((row) => (row.length > 2 ? middle(row) : null))
  const known = colours.filter((c): c is Vec3 => c !== null)
  if (known.length < ROWS) return null
  // the two colours that explain the rows best, begun with the two that are furthest apart
  const base = known.reduce((a, b) => (away(b, known[known.length >> 1]) > away(a, known[known.length >> 1]) ? b : a))
  let [one, two] = [base, known.reduce((a, b) => (away(b, base) > away(a, base) ? b : a))]
  for (let round = 0; round < 6; round++) {
    const [first, second] = [known.filter((c) => away(c, one) <= away(c, two)), known.filter((c) => away(c, one) > away(c, two))]
    if (!first.length || !second.length) return null
    ;[one, two] = [middle(first), middle(second)]
  }
  if (away(one, two) < APART) return null
  // skin is what is seen between straps, and it is lighter or yellower than leather that looks like it
  const read = (strap: Vec3, skin: Vec3): [number, number][] => {
    const kind = rows.map((row) => {
      if (row.length < 3) return -1
      const share = row.reduce((sum, c) => sum + (away(c, strap) < away(c, skin) ? 1 : 0), 0) / row.length
      return share > AGREE ? 1 : share < 1 - AGREE ? 0 : 2
    })
    const straps: [number, number][] = []
    for (let i = 0; i < kind.length; i++) {
      if (kind[i] !== 1) continue
      const from = i
      while (kind[i + 1] === 1) i++
      const long = (i - from + 1) / metre
      if (long < STRAP[0] || long > STRAP[1]) continue
      const reach = Math.max(1, Math.ceil(EDGE * metre))
      const [before, after] = [kind.slice(Math.max(0, from - reach), from), kind.slice(i + 1, i + 1 + reach)]
      if (before.includes(0) && after.includes(0)) straps.push([from, i])
    }
    return straps
  }
  const [a, b] = [read(one, two), read(two, one)]
  if (!a.length && !b.length) return null
  return a.length > b.length || (a.length === b.length && one[0] < two[0]) ? { strap: one, skin: two, straps: a } : { strap: two, skin: one, straps: b }
}

/** The view with the straps of sandals taken from the skin, or null when the feet wear none that can be told from it. */
export function withStraps(view: View, pose: PosePoint[], pixelsPerMetre: number): View | null {
  const { crop, size, classes, matte, image } = view
  const { bodySkin, clothes, other } = classes
  const k = size / (2 * crop.half)
  const metre = pixelsPerMetre * k
  const linear = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255))
  const feet = SIDES.flatMap((side) => {
    const [a, t] = MARKS[side].map((i) => pose[i])
    if (a.visibility < SURE || t.visibility < SURE) return []
    const [ax, ay, tx, ty] = [(a.x - crop.cx + crop.half) * k, (a.y - crop.cy + crop.half) * k, (t.x - crop.cx + crop.half) * k, (t.y - crop.cy + crop.half) * k]
    const long = Math.hypot(tx - ax, ty - ay)
    if (long < 0.03 * metre) return []
    return [{ ax, ay, dx: (tx - ax) / long, dy: (ty - ay) / long, long, pixels: [] as Pixel[], skin: 0 }]
  })
  if (!feet.length) return null
  const from = Math.round(-ABOVE * metre)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const at = y * size + x
      if (matte.data[at] < 0.9 || clothes.data[at] > 0.5 || bodySkin.data[at] + other.data[at] < 0.5) continue
      let [best, least, row] = [-1, BESIDE * metre, 0]
      feet.forEach(({ ax, ay, dx, dy, long }, i) => {
        const [along, across] = [(x - ax) * dx + (y - ay) * dy, Math.abs((x - ax) * dy - (y - ay) * dx)]
        if (along < from || along > long + BEYOND * metre || across > least) return
        ;[best, least, row] = [i, across, Math.round(along) - from]
      })
      if (best < 0) continue
      const o = at * 4
      feet[best].pixels.push({ at, row, lab: linearToLab(linear[image.data[o]], linear[image.data[o + 1]], linear[image.data[o + 2]]) })
      feet[best].skin += bodySkin.data[at]
    }
  // what the network calls shoes needs no help
  const [skin, all] = feet.reduce(([s, n], f) => [s + f.skin, n + f.pixels.length], [0, 0])
  if (!all || skin < 0.6 * all) return null
  const found = feet.map(({ pixels }) => {
    const rows: Vec3[][] = []
    for (const { row, lab } of pixels) (rows[row] ??= []).push(lab)
    return strapsAcross(Array.from(rows, (r) => r ?? []), metre)
  })
  const sure = found.filter((f): f is Strapped => f !== null)
  // shoes come in pairs: one foot alone needs two straps, and two have to be alike
  if (!sure.length || (sure.length === 1 && sure[0].straps.length < 2) || (sure.length === 2 && away(sure[0].strap, sure[1].strap) > away(sure[0].strap, sure[0].skin))) return null
  const [skins, things] = [bodySkin.data.slice(), other.data.slice()]
  feet.forEach(({ pixels }, i) => {
    const { strap, skin, straps } = found[i] ?? sure[0]
    // gaps between toes and the shade beside the foot look like leather, but they are not where a strap goes across
    const slack = found[i] ? BEND * metre : Infinity
    for (const { at, row, lab } of pixels) {
      if (away(lab, strap) >= away(lab, skin) || !straps.some(([from, to]) => row > from - slack && row < to + slack)) continue
      things[at] += skins[at]
      skins[at] = 0
    }
  })
  return { ...view, classes: { ...classes, bodySkin: { ...bodySkin, data: skins }, other: { ...other, data: things } } }
}
